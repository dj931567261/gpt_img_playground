import { assertUsableMaskCoverage, classifyMaskAlpha, type MaskCoverage } from './mask'

export interface ImageDimensions {
  width: number
  height: number
}

export interface OptimizedUploadImage {
  dataUrl: string
  bytes: number
  optimized: boolean
  qualityAdjusted: boolean
  resized: boolean
}

const DEFAULT_UPLOAD_MAX_BYTES = 2 * 1024 * 1024
const QUALITY_STEPS = [0.82, 0.78, 0.75]

export async function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('图片加载失败'))
    image.src = dataUrl
  })
}

export async function getImageDimensions(dataUrl: string): Promise<ImageDimensions> {
  const image = await loadImage(dataUrl)
  return { width: image.naturalWidth, height: image.naturalHeight }
}

export async function dataUrlToBlob(dataUrl: string, fallbackType = 'image/png'): Promise<Blob> {
  const response = await fetch(dataUrl)
  const blob = await response.blob()
  return blob.type ? blob : new Blob([await blob.arrayBuffer()], { type: fallbackType })
}

export async function imageDataUrlToPngBlob(dataUrl: string): Promise<Blob> {
  const image = await loadImage(dataUrl)
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('当前浏览器不支持 Canvas')
  ctx.drawImage(image, 0, 0)
  return canvasToBlob(canvas, 'image/png')
}

export async function maskDataUrlToPngBlob(maskDataUrl: string): Promise<Blob> {
  const blob = await dataUrlToBlob(maskDataUrl, 'image/png')
  if (blob.type !== 'image/png') {
    return imageDataUrlToPngBlob(maskDataUrl)
  }
  return blob
}

export async function canvasToBlob(canvas: HTMLCanvasElement, type = 'image/png', quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) reject(new Error('图片导出失败'))
      else resolve(blob)
    }, type, quality)
  })
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error ?? new Error('图片读取失败'))
    reader.readAsDataURL(blob)
  })
}

async function blobToCanvas(blob: Blob): Promise<HTMLCanvasElement> {
  const dataUrl = await blobToDataUrl(blob)
  return dataUrlToCanvas(dataUrl)
}

async function dataUrlToCanvas(dataUrl: string): Promise<HTMLCanvasElement> {
  const image = await loadImage(dataUrl)
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('当前浏览器不支持 Canvas')
  ctx.drawImage(image, 0, 0)
  return canvas
}

function resizeCanvas(source: HTMLCanvasElement, width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('当前浏览器不支持 Canvas')
  ctx.drawImage(source, 0, 0, width, height)
  return canvas
}

function pickScaleFactor(bytes: number, maxBytes: number): number {
  const rawScale = Math.sqrt(maxBytes / bytes) * 0.98
  return Math.max(0.5, Math.min(0.95, rawScale))
}

function nextScaledSize(width: number, height: number, scale: number): ImageDimensions {
  return {
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
  }
}

async function canvasHasAlpha(canvas: HTMLCanvasElement): Promise<boolean> {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('当前浏览器不支持 Canvas')
  const { width, height } = canvas
  const stepX = Math.max(1, Math.floor(width / 64))
  const stepY = Math.max(1, Math.floor(height / 64))

  for (let y = 0; y < height; y += stepY) {
    for (let x = 0; x < width; x += stepX) {
      if (ctx.getImageData(x, y, 1, 1).data[3] < 255) return true
    }
  }

  return false
}

function getPreferredLossyType(sourceType: string, hasAlpha: boolean): 'image/jpeg' | 'image/webp' {
  if (sourceType === 'image/webp') return 'image/webp'
  if (sourceType === 'image/jpeg' || sourceType === 'image/jpg') return 'image/jpeg'
  return hasAlpha ? 'image/webp' : 'image/jpeg'
}

