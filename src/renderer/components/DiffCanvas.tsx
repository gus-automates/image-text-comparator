import { useEffect, useState } from 'react'

interface ImageRect { x: number; y: number; w: number; h: number }

interface Props {
  leftPath: string
  rightPath: string
  leftRect: ImageRect | null
  rightRect: ImageRect | null
  sensitivity: number // 0 = strict, 100 = tolerant
}

interface Result {
  leftDiffUrl: string
  rightUrl: string
  mismatch: number
}

function toFileUrl(p: string) {
  return 'file:///' + p.replace(/\\/g, '/')
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`Failed to load image: ${src}`))
    img.src = src
  })
}

function cropToCanvas(img: HTMLImageElement, rect: ImageRect | null, w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  const ctx = c.getContext('2d')!
  if (rect) {
    ctx.drawImage(img, rect.x, rect.y, rect.w, rect.h, 0, 0, w, h)
  } else {
    ctx.drawImage(img, 0, 0, img.naturalWidth, img.naturalHeight, 0, 0, w, h)
  }
  return c
}

// Adaptive threshold: turns any image into black-text-on-white regardless of
// background color. Each pixel is compared to its local neighbourhood mean
// rather than a global value, so brown, grey, and white backgrounds all
// produce the same binary output for the same text content.
// Uses an integral image so the per-pixel window sum is O(1).
function adaptiveThreshold(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  windowSize = 28,
  C = 6   // how much darker than local mean to be considered text
): Uint8ClampedArray {
  const n = w * h
  const gray = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    gray[i] = data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114
  }

  // Integral image (1-pixel padding on top/left)
  const S = new Float64Array((w + 1) * (h + 1))
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      S[(y + 1) * (w + 1) + (x + 1)] =
        gray[y * w + x] +
        S[y * (w + 1) + (x + 1)] +
        S[(y + 1) * (w + 1) + x] -
        S[y * (w + 1) + x]
    }
  }

  const half = Math.floor(windowSize / 2)
  const out = new Uint8ClampedArray(data.length)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - half), y0 = Math.max(0, y - half)
      const x1 = Math.min(w, x + half + 1), y1 = Math.min(h, y + half + 1)
      const cnt = (x1 - x0) * (y1 - y0)
      const sum = S[y1 * (w + 1) + x1] - S[y0 * (w + 1) + x1] - S[y1 * (w + 1) + x0] + S[y0 * (w + 1) + x0]
      const v = gray[y * w + x] < (sum / cnt) - C ? 0 : 255
      const i = (y * w + x) * 4
      out[i] = out[i + 1] = out[i + 2] = v
      out[i + 3] = 255
    }
  }
  return out
}

// Block-level comparison on binary images.
// A block is flagged as "changed" when more than diffRatio of its pixels differ.
// Blocks are larger than individual pixels so minor rendering/aliasing differences
// within an otherwise-matching area don't trigger false positives.
function blockCompare(
  binL: Uint8ClampedArray,
  binR: Uint8ClampedArray,
  w: number,
  h: number,
  blockSize: number,
  diffRatio: number
): { blocks: Array<{ x: number; y: number; bw: number; bh: number }>; numDiff: number } {
  const blocks: Array<{ x: number; y: number; bw: number; bh: number }> = []
  let numDiff = 0
  const bx = Math.ceil(w / blockSize)
  const by = Math.ceil(h / blockSize)
  for (let gy = 0; gy < by; gy++) {
    for (let gx = 0; gx < bx; gx++) {
      const x0 = gx * blockSize, y0 = gy * blockSize
      const x1 = Math.min(x0 + blockSize, w), y1 = Math.min(y0 + blockSize, h)
      let diffCount = 0, total = 0
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * w + x) * 4
          if (Math.abs(binL[i] - binR[i]) > 64) diffCount++
          total++
        }
      }
      if (diffCount / total > diffRatio) {
        blocks.push({ x: x0, y: y0, bw: x1 - x0, bh: y1 - y0 })
        numDiff += diffCount
      }
    }
  }
  return { blocks, numDiff }
}

