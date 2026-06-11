import { contextBridge, ipcRenderer } from 'electron'
import type { FieldCompareResult } from '../shared/fieldTypes'

interface OcrLine {
  text: string
  bbox: { x0: number; y0: number; x1: number; y1: number }
}

contextBridge.exposeInMainWorld('api', {
  openFile: (): Promise<string | null> =>
    ipcRenderer.invoke('open-file'),
  compareOcr: (leftDataUrl: string, rightDataUrl: string): Promise<{ leftLines: OcrLine[]; rightLines: OcrLine[] }> =>
    ipcRenderer.invoke('compare-ocr', leftDataUrl, rightDataUrl),
  compareFields: (leftDataUrl: string, rightDataUrl: string): Promise<FieldCompareResult> =>
    ipcRenderer.invoke('compare-fields', leftDataUrl, rightDataUrl)
})