export async function optimizeInputImageForUpload(
  dataUrl: string,
  maxBytes = DEFAULT_UPLOAD_MAX_BYTES,
): Promise<OptimizedUploadImage> {
  const originalBlob = await dataUrlToBlob(dataUrl)
  if (originalBlob.size <= maxBytes) {
    return {
      dataUrl,
      bytes: originalBlob.size,
      optimized: false,
      qualityAdjusted: false,
      resized: false,
    }
  }

  const originalCanvas = await dataUrlToCanvas(dataUrl)
  const lossyType = getPreferredLossyType(originalBlob.type, await canvasHasAlpha(originalCanvas))
  let bestBlob = originalBlob
  let bestDataUrl = dataUrl
  let bestCanvas = originalCanvas
  let qualityAdjusted = false
  let resized = false

  for (const quality of QUALITY_STEPS) {
    const candidateBlob = await canvasToBlob(originalCanvas, lossyType, quality)
    if (candidateBlob.size >= bestBlob.size) continue
    bestBlob = candidateBlob
    bestDataUrl = await blobToDataUrl(candidateBlob)
    bestCanvas = await blobToCanvas(candidateBlob)
    qualityAdjusted = true
    if (bestBlob.size <= maxBytes) {
      return {
        dataUrl: bestDataUrl,
        bytes: bestBlob.size,
        optimized: true,
        qualityAdjusted,
        resized: false,
      }
    }
  }

  while (bestBlob.size > maxBytes) {
    const scale = pickScaleFactor(bestBlob.size, maxBytes)
    const nextSize = nextScaledSize(bestCanvas.width, bestCanvas.height, scale)
    if (nextSize.width === bestCanvas.width && nextSize.height === bestCanvas.height) break
    bestCanvas = resizeCanvas(bestCanvas, nextSize.width, nextSize.height)
    bestBlob = await canvasToBlob(bestCanvas, lossyType, qualityAdjusted ? QUALITY_STEPS[QUALITY_STEPS.length - 1] : 0.82)
    bestDataUrl = await blobToDataUrl(bestBlob)
    resized = true
  }

  return {
    dataUrl: bestDataUrl,
    bytes: bestBlob.size,
    optimized: true,
    qualityAdjusted,
    resized,
  }
}

export async function optimizeMaskedInputImageForUpload(
  imageDataUrl: string,
  maskDataUrl: string,
  maxBytes = DEFAULT_UPLOAD_MAX_BYTES,
): Promise<{
  image: OptimizedUploadImage
  mask: OptimizedUploadImage
}> {
  const [imageCanvasOriginal, maskCanvasOriginal] = await Promise.all([
    dataUrlToCanvas(imageDataUrl),
    dataUrlToCanvas(maskDataUrl),
  ])

  if (
    imageCanvasOriginal.width !== maskCanvasOriginal.width ||
    imageCanvasOriginal.height !== maskCanvasOriginal.height
  ) {
    throw new Error('遮罩尺寸与遮罩主图不一致，请重新绘制遮罩')
  }

  let imageCanvas = imageCanvasOriginal
  let maskCanvas = maskCanvasOriginal
  let imageBlob = await canvasToBlob(imageCanvas, 'image/png')
  let maskBlob = await canvasToBlob(maskCanvas, 'image/png')

  if (imageBlob.size <= maxBytes && maskBlob.size <= maxBytes) {
    return {
      image: {
        dataUrl: imageDataUrl,
        bytes: imageBlob.size,
        optimized: false,
        qualityAdjusted: false,
        resized: false,
      },
      mask: {
        dataUrl: maskDataUrl,
        bytes: maskBlob.size,
        optimized: false,
        qualityAdjusted: false,
        resized: false,
      },
    }
  }

  let qualityAdjusted = false
  const lossyType = getPreferredLossyType('image/png', await canvasHasAlpha(imageCanvasOriginal))

  for (const quality of QUALITY_STEPS) {
    const qualityBlob = await canvasToBlob(imageCanvasOriginal, lossyType, quality)
    const qualityCanvas = await blobToCanvas(qualityBlob)
    const candidatePngBlob = await canvasToBlob(qualityCanvas, 'image/png')
    if (candidatePngBlob.size >= imageBlob.size) continue
    imageCanvas = qualityCanvas
    imageBlob = candidatePngBlob
    qualityAdjusted = true
    if (imageBlob.size <= maxBytes && maskBlob.size <= maxBytes) break
  }

  let resized = false
  while (imageBlob.size > maxBytes || maskBlob.size > maxBytes) {
    const scale = pickScaleFactor(Math.max(imageBlob.size, maskBlob.size), maxBytes)
    const nextSize = nextScaledSize(imageCanvas.width, imageCanvas.height, scale)
    if (nextSize.width === imageCanvas.width && nextSize.height === imageCanvas.height) break
    imageCanvas = resizeCanvas(imageCanvas, nextSize.width, nextSize.height)
    maskCanvas = resizeCanvas(maskCanvas, nextSize.width, nextSize.height)
    imageBlob = await canvasToBlob(imageCanvas, 'image/png')
    maskBlob = await canvasToBlob(maskCanvas, 'image/png')
    resized = true
  }

  return {
    image: {
      dataUrl: await blobToDataUrl(imageBlob),
      bytes: imageBlob.size,
      optimized: qualityAdjusted || resized,
      qualityAdjusted,
      resized,
    },
    mask: {
      dataUrl: await blobToDataUrl(maskBlob),
      bytes: maskBlob.size,
      optimized: resized,
      qualityAdjusted: false,
      resized,
    },
  }
}