export default function DiffCanvas({ leftPath, rightPath, leftRect, rightRect, sensitivity }: Props) {
  const [result, setResult] = useState<Result | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)

    async function run() {
      try {
        const [leftImg, rightImg] = await Promise.all([
          loadImage(toFileUrl(leftPath)),
          loadImage(toFileUrl(rightPath))
        ])
        if (cancelled) return

        // Scale both to reference (right) dimensions so content aligns
        const targetW = rightRect?.w ?? rightImg.naturalWidth
        const targetH = rightRect?.h ?? rightImg.naturalHeight

        const lc = cropToCanvas(leftImg, leftRect, targetW, targetH)
        const rc = cropToCanvas(rightImg, rightRect, targetW, targetH)

        const ld = lc.getContext('2d')!.getImageData(0, 0, targetW, targetH)
        const rd = rc.getContext('2d')!.getImageData(0, 0, targetW, targetH)

        // Binarize both — now brown UI and white UI produce the same output
        const binL = adaptiveThreshold(ld.data, targetW, targetH)
        const binR = adaptiveThreshold(rd.data, targetW, targetH)

        // sensitivity 0 → strict (3% of block pixels must differ)
        // sensitivity 100 → tolerant (35% of block pixels must differ)
        const diffRatio = 0.03 + (sensitivity / 100) * 0.32
        const { blocks, numDiff } = blockCompare(binL, binR, targetW, targetH, 16, diffRatio)

        if (cancelled) return

        // Draw: original left image with red overlay on changed blocks
        const dc = document.createElement('canvas')
        dc.width = targetW; dc.height = targetH
        const dctx = dc.getContext('2d')!
        dctx.drawImage(lc, 0, 0)
        dctx.fillStyle = 'rgba(255, 30, 30, 0.55)'
        for (const b of blocks) dctx.fillRect(b.x, b.y, b.bw, b.bh)

        setResult({
          leftDiffUrl: dc.toDataURL(),
          rightUrl: rc.toDataURL(),
          mismatch: (numDiff / (targetW * targetH)) * 100
        })
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Comparison failed')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    run()
    return () => { cancelled = true }
  }, [leftPath, rightPath, leftRect, rightRect, sensitivity])

  if (loading) {
    return (
      <div className="flex items-center justify-center py-10 text-gray-500 text-sm gap-2">
        <span className="inline-block w-4 h-4 border-2 border-gray-600 border-t-gray-300 rounded-full animate-spin" />
        Comparing…
      </div>
    )
  }

  if (error) {
    return (
      <div className="rounded-md bg-red-950 border border-red-700 text-red-300 px-4 py-3 text-sm">
        {error}
      </div>
    )
  }

  if (!result) return null

  const { mismatch } = result
  const matchColor = mismatch < 1 ? 'text-green-400' : mismatch < 5 ? 'text-yellow-400' : 'text-red-400'
  const matchLabel = mismatch < 0.1 ? 'Images match' : `${mismatch.toFixed(1)}% of pixels differ`

  return (
    <div className="flex flex-col gap-3">
      <div className={`text-sm font-semibold ${matchColor}`}>{matchLabel}</div>
      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1.5">
          <span className="text-xs text-gray-500 font-medium">
            Left — test <span className="text-red-500/70">(red = differs)</span>
          </span>
          <div className="rounded border border-gray-800 overflow-hidden max-h-[60vh]">
            <img src={result.leftDiffUrl} alt="left with diff" className="w-full h-full object-contain" />
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-xs text-gray-500 font-medium">Right — reference</span>
          <div className="rounded border border-gray-800 overflow-hidden max-h-[60vh]">
            <img src={result.rightUrl} alt="right reference" className="w-full h-full object-contain" />
          </div>
        </div>
      </div>
    </div>
  )
}
