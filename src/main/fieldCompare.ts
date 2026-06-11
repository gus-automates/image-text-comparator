import { app, nativeImage } from 'electron'
import { mkdir, writeFile } from 'fs/promises'
import { join } from 'path'
import { createWorker, PSM } from 'tesseract.js'
import schema from '../shared/field-schema.json'
import type { Bbox, FieldCompareResult, FieldResult } from '../shared/fieldTypes'

type Worker = Awaited<ReturnType<typeof createWorker>>

interface Word {
  text: string
  bbox: Bbox
}

interface OcrLine {
  words: Word[]
}

// Checkbox is "checked" when the dark-pixel ratio of the sample disc at the
// box centre exceeds this. Calibrate with ITC_DEBUG=1 (ink ratios are also
// returned in every FieldResult).
const CHECKED_INK_THRESHOLD = 0.15
const DARK_LEVEL = 110 // 0-255; below this a pixel counts as "ink"

// ---------------------------------------------------------------------------
// TSV parsing — level 4 rows are line bboxes, level 5 rows are words.
// We keep word-level bboxes because labels and values often merge into a
// single OCR line; anchoring needs the label words only.
// ---------------------------------------------------------------------------

function parseTsvWords(tsv: string): OcrLine[] {
  const rows = tsv.trim().split('\n').slice(1)
  const lineMap = new Map<string, OcrLine>()

  for (const row of rows) {
    const p = row.split('\t')
    if (p.length < 12) continue
    const level = parseInt(p[0])
    const key = `${p[2]}_${p[3]}_${p[4]}`
    const left = parseInt(p[6]), top = parseInt(p[7]), w = parseInt(p[8]), h = parseInt(p[9])

    if (level === 4) {
      lineMap.set(key, { words: [] })
    } else if (level === 5) {
      const text = (p[11] ?? '').trim()
      if (!text) continue
      if (!lineMap.has(key)) lineMap.set(key, { words: [] })
      lineMap.get(key)!.words.push({ text, bbox: { x0: left, y0: top, x1: left + w, y1: top + h } })
    }
  }

  return Array.from(lineMap.values()).filter((l) => l.words.length > 0)
}

// ---------------------------------------------------------------------------
// Label anchoring — fuzzy token-sequence match against OCR words
// ---------------------------------------------------------------------------

function levenshtein(a: string, b: string): number {
  if (a === b) return 0
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      )
    }
    prev = cur
  }
  return prev[b.length]
}

const normToken = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
const maxDist = (token: string) => (token.length <= 4 ? 1 : 2)

function unionBbox(bboxes: Bbox[]): Bbox {
  return {
    x0: Math.min(...bboxes.map((b) => b.x0)),
    y0: Math.min(...bboxes.map((b) => b.y0)),
    x1: Math.max(...bboxes.map((b) => b.x1)),
    y1: Math.max(...bboxes.map((b) => b.y1))
  }
}

// Find the bbox of a schema label: a run of consecutive words in one OCR line
// whose tokens each fuzzy-match the label tokens. Lowest total edit distance
// wins; ties go to the topmost occurrence.
function findAnchor(lines: OcrLine[], label: string): Bbox | null {
  const tokens = label.split(/\s+/).map(normToken).filter(Boolean)
  if (tokens.length === 0) return null

  let best: { bbox: Bbox; score: number } | null = null

  for (const line of lines) {
    const words = line.words
    for (let s = 0; s + tokens.length <= words.length; s++) {
      let score = 0
      let ok = true
      for (let k = 0; k < tokens.length; k++) {
        const w = normToken(words[s + k].text)
        const d = w ? levenshtein(w, tokens[k]) : Infinity
        if (d > maxDist(tokens[k])) {
          ok = false
          break
        }
        score += d
      }
      if (!ok) continue
      const bbox = unionBbox(words.slice(s, s + tokens.length).map((w) => w.bbox))
      if (!best || score < best.score || (score === best.score && bbox.y0 < best.bbox.y0)) {
        best = { bbox, score }
      }
    }
  }

  return best?.bbox ?? null
}

// ---------------------------------------------------------------------------
// Region geometry
// ---------------------------------------------------------------------------

