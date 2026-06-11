// Image loading + OCR preprocessing shared by the comparison views.

export function toFileUrl(p: string): string {
  return 'file:///' + p.replace(/\\/g, '/')
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`Failed to load: ${src}`))
    img.src = src
  })
}

// Upscale + greyscale + 1%/99% contrast stretch. Returns a PNG data URL and
// the scale applied (divide OCR bboxes by it to get original-image coords).
export function preprocessToDataUrl(
  img: HTMLImageElement,
  minShort = 1000,
  maxScale = 3
): { dataUrl: string; scale: number } {
  const short = Math.min(img.naturalWidth, img.naturalHeight)
  const scale = short < minShort ? Math.min(maxScale, minShort / short) : 1

  const w = Math.round(img.naturalWidth * scale)
  const h = Math.round(img.naturalHeight * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, 0, 0, w, h)

  const id = ctx.getImageData(0, 0, w, h)
  const d = id.data
  const n = w * h

  const gray = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    gray[i] = Math.round(d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114)
  }

  const hist = new Uint32Array(256)
  for (let i = 0; i < n; i++) hist[gray[i]]++
  let lo = 0, hi = 255, acc = 0
  const loT = Math.floor(n * 0.01), hiT = Math.floor(n * 0.99)
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= loT) { lo = v; break } }
  acc = 0
  for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= n - hiT) { hi = v; break } }
  const range = hi - lo || 1

  for (let i = 0; i < n; i++) {
    const v = Math.min(255, Math.max(0, Math.round(((gray[i] - lo) * 255) / range)))
    d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v
    d[i * 4 + 3] = 255
  }
  ctx.putImageData(id, 0, 0)
  return { dataUrl: canvas.toDataURL('image/png'), scale }
}
