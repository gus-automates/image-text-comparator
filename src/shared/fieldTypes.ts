export interface Bbox {
  x0: number
  y0: number
  x1: number
  y1: number
}

export interface FieldResult {
  field: string
  kind: 'dropdown' | 'checkbox'
  left: string | boolean | null // null = label not found / value unreadable
  right: string | boolean | null
  status: 'match' | 'different' | 'unreadable'
  leftBbox?: Bbox // value/checkbox region in OCR-image coords, for highlighting
  rightBbox?: Bbox
  leftInk?: number // checkbox dark-pixel ratio, kept for threshold calibration
  rightInk?: number
}

export interface FieldCompareResult {
  fields: FieldResult[]
}
