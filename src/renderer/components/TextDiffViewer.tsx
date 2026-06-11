import { useEffect, useState } from 'react'
import { diffLines } from 'diff'

interface BBox { x0: number; y0: number; x1: number; y1: number }
interface OcrLine { text: string; bbox: BBox }

interface Props {
  leftPath: string
  rightPath: string
}

interface Result {
  leftUrl: string
  rightUrl: string
  diffCount: number
  diffLabels: string[]
}

function toFileUrl(p: string) {
  return 'file:///' + p.replace(/\\/g, '/')
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`Failed to load: ${src}`))
    img.src = src
  })
}

// Greyscale + 1%/99% contrast stretch. Returns data URL and the scale used.
function preprocessToDataUrl(img: HTMLImageElement): { dataUrl: string; scale: number } {
  const MIN_SHORT = 800
  const short = Math.min(img.naturalWidth, img.naturalHeight)
  const scale = short < MIN_SHORT ? Math.min(2, MIN_SHORT / short) : 1

  const w = Math.round(img.naturalWidth * scale)
  const h = Math.round(img.naturalHeight * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w; canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, 0, 0, w, h)

  const id = ctx.getImageData(0, 0, w, h)
  const d = id.data
  const n = w * h

  // Greyscale
  const gray = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    gray[i] = Math.round(d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114)
  }

  // Histogram-based 1%/99% contrast stretch
  const hist = new Uint32Array(256)
  for (let i = 0; i < n; i++) hist[gray[i]]++
  let lo = 0, hi = 255, acc = 0
  const loT = Math.floor(n * 0.01), hiT = Math.floor(n * 0.99)
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= loT) { lo = v; break } }
  acc = 0
  for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= n - hiT) { hi = v; break } }
  const range = hi - lo || 1

  for (let i = 0; i < n; i++) {
    const v = Math.min(255, Math.max(0, Math.round((gray[i] - lo) * 255 / range)))
    d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v
    d[i * 4 + 3] = 255
  }
  ctx.putImageData(id, 0, 0)
  return { dataUrl: canvas.toDataURL('image/png'), scale }
}

// Draw the original image onto a canvas, then paint coloured overlays on given bboxes.
// bboxes are in OCR-image coords; divide by scale to get original-image coords.
function drawOverlay(
  img: HTMLImageElement,
  bboxes: BBox[],
  scale: number,
  color: string
): string {
  const canvas = document.createElement('canvas')
  canvas.width = img.naturalWidth
  canvas.height = img.naturalHeight
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(img, 0, 0)
  ctx.fillStyle = color
  for (const b of bboxes) {
    const x = b.x0 / scale
    const y = b.y0 / scale
    const w = (b.x1 - b.x0) / scale
    const h = (b.y1 - b.y0) / scale
    ctx.fillRect(x, y, w, h)
  }
  return canvas.toDataURL()
}

// Strip UI artefacts (brackets, arrows, pipes, dropdown chars) and collapse whitespace.
// Used only for value comparison — not for display.
function normValue(v: string): string {
  return v.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
}

// Split "Label: Value" into parts. Label is normalised for map lookup.
function parseLine(text: string): { label: string; value: string } {
  const i = text.indexOf(':')
  if (i > 0 && i < text.length - 1) {
    return {
      label: normValue(text.slice(0, i)),
      value: text.slice(i + 1).trim()
    }
  }
  return { label: normValue(text), value: text }
}

