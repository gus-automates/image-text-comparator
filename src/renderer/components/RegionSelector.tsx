import { useRef, useEffect, useState } from 'react'
import type { ImageRect } from './ImageInput'

interface Props {
  imagePath: string
  onSelect: (rect: ImageRect) => void
  onCancel: () => void
}

function toFileUrl(p: string) {
  return 'file:///' + p.replace(/\\/g, '/')
}

export default function RegionSelector({ imagePath, onSelect, onCancel }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const anchorRef = useRef<{ x: number; y: number } | null>(null)
  const [phase, setPhase] = useState<'first' | 'second'>('first')

  function getImageRect() {
    const c = containerRef.current
    const img = imgRef.current
    if (!c || !img || !img.naturalWidth) return null
    const scale = Math.min(c.clientWidth / img.naturalWidth, c.clientHeight / img.naturalHeight)
    const rw = img.naturalWidth * scale
    const rh = img.naturalHeight * scale
    return { x: (c.clientWidth - rw) / 2, y: (c.clientHeight - rh) / 2, w: rw, h: rh, scale }
  }

  function draw(livePos?: { x: number; y: number }) {
    const canvas = canvasRef.current
    if (!canvas) return
    if (canvas.width !== canvas.clientWidth) canvas.width = canvas.clientWidth
    if (canvas.height !== canvas.clientHeight) canvas.height = canvas.clientHeight
    const ctx = canvas.getContext('2d')!
    ctx.clearRect(0, 0, canvas.width, canvas.height)

    const anchor = anchorRef.current
    const ir = getImageRect()

    if (anchor && livePos && ir) {
      const x1 = Math.min(anchor.x, livePos.x)
      const y1 = Math.min(anchor.y, livePos.y)
      const x2 = Math.max(anchor.x, livePos.x)
      const y2 = Math.max(anchor.y, livePos.y)

      ctx.fillStyle = 'rgba(0,0,0,0.55)'
      ctx.fillRect(ir.x, ir.y, ir.w, y1 - ir.y)
      ctx.fillRect(ir.x, y2, ir.w, ir.y + ir.h - y2)
      ctx.fillRect(ir.x, y1, x1 - ir.x, y2 - y1)
      ctx.fillRect(x2, y1, ir.x + ir.w - x2, y2 - y1)

      ctx.strokeStyle = '#3b82f6'
      ctx.lineWidth = 2
      ctx.setLineDash([7, 4])
      ctx.strokeRect(x1, y1, x2 - x1, y2 - y1)
      ctx.setLineDash([])
    }

    if (anchor) {
      ctx.fillStyle = '#3b82f6'
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.arc(anchor.x, anchor.y, 7, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    }
  }

  function getPoint(e: React.MouseEvent) {
    const r = canvasRef.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  function toImageCoords(cx: number, cy: number) {
    const ir = getImageRect()
    if (!ir) return null
    const img = imgRef.current!
    return {
      x: Math.max(0, Math.min(img.naturalWidth, (cx - ir.x) / ir.scale)),
      y: Math.max(0, Math.min(img.naturalHeight, (cy - ir.y) / ir.scale)),
    }
  }

  function handleClick(e: React.MouseEvent<HTMLCanvasElement>) {
    if (!imgRef.current?.naturalWidth) return
    const p = getPoint(e)

    if (!anchorRef.current) {
      anchorRef.current = p
      setPhase('second')
      draw()
    } else {
      const anchor = anchorRef.current
      anchorRef.current = null
      setPhase('first')

      const p1 = toImageCoords(Math.min(anchor.x, p.x), Math.min(anchor.y, p.y))
      const p2 = toImageCoords(Math.max(anchor.x, p.x), Math.max(anchor.y, p.y))
      if (!p1 || !p2) return

      const w = p2.x - p1.x
      const h = p2.y - p1.y
      if (w < 5 || h < 5) { draw(); return }

      onSelect({ x: Math.round(p1.x), y: Math.round(p1.y), w: Math.round(w), h: Math.round(h) })
    }
  }

  function handleMouseMove(e: React.MouseEvent<HTMLCanvasElement>) {
    if (!anchorRef.current) return
    draw(getPoint(e))
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black">
      {/* Toolbar */}
      <div className="shrink-0 flex items-center justify-between px-5 py-3 bg-gray-900 border-b border-gray-700">
        <span className="text-sm text-gray-300">
          {phase === 'first'
            ? 'Click to set the first corner of your selection'
            : <span className="text-yellow-300 font-medium">First corner set — click to complete the region</span>}
        </span>
        <button
          onClick={onCancel}
          className="text-sm text-gray-400 hover:text-white border border-gray-700 hover:border-gray-500 px-4 py-1.5 rounded transition-colors"
        >
          Cancel (Esc)
        </button>
      </div>

      {/* Full image area */}
      <div ref={containerRef} className="relative flex-1 overflow-hidden">
        <img
          ref={imgRef}
          src={toFileUrl(imagePath)}
          alt="select region"
          className="absolute inset-0 w-full h-full object-contain pointer-events-none select-none"
          onLoad={() => draw()}
        />
        <canvas
          ref={canvasRef}
          className="absolute inset-0 w-full h-full"
          style={{ cursor: 'crosshair' }}
          onClick={handleClick}
          onMouseMove={handleMouseMove}
        />
      </div>
    </div>
  )
}
