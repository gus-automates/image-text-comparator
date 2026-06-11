import { app, BrowserWindow, ipcMain, dialog, nativeImage } from 'electron'
import { join } from 'path'
import { createWorker } from 'tesseract.js'
import { compareFields } from './fieldCompare'
import { preprocessNativeImage } from './preprocess'

function getLangPath(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'tessdata')
    : join(app.getAppPath(), 'resources', 'tessdata')
}

function createWindow(): void {
  const mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    webPreferences: {
      preload: join(__dirname, '../preload/index.mjs'),
      sandbox: false,
      webSecurity: false
    },
    title: 'Image Comparator'
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// Headless smoke test: ITC_SMOKE="left.png;right.png" runs the field comparison
// on two image files, prints JSON to stdout, and exits without opening a window.
async function runSmoke(spec: string): Promise<void> {
  const [leftPath, rightPath] = spec.split(';')
  const toDataUrl = (p: string): string => {
    const img = nativeImage.createFromPath(p)
    if (img.getSize().width === 0) throw new Error(`Could not load image: ${p}`)
    // Same preprocessing the renderer applies, so the smoke test is faithful.
    return preprocessNativeImage(img).dataUrl
  }
  const result = await compareFields(toDataUrl(leftPath), toDataUrl(rightPath), getLangPath())
  console.log(JSON.stringify(result, null, 2))
}

app.whenReady().then(() => {
  const smoke = process.env.ITC_SMOKE
  if (smoke) {
    runSmoke(smoke)
      .catch((e) => {
        console.error(e)
        process.exitCode = 1
      })
      .finally(() => app.exit())
    return
  }
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

ipcMain.handle('open-file', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog({
    properties: ['openFile'],
    filters: [
      { name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'bmp', 'gif', 'tiff', 'webp'] }
    ]
  })
  if (canceled || filePaths.length === 0) return null
  return filePaths[0]
})

ipcMain.handle('compare-fields', async (_event, leftDataUrl: string, rightDataUrl: string) => {
  return compareFields(leftDataUrl, rightDataUrl, getLangPath())
})

ipcMain.handle('compare-ocr', async (_event, leftDataUrl: string, rightDataUrl: string) => {
  const langPath = getLangPath()
  const worker = await createWorker('eng', 1, {
    langPath,
    gzip: false
  })
  try {
    const [leftResult, rightResult] = await Promise.all([
      worker.recognize(leftDataUrl, {}, { tsv: true }),
      worker.recognize(rightDataUrl, {}, { tsv: true })
    ])

    // Parse Tesseract TSV output — reliable across all versions.
    // TSV cols: level page_num block_num par_num line_num word_num left top width height conf text
    // level 4 = line bbox, level 5 = word text
    const mapLines = (result: Awaited<ReturnType<typeof worker.recognize>>) => {
      const tsv = result.data.tsv ?? ''
      const rows = tsv.trim().split('\n').slice(1) // skip header row

      const lineMap = new Map<string, { bbox: { x0: number; y0: number; x1: number; y1: number }; words: string[] }>()

      for (const row of rows) {
        const p = row.split('\t')
        if (p.length < 12) continue
        const level = parseInt(p[0])
        const key = `${p[2]}_${p[3]}_${p[4]}`
        const left = parseInt(p[6]), top = parseInt(p[7]), w = parseInt(p[8]), h = parseInt(p[9])

        if (level === 4) {
          lineMap.set(key, { bbox: { x0: left, y0: top, x1: left + w, y1: top + h }, words: [] })
        } else if (level === 5) {
          const word = (p[11] ?? '').trim()
          if (word && lineMap.has(key)) lineMap.get(key)!.words.push(word)
        }
      }

      return Array.from(lineMap.values())
        .map(({ bbox, words }) => ({ text: words.join(' ').trim(), bbox }))
        .filter(l => l.text.length > 1)
    }

    return {
      leftLines: mapLines(leftResult),
      rightLines: mapLines(rightResult)
    }
  } finally {
    await worker.terminate()
  }
})
