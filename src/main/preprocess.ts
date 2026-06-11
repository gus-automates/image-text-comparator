import { nativeImage } from 'electron'

// Main-process equivalent of renderer/lib/preprocess.ts: upscale + grayscale +
// 1%/99% contrast stretch, operating directly on the nativeImage BGRA bitmap.
// Used by the ITC_SMOKE headless path so the smoke test exercises the exact
// same pixels the real renderer sends. Returns a PNG data URL + the scale used.
export function preprocessNativeImage(
  src: Electron.NativeImage,
  minShort = 1000,
  maxScale = 3
): { dataUrl: string; scale: number } {
  const size = src.getSize()
  const short = Math.min(size.width, size.height)
  const scale = short < minShort ? Math.min(maxScale, minShort / short) : 1

  const img = scale === 1 ? src : src.resize({ width: Math.round(size.width * scale), quality: 'best' })
  const { width: w, height: h } = img.getSize()
  const bmp = Buffer.from(img.toBitmap()) // BGRA, mutable copy
  const n = w * h

  const gray = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    const b = bmp[i * 4], g = bmp[i * 4 + 1], r = bmp[i * 4 + 2]
    gray[i] = Math.round(r * 0.299 + g * 0.587 + b * 0.114)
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
    bmp[i * 4] = bmp[i * 4 + 1] = bmp[i * 4 + 2] = v
    bmp[i * 4 + 3] = 255
  }

  return {
    dataUrl: nativeImage.createFromBitmap(bmp, { width: w, height: h }).toDataURL(),
    scale
  }
}
