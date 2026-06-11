import type { Change } from 'diff'

interface Props {
  changes: Change[]
}

interface DiffLine {
  text: string
  type: 'added' | 'removed' | 'unchanged'
}

function buildLines(changes: Change[]): DiffLine[] {
  const lines: DiffLine[] = []
  for (const change of changes) {
    const type = change.added ? 'added' : change.removed ? 'removed' : 'unchanged'
    const raw = change.value.endsWith('\n')
      ? change.value.slice(0, -1)
      : change.value
    for (const text of raw.split('\n')) {
      lines.push({ text, type })
    }
  }
  return lines
}

const LINE_STYLES: Record<DiffLine['type'], string> = {
  added: 'bg-green-950 text-green-200 border-l-4 border-green-500',
  removed: 'bg-red-950 text-red-200 border-l-4 border-red-500',
  unchanged: 'text-gray-300'
}

const LINE_PREFIX: Record<DiffLine['type'], string> = {
  added: '+',
  removed: '-',
  unchanged: ' '
}

export default function DiffViewer({ changes }: Props) {
  const lines = buildLines(changes)
  const hasChanges = lines.some((l) => l.type !== 'unchanged')

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3 text-xs text-gray-500">
        <span className="flex items-center gap-1.5">
          <span className="inline-block w-3 h-3 bg-red-800 border-l-2 border-red-500" />
          In left image, not in model
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block w-3 h-3 bg-green-900 border-l-2 border-green-500" />
          In model, not in left image
        </span>
      </div>

      {!hasChanges ? (
        <div className="rounded-md bg-gray-900 border border-gray-800 px-4 py-3 text-sm text-gray-400">
          No differences found — the extracted text is identical.
        </div>
      ) : (
        <div className="rounded-md border border-gray-800 overflow-auto font-mono text-sm">
          {lines.map((line, i) => (
            <div
              key={i}
              className={`flex px-3 py-0.5 ${LINE_STYLES[line.type]}`}
            >
              <span className="select-none w-5 shrink-0 text-xs opacity-60">
                {LINE_PREFIX[line.type]}
              </span>
              <span className="whitespace-pre-wrap break-all">{line.text || ' '}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
