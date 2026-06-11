// OCR a crop PNG under several PSM modes. Run: npx electron scripts/test-psm.mjs <png>
import { app, nativeImage } from 'electron'
import { createWorker, PSM } from 'tesseract.js'
import { join } from 'path'

app.whenReady().then(async () => {
  const path = process.argv[process.argv.length - 1]
  let img = nativeImage.createFromPath(path)
  if (img.getSize().height < 110) img = img.resize({ height: 110, quality: 'best' })
  const worker = await createWorker('eng', 1, {
    langPath: join(app.getAppPath(), 'resources', 'tessdata'),
    gzip: false
  })
  const modes = { SINGLE_LINE: PSM.SINGLE_LINE, SPARSE_TEXT: PSM.SPARSE_TEXT, SINGLE_BLOCK: PSM.SINGLE_BLOCK, SINGLE_WORD: PSM.SINGLE_WORD, RAW_LINE: PSM.RAW_LINE }
  for (const [name, psm] of Object.entries(modes)) {
    await worker.setParameters({ tessedit_pageseg_mode: psm })
    const res = await worker.recognize(img.toDataURL())
    console.log(name.padEnd(13), JSON.stringify((res.data.text ?? '').replace(/\n/g, ' ').trim()))
  }
  await worker.terminate()
  app.exit(0)
})
