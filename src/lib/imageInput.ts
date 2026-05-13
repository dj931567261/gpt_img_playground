export const SUPPORTED_INPUT_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
] as const

const SUPPORTED_INPUT_IMAGE_MIME_TYPE_SET = new Set<string>(SUPPORTED_INPUT_IMAGE_MIME_TYPES)

export const SUPPORTED_INPUT_IMAGE_ACCEPT = SUPPORTED_INPUT_IMAGE_MIME_TYPES.join(',')
export const SUPPORTED_INPUT_IMAGE_FORMAT_LABEL = 'JPEG、PNG、GIF、WebP'

export function isSupportedInputImageMimeType(type: unknown): boolean {
  return typeof type === 'string' && SUPPORTED_INPUT_IMAGE_MIME_TYPE_SET.has(type.trim().toLowerCase())
}
