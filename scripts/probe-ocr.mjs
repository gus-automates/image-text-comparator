// Debug probe: print the word-level OCR lines the anchor pass sees for an image.
// Run with: npx electron scripts/probe-ocr.mjs <image> [psm]
import { app, nativeImage } from 'electron'
import { createWorker } from 'tesseract.js'
import { join } from 'path'

app.whenReady().then(async () => {
  try {
    const args = process.argv.slice(2).filter((a) => !a.startsWith('-'))
    const psm = /^\d+$/.test(args[args.length - 1]) ? args.pop() : null
    const path = args[args.length - 1]
    let img = nativeImage.createFromPath(path)
    if (img.getSize().width < 1000) img = img.resize({ width: img.getSize().width * 2, quality: 'best' })
    const worker = await createWorker('eng', 1, {
      langPath: join(app.getAppPath(), 'resources', 'tessdata'),
      gzip: false
    })
    if (psm) await worker.setParameters({ tessedit_pageseg_mode: psm })
    const res = await worker.recognize(img.toDataURL(), {}, { tsv: true })
    const rows = (res.data.tsv ?? '').trim().split('\n').slice(1)
    const lines = new Map()
    for (const row of rows) {
      const p = row.split('\t')
      if (p.length < 12) continue
      const key = `${p[2]}_${p[3]}_${p[4]}`
      if (parseInt(p[0]) === 5 && (p[11] ?? '').trim()) {
        if (!lines.has(key)) lines.set(key, [])
        lines.get(key).push(`${p[11].trim()}[${p[6]},${p[7]}]`)
      }
    }
    for (const [k, words] of lines) console.log(k, '::', words.join(' '))
    await worker.terminate()
    app.exit(0)
  } catch (e) {
    console.error(e)
    app.exit(1)
  }
})
