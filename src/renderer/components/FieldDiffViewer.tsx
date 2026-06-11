import { useEffect, useRef, useState } from 'react'
import type { Bbox, FieldResult } from '../../shared/fieldTypes'
import { loadImage, preprocessToDataUrl, toFileUrl } from '../lib/preprocess'

interface Props {
  leftPath: string
  rightPath: string
}

interface Loaded {
  fields: FieldResult[]
  leftImg: HTMLImageElement
  rightImg: HTMLImageElement
  leftScale: number
  rightScale: number
}

interface OverlayItem {
  key: string
  rect: Bbox // original-image coords
  status: FieldResult['status']
  selected: boolean
}

function scaleRect(r: Bbox, scale: number): Bbox {
  return { x0: r.x0 / scale, y0: r.y0 / scale, x1: r.x1 / scale, y1: r.y1 / scale }
}

function OverlayCanvas({ img, items }: { img: HTMLImageElement; items: OverlayItem[] }) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight
    ctx.drawImage(img, 0, 0)
    const lw = Math.max(1, img.naturalWidth / 700)

    for (const it of items) {
      const { x0, y0, x1, y1 } = it.rect
      const w = x1 - x0
      const h = y1 - y0
      if (w <= 0 || h <= 0) continue

      if (it.status === 'different') {
        ctx.fillStyle = 'rgba(239, 68, 68, 0.25)'
        ctx.fillRect(x0, y0, w, h)
        ctx.strokeStyle = 'rgba(239, 68, 68, 0.9)'
      } else if (it.status === 'unreadable') {
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.9)'
      } else {
        ctx.strokeStyle = 'rgba(34, 197, 94, 0.45)'
      }
      ctx.lineWidth = lw
      ctx.strokeRect(x0, y0, w, h)

      if (it.selected) {
        ctx.strokeStyle = 'rgba(59, 130, 246, 1)'
        ctx.lineWidth = lw * 3
        ctx.strokeRect(x0 - lw * 2, y0 - lw * 2, w + lw * 4, h + lw * 4)
      }
    }
  }, [img, items])

  return <canvas ref={ref} style={{ maxWidth: '100%', height: 'auto', display: 'block' }} />
}

export default function FieldDiffViewer({ leftPath, rightPath }: Props) {
  const [status, setStatus] = useState('Loading images…')
  const [error, setError] = useState<string | null>(null)
  const [data, setData] = useState<Loaded | null>(null)
  const [selected, setSelected] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setData(null)
    setError(null)
    setSelected(null)

    async function run() {
      try {
        setStatus('Loading images…')
        const [leftImg, rightImg] = await Promise.all([
          loadImage(toFileUrl(leftPath)),
          loadImage(toFileUrl(rightPath))
        ])
        if (cancelled) return

        setStatus('Preprocessing…')
        const left = preprocessToDataUrl(leftImg)
        const right = preprocessToDataUrl(rightImg)
        if (cancelled) return

        setStatus('Locating fields + reading values… (10–30 s)')
        const { fields } = await window.api.compareFields(left.dataUrl, right.dataUrl)
        if (cancelled) return

        setData({ fields, leftImg, rightImg, leftScale: left.scale, rightScale: right.scale })
        setStatus('')
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Field comparison failed')
      }
    }

    run()
    return () => {
      cancelled = true
    }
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
      <div className="flex items-center justify-center py-10 text-zinc-500 text-sm gap-2">
        <span className="inline-block w-4 h-4 border-2 border-zinc-700 border-t-red-500 rounded-full animate-spin" />
        {status}
      </div>
    )
  }

  if (!data) return null

  const { fields, leftImg, rightImg, leftScale, rightScale } = data
  const diffCount = fields.filter((f) => f.status === 'different').length
  const unreadableCount = fields.filter((f) => f.status === 'unreadable').length

  const overlayItems = (side: 'left' | 'right'): OverlayItem[] =>
    fields.flatMap((f) => {
      const bbox = side === 'left' ? f.leftBbox : f.rightBbox
      if (!bbox) return []
      return [
        {
          key: f.field,
          rect: scaleRect(bbox, side === 'left' ? leftScale : rightScale),
          status: f.status,
          selected: selected === f.field
        }
      ]
    })

  return (
    <div className="flex flex-col gap-4">
      {/* Summary bar */}
      <div className="flex items-center gap-3 px-1">
        <span className={`text-sm font-bold ${diffCount === 0 ? 'text-emerald-400' : 'text-red-400'}`}>
          {diffCount === 0 ? '✓ All fields match' : `${diffCount} field${diffCount !== 1 ? 's' : ''} differ`}
        </span>
        {unreadableCount > 0 && (
          <span className="text-xs text-amber-400 bg-amber-900/30 px-2 py-0.5 rounded-full">
            {unreadableCount} unreadable
          </span>
        )}
        <span className="text-xs text-zinc-600 ml-auto">click an image to inspect a field</span>
      </div>

      {/* Image panels */}
      <div className="grid grid-cols-2 gap-4">
        <div className="flex flex-col gap-2">
          <span className="text-xs text-zinc-500 font-semibold uppercase tracking-wider text-center">
            Left — test
          </span>
          <div className="rounded-xl border border-zinc-800/60 bg-zinc-900 overflow-hidden flex items-center justify-center">
            <OverlayCanvas img={leftImg} items={overlayItems('left')} />
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <span className="text-xs text-zinc-500 font-semibold uppercase tracking-wider text-center">
            Right — reference
          </span>
          <div className="rounded-xl border border-zinc-800/60 bg-zinc-900 overflow-hidden flex items-center justify-center">
            <OverlayCanvas img={rightImg} items={overlayItems('right')} />
          </div>
        </div>
      </div>
    </div>
  )
}
