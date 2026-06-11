import { useState } from 'react'
import ImageInput from './components/ImageInput'
import type { ImageRect } from './components/ImageInput'
import CompareButton from './components/CompareButton'
import DiffCanvas from './components/DiffCanvas'
import TextDiffViewer from './components/TextDiffViewer'
import FieldDiffViewer from './components/FieldDiffViewer'

type Mode = 'fields' | 'pixel' | 'ocr'

const MODE_LABELS: Record<Mode, string> = {
  fields: 'Field Compare',
  ocr: 'OCR Text Diff',
  pixel: 'Pixel Diff'
}

export default function App() {
  const [leftPath, setLeftPath] = useState('')
  const [rightPath, setRightPath] = useState('')
  const [leftSelection, setLeftSelection] = useState<ImageRect | null>(null)
  const [rightSelection, setRightSelection] = useState<ImageRect | null>(null)
  const [comparing, setComparing] = useState(false)
  const [sensitivity, setSensitivity] = useState(60)
  const [mode, setMode] = useState<Mode>('fields')
  const [error, setError] = useState<string | null>(null)

  const handleBrowse = async (side: 'left' | 'right') => {
    const path = await window.api.openFile()
    if (!path) return
    if (side === 'left') { setLeftPath(path); setLeftSelection(null) }
    else { setRightPath(path); setRightSelection(null) }
    setComparing(false)
    setError(null)
  }

  const handleCompare = () => {
    if (!leftPath || !rightPath) {
      setError('Please select both images before comparing.')
      return
    }
    setError(null)
    setComparing(true)
  }

  const handleModeChange = (m: Mode) => {
    setMode(m)
    setComparing(false)
    setError(null)
  }

  const sensitivityLabel =
    sensitivity <= 33 ? 'Strict' : sensitivity <= 66 ? 'Balanced' : 'Tolerant'

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col">
      <header className="px-6 py-4 border-b border-zinc-800/60 flex items-center justify-between">
        <h1 className="text-lg font-bold tracking-tight text-white">Image Comparator</h1>

        {/* Mode toggle */}
        <div className="flex items-center gap-1 bg-zinc-900 border border-zinc-700/60 rounded-lg p-0.5">
          {(['fields', 'ocr', 'pixel'] as Mode[]).map((m) => (
            <button
              key={m}
              onClick={() => handleModeChange(m)}
              className={`px-3 py-1 text-xs rounded-md font-medium transition-colors ${
                mode === m
                  ? 'bg-red-600 text-white shadow'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {MODE_LABELS[m]}
            </button>
          ))}
        </div>
      </header>

      <main className="flex-1 flex flex-col gap-6 p-6">
        {/* Image inputs */}
        <div className="grid grid-cols-2 gap-4">
          <ImageInput
            label="Left — test"
            imagePath={leftPath}
            onPathChange={(p) => { setLeftPath(p); setLeftSelection(null); setComparing(false); setError(null) }}
            onBrowse={() => handleBrowse('left')}
            selection={leftSelection}
            onSelectionChange={setLeftSelection}
          />
          <div className="relative">
            <ImageInput
              label="Right — reference"
              imagePath={rightPath}
              onPathChange={(p) => { setRightPath(p); setRightSelection(null); setComparing(false); setError(null) }}
              onBrowse={() => handleBrowse('right')}
              selection={rightSelection}
              onSelectionChange={setRightSelection}
            />
            <span className="absolute top-0 right-0 text-xs bg-red-700 text-white px-2 py-0.5 rounded-bl rounded-tr font-medium">
              Reference
            </span>
          </div>
        </div>

        {/* Controls row */}
        <div className="flex items-center justify-center gap-6">
          {mode === 'pixel' && (
            <div className="flex items-center gap-3">
              <label className="text-xs text-zinc-400 whitespace-nowrap">Sensitivity</label>
              <input
                type="range"
                min={0}
                max={100}
                value={sensitivity}
                onChange={(e) => setSensitivity(Number(e.target.value))}
                className="w-32 accent-red-500"
              />
              <span className="text-xs text-zinc-500 w-16">{sensitivityLabel}</span>
            </div>
          )}
          <CompareButton onClick={handleCompare} disabled={!leftPath || !rightPath} />
        </div>

        {error && (
          <div className="rounded-lg bg-red-950/60 border border-red-800/60 text-red-300 px-4 py-3 text-sm">
            {error}
          </div>
        )}

        {comparing && leftPath && rightPath && (
          mode === 'pixel' ? (
            <DiffCanvas
              leftPath={leftPath}
              rightPath={rightPath}
              leftRect={leftSelection}
              rightRect={rightSelection}
              sensitivity={sensitivity}
            />
          ) : mode === 'ocr' ? (
            <TextDiffViewer
              leftPath={leftPath}
              rightPath={rightPath}
            />
          ) : (
            <FieldDiffViewer
              leftPath={leftPath}
              rightPath={rightPath}
            />
          )
        )}
      </main>
    </div>
  )
}
