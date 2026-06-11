import type { FieldCompareResult } from '../shared/fieldTypes'

interface OcrLine {
  text: string
  bbox: { x0: number; y0: number; x1: number; y1: number }
}

declare global {
  interface Window {
    api: {
      openFile: () => Promise<string | null>
      compareOcr: (leftDataUrl: string, rightDataUrl: string) => Promise<{ leftLines: OcrLine[]; rightLines: OcrLine[] }>
      compareFields: (leftDataUrl: string, rightDataUrl: string) => Promise<FieldCompareResult>
    }
  }
}

export {}