function clampRect(r: Bbox, imgW: number, imgH: number): Bbox {
  return {
    x0: Math.max(0, Math.round(r.x0)),
    y0: Math.max(0, Math.round(r.y0)),
    x1: Math.min(imgW, Math.round(r.x1)),
    y1: Math.min(imgH, Math.round(r.y1))
  }
}

// Value sits to the right of the label, on the same row. Right edge stops at
// 93% of the image width to exclude the dropdown-arrow glyph some themes draw.
// Vertical padding is generous enough to tolerate baseline misalignment between
// the two images (different scales) without clipping the value text. The box's
// horizontal border lines that this padding inevitably includes are erased
// later by eraseBorderLines, so they no longer confuse OCR.
function valueRect(anchor: Bbox, imgW: number, imgH: number): Bbox {
  const h = anchor.y1 - anchor.y0
  return clampRect(
    { x0: anchor.x1 + 0.4 * h, y0: anchor.y0 - 0.22 * h, x1: imgW * 0.93, y1: anchor.y1 + 0.22 * h },
    imgW,
    imgH
  )
}

// Mean brightness (0-255) over a rect, from the preprocessed grayscale bitmap.
function meanBrightness(bitmap: Buffer, imgW: number, rect: Bbox): number {
  let sum = 0
  let n = 0
  for (let y = rect.y0; y < rect.y1; y++) {
    for (let x = rect.x0; x < rect.x1; x++) {
      sum += bitmap[(y * imgW + x) * 4]
      n++
    }
  }
  return n > 0 ? sum / n : 255
}

// OCR a single value row. Crucial: actually CROP the region out of the image and
// upscale it, rather than passing a `rectangle` to recognize() on the full image.
// The full-image-with-rectangle path runs whole-page layout analysis and clips
// the result, which makes single-line mode bail unpredictably on this textured
// serif font (empty results on ~half the fields). An isolated, upscaled, tightly
// cropped line gives Tesseract a clean single line at adequate resolution.
const TARGET_H = 110 // text line height Tesseract reads reliably

// Paint over the value box's horizontal border lines (top/bottom box edges):
// any near-full-width dark row becomes background. These spanning lines are what
// Tesseract mistakes for the text line, producing garbage on short values. Glyph
// strokes never fill a whole row, so text survives. (Vertical edges are left
// alone — erasing full-height columns is too aggressive at this resolution and
// destabilises adjacent fields; cleanValue trims the stray leading "[" / "|"
// they produce instead.) Mutates b.
function eraseBorderLines(b: Buffer, w: number, h: number): void {
  const BG = 235
  for (let y = 0; y < h; y++) {
    let dark = 0
    for (let x = 0; x < w; x++) if (b[(y * w + x) * 4] < DARK_LEVEL) dark++
    if (dark > w * 0.7) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      b[i] = b[i + 1] = b[i + 2] = BG
    }
  }
}

async function recognizeCrop(
  worker: Worker,
  img: Electron.NativeImage,
  rect: Bbox,
  invert: boolean
): Promise<string> {
  const w = rect.x1 - rect.x0
  const h = rect.y1 - rect.y0
  if (w < 4 || h < 4) return ''
  const crop = img.crop({ x: rect.x0, y: rect.y0, width: w, height: h })
  const sz = crop.getSize()
  const b = Buffer.from(crop.toBitmap())
  if (invert) {
    for (let i = 0; i < b.length; i += 4) {
      b[i] = 255 - b[i]
      b[i + 1] = 255 - b[i + 1]
      b[i + 2] = 255 - b[i + 2]
    }
  }
  eraseBorderLines(b, sz.width, sz.height)
  let clean = nativeImage.createFromBitmap(b, { width: sz.width, height: sz.height })
  if (sz.height < TARGET_H) clean = clean.resize({ height: TARGET_H, quality: 'best' })
  const res = await worker.recognize(clean.toDataURL())
  return res.data.text ?? ''
}

