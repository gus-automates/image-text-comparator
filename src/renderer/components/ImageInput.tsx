import { useRef, useEffect, useState } from 'react'
import RegionSelector from './RegionSelector'

export interface ImageRect { x: number; y: number; w: number; h: number }

interface Props {
  label: string
  imagePath: string
  onPathChange: (path: string) => void
  onBrowse: () => void
  selection: ImageRect | null
  onSelectionChange: (rect: ImageRect | null) => void
}

function toFileUrl(p: string): string {
  return 'file:///' + p.replace(/\\/g, '/')
}

export default function ImageInput({ label, imagePath, onPathChange, onBrowse, selection, onSelectionChange }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const selectionRef = useRef<ImageRect | null>(null)
  selectionRef.current = selection
  const [showSelector, setShowSelector] = useState(false)

  // Draw the committed selection rect on the small preview canvas
  function drawPreview() {
    const canvas = canvasRef.current
    const c = containerRef.current
    const img = imgRef.current
    if (!canvas || !c || !img || !img.naturalWidth) return
    if (canvas.width !== canvas.clientWidth) canvas.width = canvas.clientWidth
    if (canvas.height !== canvas.clientHeight) canvas.height = canvas.clientHeight
    const ctx = canvas.getContext('2d')!
    ctx.clearRect(0, 0, canvas.width, canvas.height)

    const sel = selectionRef.current
    if (!sel) return

    const scale = Math.min(c.clientWidth / img.naturalWidth, c.clientHeight / img.naturalHeight)
    const rw = img.naturalWidth * scale
    const rh = img.naturalHeight * scale
    const ox = (c.clientWidth - rw) / 2
    const oy = (c.clientHeight - rh) / 2

    const x1 = ox + sel.x * scale
    const y1 = oy + sel.y * scale
    const x2 = ox + (sel.x + sel.w) * scale
    const y2 = oy + (sel.y + sel.h) * scale

    ctx.fillStyle = 'rgba(0,0,0,0.5)'
    ctx.fillRect(ox, oy, rw, y1 - oy)
    ctx.fillRect(ox, y2, rw, oy + rh - y2)
    ctx.fillRect(ox, y1, x1 - ox, y2 - y1)
    ctx.fillRect(x2, y1, ox + rw - x2, y2 - y1)

    ctx.strokeStyle = '#3b82f6'
    ctx.lineWidth = 1.5
    ctx.setLineDash([5, 3])
    ctx.strokeRect(x1, y1, x2 - x1, y2 - y1)
    ctx.setLineDash([])
  }

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { drawPreview() }, [selection])

  return (
    <>
      <div className="flex flex-col gap-2">
        <label className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">
          {label}
        </label>

        <div className="flex gap-2">
          <input
            type="text"
            value={imagePath}
            onChange={(e) => onPathChange(e.target.value)}
            placeholder="Enter path or browse…"
            className="flex-1 bg-zinc-900 border border-zinc-700/60 rounded-lg px-3 py-1.5 text-sm text-zinc-200 placeholder-zinc-600 focus:outline-none focus:border-red-500/70"
          />
          <button
            onClick={onBrowse}
            className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 border border-zinc-700/60 rounded-lg text-sm text-zinc-300 transition-colors"
          >
            Browse
          </button>
        </div>

        {/* Preview */}
        <div ref={containerRef} className="relative h-64 rounded-xl border border-zinc-800/60 bg-zinc-900 overflow-hidden flex items-center justify-center">
          {imagePath ? (
            <>
              <img
                ref={imgRef}
                src={toFileUrl(imagePath)}
                alt="preview"
                className="absolute inset-0 w-full h-full object-contain pointer-events-none select-none"
                onLoad={() => drawPreview()}
                onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }}
              />
              {/* Selection overlay (read-only visualization) */}
              <canvas
                ref={canvasRef}
                className="absolute inset-0 w-full h-full pointer-events-none"
              />
              {/* Click target to open full-screen selector */}
              <button
                onClick={() => setShowSelector(true)}
                className="absolute inset-0 w-full h-full flex items-end justify-center pb-3 group"
                title="Click to select OCR region"
              >
                <span className="text-xs bg-zinc-900/80 group-hover:bg-red-700 border border-zinc-600 group-hover:border-red-500 text-zinc-300 group-hover:text-white px-3 py-1 rounded-lg transition-colors">
                  {selection ? 'Change region' : 'Select region'}
                </span>
              </button>
            </>
          ) : (
            <div className="flex flex-col items-center justify-center gap-2 text-zinc-700">
              <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
              </svg>
              <span className="text-sm">No image selected</span>
            </div>
          )}
        </div>

        <p className="text-xs min-h-[1rem]">
          {imagePath
            ? selection
              ? <><span className="text-red-400">Region selected</span><span className="text-zinc-600"> — <button className="underline hover:text-zinc-400" onClick={() => onSelectionChange(null)}>clear</button> to scan full image</span></>
              : <span className="text-zinc-600">No region selected — full image will be scanned</span>
            : null}
        </p>
      </div>

      {showSelector && imagePath && (
        <RegionSelector
          imagePath={imagePath}
          onSelect={(rect) => { onSelectionChange(rect); setShowSelector(false) }}
          onCancel={() => setShowSelector(false)}
        />
      )}
    </>
  )
}