// Match lines by their label (the part before ":") so different line counts and
// UI-artefact differences in labels don't cause misalignment. Only flag a line
// when the normalised VALUE differs — this prevents false positives from dropdown
// arrows, button brackets, etc. that OCR picks up differently per image.
function matchLines(leftLines: OcrLine[], rightLines: OcrLine[]) {
  const leftBboxes: BBox[] = []
  const labels: string[] = []

  // Index right lines by normalised label
  const rightByLabel = new Map<string, OcrLine>()
  for (const line of rightLines) {
    const { label } = parseLine(line.text)
    if (label) rightByLabel.set(label, line)
  }

  for (const leftLine of leftLines) {
    const { label, value: lVal } = parseLine(leftLine.text)
    if (!label) continue
    const rightLine = rightByLabel.get(label)
    if (!rightLine) continue                          // label not found on right — skip
    const { value: rVal } = parseLine(rightLine.text)
    if (normValue(lVal) !== normValue(rVal)) {
      leftBboxes.push(leftLine.bbox)
      labels.push(`${leftLine.text.slice(0, 40)} → ${rVal.slice(0, 20)}`)
    }
  }

  return { leftBboxes, rightBboxes: [] as BBox[], labels }
}

export default function TextDiffViewer({ leftPath, rightPath }: Props) {
  const [status, setStatus] = useState('Loading images…')
  const [result, setResult] = useState<Result | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setResult(null)
    setError(null)

    async function run() {
      try {
        setStatus('Loading images…')
        const [leftImg, rightImg] = await Promise.all([
          loadImage(toFileUrl(leftPath)),
          loadImage(toFileUrl(rightPath))
        ])
        if (cancelled) return

        setStatus('Preprocessing…')
        const { dataUrl: leftOcr, scale: leftScale } = preprocessToDataUrl(leftImg)
        const { dataUrl: rightOcr, scale: rightScale } = preprocessToDataUrl(rightImg)
        if (cancelled) return

        setStatus('Running OCR… (10–20 s)')
        const { leftLines, rightLines } = await window.api.compareOcr(leftOcr, rightOcr)
        if (cancelled) return

        const { leftBboxes, rightBboxes, labels } = matchLines(leftLines, rightLines)

        const leftUrl  = drawOverlay(leftImg, leftBboxes, leftScale, 'rgba(220, 38, 38, 0.45)')
        const rightUrl = toFileUrl(rightPath)

        setResult({ leftUrl, rightUrl, diffCount: labels.length, diffLabels: labels })
        setStatus('')
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'OCR failed')
      }
    }

    run()
    return () => { cancelled = true }
  }, [leftPath, rightPath])

  if (error) {
    return (
      <div className="rounded-md bg-red-950 border border-red-700 text-red-300 px-4 py-3 text-sm">
        {error}
      </div>
    )
  }

  if (status) {
    return (
      <div className="flex items-center justify-center py-10 text-gray-500 text-sm gap-2">
        <span className="inline-block w-4 h-4 border-2 border-gray-600 border-t-gray-300 rounded-full animate-spin" />
        {status}
      </div>
    )
  }

  if (!result) return null

  const { leftUrl, rightUrl, diffCount, diffLabels } = result

  return (
    <div className="flex flex-col gap-3">
      <div className={`text-sm font-semibold ${diffCount === 0 ? 'text-green-400' : 'text-yellow-400'}`}>
        {diffCount === 0 ? 'No differences found' : `${diffCount} difference${diffCount !== 1 ? 's' : ''} found`}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1.5">
          <span className="text-xs text-gray-500 font-medium">
            Left — test <span className="text-red-500/70">(red = differs)</span>
          </span>
          <div className="rounded border border-gray-800 overflow-hidden">
            <img src={leftUrl} alt="left with diff" className="w-full object-contain" />
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-xs text-gray-500 font-medium">
            Right — reference
          </span>
          <div className="rounded border border-gray-800 overflow-hidden">
            <img src={rightUrl} alt="right with diff" className="w-full object-contain" />
          </div>
        </div>
      </div>

      {diffLabels.length > 0 && (
        <div className="text-xs text-gray-500 flex flex-wrap gap-1.5 pt-1">
          {diffLabels.map((l, i) => (
            <span key={i} className="bg-gray-800 rounded px-2 py-0.5 text-gray-400">{l}</span>
          ))}
        </div>
      )}

      <p className="text-xs text-gray-600">Checkbox marks may not be detected reliably</p>
    </div>
  )
}