async function ocrCropLine(
  worker: Worker,
  img: Electron.NativeImage,
  bitmap: Buffer,
  imgW: number,
  rect: Bbox
): Promise<{ text: string; tight: Bbox }> {
  const text = await recognizeCrop(worker, img, rect, false)
  if (cleanValue(text)) return { text, tight: rect }

  // Highlighted/selected fields render light text on a dark fill (e.g. the
  // Location button). If the straight pass came back empty and the row is
  // dark-dominant, invert and retry.
  if (meanBrightness(bitmap, imgW, rect) < 150) {
    const inverted = await recognizeCrop(worker, img, rect, true)
    if (cleanValue(inverted)) return { text: inverted, tight: rect }
  }

  // Retry ladder for crops the single-line pass reads as empty/junk — short
  // values ("Hard", "300") inside bordered boxes are the usual victims.
  // 1. Tighter vertical crop: shave the padding so the box's border lines
  //    fall outside the crop entirely instead of relying on eraseBorderLines.
  const h = rect.y1 - rect.y0
  const tighter: Bbox = { x0: rect.x0, y0: rect.y0 + 0.18 * h, x1: rect.x1, y1: rect.y1 - 0.18 * h }
  if (tighter.y1 - tighter.y0 >= 4) {
    const t = await recognizeCrop(worker, img, tighter, false)
    if (cleanValue(t)) return { text: t, tight: rect }
  }

  // 2. Single-word segmentation: PSM 7 sometimes bails on a lone short word;
  //    PSM 8 assumes exactly one word and is far more stubborn about reading it.
  await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_WORD })
  try {
    const word = await recognizeCrop(worker, img, rect, false)
    if (cleanValue(word)) return { text: word, tight: rect }
    if (tighter.y1 - tighter.y0 >= 4) {
      const tw = await recognizeCrop(worker, img, tighter, false)
      if (cleanValue(tw)) return { text: tw, tight: rect }
    }
  } finally {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE })
  }

  return { text, tight: rect }
}

// ---------------------------------------------------------------------------
// Checkbox detection. The box sits left of its label, but the gap and box size
// vary by theme, so a fixed offset is unreliable (a guess landing on the box
// border reads as ink). Instead, scan a strip left of the label for dark
// columns: the box border/mark bound the box extents, and their midpoint is
// the box centre. The ink sample is then a small disc at that centre — a
// check/X mark always crosses the centre, the border never does.
// Bitmap is BGRA; images arrive grayscale-preprocessed, so one channel (B)
// suffices.
// ---------------------------------------------------------------------------

interface BoxLocation {
  cx: number
  cy: number
  half: number // half the detected box width
}

function locateCheckbox(bitmap: Buffer, imgW: number, imgH: number, anchor: Bbox): BoxLocation {
  const h = anchor.y1 - anchor.y0
  const cy = (anchor.y0 + anchor.y1) / 2
  const x0 = Math.max(0, Math.round(anchor.x0 - 3 * h))
  const x1 = Math.max(0, Math.round(anchor.x0 - 0.2 * h))
  const y0 = Math.max(0, Math.round(cy - 0.9 * h))
  const y1 = Math.min(imgH, Math.round(cy + 0.9 * h))

  let first = -1
  let last = -1
  for (let x = x0; x < x1; x++) {
    let dark = 0
    for (let y = y0; y < y1; y++) {
      if (bitmap[(y * imgW + x) * 4] < DARK_LEVEL) dark++
    }
    if (dark >= 2) {
      if (first < 0) first = x
      last = x
    }
  }

  if (first < 0 || last - first < 0.5 * h) {
    // No box structure found (e.g. borderless theme) — fall back to an offset guess.
    return { cx: anchor.x0 - 1.2 * h, cy, half: 0.6 * h }
  }
  return { cx: (first + last) / 2, cy, half: (last - first) / 2 }
}

function checkboxRect(loc: BoxLocation, imgW: number, imgH: number): Bbox {
  return clampRect(
    { x0: loc.cx - loc.half, y0: loc.cy - loc.half, x1: loc.cx + loc.half, y1: loc.cy + loc.half },
    imgW,
    imgH
  )
}

