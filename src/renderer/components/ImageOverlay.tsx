import { useEffect, useRef } from 'react'
import type { Change } from 'diff'

interface WordBox {
  text: string
  bbox: { x0: number; y0: number; x1: number; y1: number }
}

interface Props {
  imagePath: string
  leftLineWords: WordBox[][]   // lineWords[i] = words for line i
  changes: Change[]
}

export default function ImageOverlay({ imagePath, leftLineWords, changes }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const img = new Image()
    img.src = 'file:///' + imagePath.replace(/\\/g, '/')

    img.onload = () => {
      canvas.width = img.naturalWidth
      canvas.height = img.naturalHeight
      ctx.drawImage(img, 0, 0)

      const lw = Math.max(1, canvas.width / 800)

      // Walk diff changes to find which line indices (left-side) are removed vs unchanged
      const removedLines = new Set<number>()
      const unchangedLines = new Set<number>()
      let leftIdx = 0

      for (const change of changes) {
        const lineCount = change.count ?? change.value.split('\n').length

        if (change.removed) {
          for (let i = 0; i < lineCount; i++) removedLines.add(leftIdx + i)
          leftIdx += lineCount
        } else if (!change.added) {
          for (let i = 0; i < lineCount; i++) unchangedLines.add(leftIdx + i)
          leftIdx += lineCount
        }
        // added lines have no left-side counterpart — skip
      }

      // Draw word-level boxes for each line
      leftLineWords.forEach((words, lineIdx) => {
        const isRemoved = removedLines.has(lineIdx)
        const isUnchanged = unchangedLines.has(lineIdx)

        words.forEach(({ bbox }) => {
          const { x0, y0, x1, y1 } = bbox
          const w = x1 - x0
          const h = y1 - y0
          if (w <= 0 || h <= 0) return

          if (isRemoved) {
            ctx.fillStyle = 'rgba(239, 68, 68, 0.25)'
            ctx.strokeStyle = 'rgba(239, 68, 68, 0.9)'
            ctx.lineWidth = lw
            ctx.fillRect(x0, y0, w, h)
            ctx.strokeRect(x0, y0, w, h)
          } else if (isUnchanged) {
            ctx.strokeStyle = 'rgba(34, 197, 94, 0.55)'
            ctx.lineWidth = lw
            ctx.strokeRect(x0, y0, w, h)
          }
        })
      })
    }
  }, [imagePath, leftLineWords, changes])

  return (
    <canvas
      ref={canvasRef}
      style={{ maxWidth: '100%', height: 'auto', display: 'block' }}
    />
  )
}