export async function validateMaskMatchesImage(maskDataUrl: string, imageDataUrl: string): Promise<MaskCoverage> {
  const [maskImage, sourceImage] = await Promise.all([loadImage(maskDataUrl), loadImage(imageDataUrl)])
  if (maskImage.naturalWidth !== sourceImage.naturalWidth || maskImage.naturalHeight !== sourceImage.naturalHeight) {
    throw new Error('遮罩尺寸与遮罩主图不一致，请重新绘制遮罩')
  }

  const canvas = document.createElement('canvas')
  canvas.width = maskImage.naturalWidth
  canvas.height = maskImage.naturalHeight
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('当前浏览器不支持 Canvas')
  ctx.drawImage(maskImage, 0, 0)
  const coverage = classifyMaskAlpha(ctx.getImageData(0, 0, canvas.width, canvas.height))
  assertUsableMaskCoverage(coverage)
  return coverage
}

export async function createMaskPreviewDataUrl(imageDataUrl: string, maskDataUrl: string): Promise<string> {
  const [image, mask] = await Promise.all([loadImage(imageDataUrl), loadImage(maskDataUrl)])
  if (image.naturalWidth !== mask.naturalWidth || image.naturalHeight !== mask.naturalHeight) {
    throw new Error('遮罩尺寸与遮罩主图不一致，请重新绘制遮罩')
  }

  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('当前浏览器不支持 Canvas')

  ctx.drawImage(image, 0, 0)

  const maskCanvas = document.createElement('canvas')
  maskCanvas.width = mask.naturalWidth
  maskCanvas.height = mask.naturalHeight
  const maskCtx = maskCanvas.getContext('2d', { willReadFrequently: true })
  if (!maskCtx) throw new Error('当前浏览器不支持 Canvas')
  maskCtx.drawImage(mask, 0, 0)
  const maskPixels = maskCtx.getImageData(0, 0, maskCanvas.width, maskCanvas.height)

  const overlay = ctx.createImageData(canvas.width, canvas.height)
  for (let i = 0; i < maskPixels.data.length; i += 4) {
    const editStrength = 255 - maskPixels.data[i + 3]
    overlay.data[i] = 59
    overlay.data[i + 1] = 130
    overlay.data[i + 2] = 246
    overlay.data[i + 3] = Math.round(editStrength * 0.58)
  }

  const overlayCanvas = document.createElement('canvas')
  overlayCanvas.width = canvas.width
  overlayCanvas.height = canvas.height
  const overlayCtx = overlayCanvas.getContext('2d')
  if (!overlayCtx) throw new Error('当前浏览器不支持 Canvas')
  overlayCtx.putImageData(overlay, 0, 0)
  ctx.drawImage(overlayCanvas, 0, 0)
  return canvas.toDataURL('image/png')
}