// Dark-pixel ratio of the box INTERIOR — a square inset to ~60% of the box so
// the thick border is excluded. An empty box's interior is blank (~0); a check
// or X mark fills a real fraction of it. Measuring the interior (not just a
// centre disc) tolerates small localisation error: a slightly-off disc can clip
// the border and read empty boxes as ~0.18, but the inset interior stays clean.
function centerInkRatio(bitmap: Buffer, imgW: number, imgH: number, loc: BoxLocation): number {
  const { cx, cy } = loc
  const inset = loc.half * 0.6
  let dark = 0
  let total = 0
  const y0 = Math.max(0, Math.floor(cy - inset))
  const y1 = Math.min(imgH - 1, Math.ceil(cy + inset))
  const x0 = Math.max(0, Math.floor(cx - inset))
  const x1 = Math.min(imgW - 1, Math.ceil(cx + inset))
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      total++
      if (bitmap[(y * imgW + x) * 4] < DARK_LEVEL) dark++
    }
  }
  return total > 0 ? dark / total : 0
}

// ---------------------------------------------------------------------------
// Value normalisation
// ---------------------------------------------------------------------------

// Display form. The value box's left/right borders and the dropdown arrow leak
// into the crop and OCR as junk that must be stripped, or two readings of the
// same value diverge ("Normal" vs "(Normal") and get flagged as a difference:
//   - leading box border  → a stray "[" "(" "|" or a glued/spaced "I"/"l"/"e"
//   - trailing arrow glyph → a stray "v" "7" "==" after a space
// Only "<" is preserved at the head, for "<None>".
function cleanValue(raw: string): string {
  return raw
    .replace(/[“”‘’]/g, '') // curly quotes the arrow glyph picks up
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[^0-9A-Za-z<]+/, '') // leading punctuation (incl. "[" "(" "|")
    .replace(/^[Ile]\s+(?=[A-Za-z])/, '') // stray border letter + space: "I Normal" → "Normal"
    .replace(/^[Il](?=[A-Z<])/, '') // glued border letter: "IStandard" → "Standard", "I<None>" → "<None>"
    .replace(/[^0-9A-Za-z>)]+$/, '') // trailing punctuation (keeps ">" for "<None>")
    .replace(/\s+\S{1,2}$/, '') // trailing stray 1-2 char token = dropdown arrow ("Standard <i" → "Standard")
    .trim()
}

// Comparison form: case/punctuation-insensitive.
const normValue = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

// Whether two extracted values represent the same setting. Exact after
// normalisation, OR within one edit on a longer word — both images are OCR'd by
// the same engine on the same stylised font, so a single-char discrepancy on a
// 6+ char value ("Standara" vs "Standard") is almost always OCR noise, not a
// real difference. The length guard keeps short values strict: "300" vs "200"
// is one edit but a genuine difference, so it must still register.
function valuesMatch(a: string, b: string): boolean {
  const na = normValue(a)
  const nb = normValue(b)
  if (na === nb) return true
  const maxLen = Math.max(na.length, nb.length)
  return maxLen >= 6 && levenshtein(na, nb) <= 1
}

// ---------------------------------------------------------------------------
// Per-image analysis
// ---------------------------------------------------------------------------

interface ImageExtract {
  dropdowns: Map<string, { value: string | null; rect: Bbox | null }>
  checkboxes: Map<string, { checked: boolean | null; ink: number | null; rect: Bbox | null }>
}

async function debugDump(img: Electron.NativeImage, rect: Bbox, name: string): Promise<void> {
  if (!process.env.ITC_DEBUG) return
  try {
    const dir = join(app.getPath('temp'), 'itc-debug')
    await mkdir(dir, { recursive: true })
    const crop = img.crop({ x: rect.x0, y: rect.y0, width: rect.x1 - rect.x0, height: rect.y1 - rect.y0 })
    await writeFile(join(dir, `${name}.png`), crop.toPNG())
  } catch {
    // debug-only; never fail the comparison
  }
}

