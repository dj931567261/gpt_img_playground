export async function copyTextToClipboard(text: string) {
  let asyncClipboardError: unknown = null

  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return
    } catch (err) {
      asyncClipboardError = err
    }
  }

  if (copyTextWithExecCommand(text)) return

  throw asyncClipboardError ?? new Error('Clipboard API is not available')
}

export async function copyBlobToClipboard(blob: Blob) {
  await writeClipboardImage(blob.type, blob)
}

export async function copyImageSourceToClipboard(src: string) {
  const mimeType = getImageMimeTypeFromSource(src)

  // 关键点：clipboard.write 必须在点击事件的同步调用栈里触发。
  // 图片读取放进 ClipboardItem 的 Promise，避免 await fetch 后丢失用户手势。
  await writeClipboardImage(
    mimeType,
    Promise.resolve().then(() => fetchImageSourceAsBlob(src, mimeType)),
  )
}

export function getClipboardFailureMessage(fallback: string, err: unknown) {
  if (isEmbeddedPage() && isClipboardPermissionError(err)) {
    return '复制失败：内嵌页面未授予剪贴板权限'
  }

  if (isClipboardPermissionError(err)) {
    return `${fallback}：浏览器拒绝写入剪贴板，请确认已允许剪贴板权限，并在 127.0.0.1 / localhost 或 HTTPS 页面中操作`
  }

  if (err instanceof Error && err.message) {
    return `${fallback}：${err.message}`
  }

  return fallback
}

async function writeClipboardImage(type: string, data: Blob | Promise<Blob>) {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    throw new Error('当前浏览器不支持复制图片到剪贴板')
  }

  const mimeType = normalizeImageMimeType(type)
  if (typeof ClipboardItem.supports === 'function' && !ClipboardItem.supports(mimeType)) {
    throw new Error(`当前浏览器不支持复制 ${mimeType} 格式图片`)
  }

  await navigator.clipboard.write([
    new ClipboardItem({ [mimeType]: data }),
  ])
}

async function fetchImageSourceAsBlob(src: string, expectedMimeType: string): Promise<Blob> {
  const response = await fetch(src)
  const blob = await response.blob()
  const actualMimeType = blob.type ? normalizeImageMimeType(blob.type) : expectedMimeType
  if (actualMimeType !== expectedMimeType) {
    throw new Error(`图片格式识别不一致：预期 ${expectedMimeType}，实际 ${actualMimeType}`)
  }
  return blob.type ? blob : new Blob([await blob.arrayBuffer()], { type: expectedMimeType })
}

function getImageMimeTypeFromSource(src: string): string {
  const dataUrlMatch = /^data:([^;,]+)/i.exec(src)
  if (dataUrlMatch?.[1]) return normalizeImageMimeType(dataUrlMatch[1])

  const pathname = (() => {
    try {
      return new URL(src, window.location.href).pathname
    } catch {
      return src.split(/[?#]/)[0]
    }
  })()

  const ext = pathname.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase()
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg'
  if (ext === 'png') return 'image/png'
  if (ext === 'webp') return 'image/webp'

  throw new Error('无法识别图片格式，不能安全写入剪贴板')
}

function normalizeImageMimeType(type: string): string {
  const mimeType = type.trim().toLowerCase()
  if (!mimeType.startsWith('image/')) {
    throw new Error(`不支持复制非图片类型：${mimeType || 'unknown'}`)
  }
  return mimeType
}

function copyTextWithExecCommand(text: string) {
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'fixed'
  textarea.style.left = '-9999px'
  textarea.style.top = '0'

  document.body.appendChild(textarea)
  textarea.select()
  textarea.setSelectionRange(0, textarea.value.length)

  try {
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    document.body.removeChild(textarea)
  }
}

function isEmbeddedPage() {
  try {
    return window.self !== window.top
  } catch {
    return true
  }
}

function isClipboardPermissionError(err: unknown) {
  if (!(err instanceof Error)) return false

  return (
    err.name === 'NotAllowedError' ||
    /permission|permissions policy|not allowed|denied/i.test(err.message)
  )
}