async function analyzeImage(worker: Worker, dataUrl: string, side: string): Promise<ImageExtract> {
  // Full-image pass: locate label anchors. SPARSE_TEXT is essential — default
  // layout analysis treats form rows (label + bordered value box) as
  // tables/figures and drops their text entirely; sparse mode finds text
  // anywhere without layout assumptions.
  await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT })
  const full = await worker.recognize(dataUrl, {}, { tsv: true })
  const lines = parseTsvWords(full.data.tsv ?? '')

  const img = nativeImage.createFromDataURL(dataUrl)
  const { width: imgW, height: imgH } = img.getSize()
  const bitmap = img.toBitmap()

  const dropdowns: ImageExtract['dropdowns'] = new Map()
  const checkboxes: ImageExtract['checkboxes'] = new Map()

  // Checkboxes: pure pixel analysis, no OCR.
  for (const label of schema.checkboxes) {
    const anchor = findAnchor(lines, label)
    if (!anchor) {
      checkboxes.set(label, { checked: null, ink: null, rect: null })
      continue
    }
    const loc = locateCheckbox(bitmap, imgW, imgH, anchor)
    const rect = checkboxRect(loc, imgW, imgH)
    const ink = centerInkRatio(bitmap, imgW, imgH, loc)
    checkboxes.set(label, { checked: ink > CHECKED_INK_THRESHOLD, ink, rect })
    await debugDump(img, rect, `${side}-cb-${label.replace(/\W+/g, '_')}-${ink.toFixed(2)}`)
  }

  // Dropdown values: targeted single-line re-OCR of the crop right of each label.
  await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE })
  for (const label of schema.dropdowns) {
    const anchor = findAnchor(lines, label)
    if (!anchor) {
      dropdowns.set(label, { value: null, rect: null })
      continue
    }
    const rect = valueRect(anchor, imgW, imgH)
    if (rect.x1 - rect.x0 < 4 || rect.y1 - rect.y0 < 4) {
      dropdowns.set(label, { value: null, rect })
      continue
    }
    const { text: rawText, tight } = await ocrCropLine(worker, img, bitmap, imgW, rect)
    const value = cleanValue(rawText)
    dropdowns.set(label, { value: value || null, rect: tight })
    if (process.env.ITC_DEBUG) {
      console.error(
        `[${side}] ${label.padEnd(16)} tight=${JSON.stringify(tight)} raw=${JSON.stringify(rawText.replace(/\n/g, ' ').trim())} -> ${JSON.stringify(value)}`
      )
    }
    await debugDump(img, tight, `${side}-dd-${label.replace(/\W+/g, '_')}`)
  }

  return { dropdowns, checkboxes }
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

async function withWorker<T>(langPath: string, fn: (w: Worker) => Promise<T>): Promise<T> {
  const worker = await createWorker('eng', 1, { langPath, gzip: false })
  try {
    return await fn(worker)
  } finally {
    await worker.terminate()
  }
}

export async function compareFields(
  leftDataUrl: string,
  rightDataUrl: string,
  langPath: string
): Promise<FieldCompareResult> {
  const [left, right] = await Promise.all([
    withWorker(langPath, (w) => analyzeImage(w, leftDataUrl, 'left')),
    withWorker(langPath, (w) => analyzeImage(w, rightDataUrl, 'right'))
  ])

  const fields: FieldResult[] = []

  for (const label of schema.dropdowns) {
    const l = left.dropdowns.get(label)!
    const r = right.dropdowns.get(label)!
    const status: FieldResult['status'] =
      l.value == null || r.value == null
        ? 'unreadable'
        : valuesMatch(l.value, r.value)
          ? 'match'
          : 'different'
    fields.push({
      field: label,
      kind: 'dropdown',
      left: l.value,
      right: r.value,
      status,
      leftBbox: l.rect ?? undefined,
      rightBbox: r.rect ?? undefined
    })
  }

  for (const label of schema.checkboxes) {
    const l = left.checkboxes.get(label)!
    const r = right.checkboxes.get(label)!
    const status: FieldResult['status'] =
      l.checked == null || r.checked == null
        ? 'unreadable'
        : l.checked === r.checked
          ? 'match'
          : 'different'
    fields.push({
      field: label,
      kind: 'checkbox',
      left: l.checked,
      right: r.checked,
      status,
      leftBbox: l.rect ?? undefined,
      rightBbox: r.rect ?? undefined,
      leftInk: l.ink ?? undefined,
      rightInk: r.ink ?? undefined
    })
  }

  return { fields }
}
