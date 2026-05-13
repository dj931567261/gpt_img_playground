import { describe, expect, it } from 'vitest'
import {
  SUPPORTED_INPUT_IMAGE_ACCEPT,
  isSupportedInputImageMimeType,
} from './imageInput'

describe('input image type support', () => {
  it('allows only the supported upload image mime types', () => {
    expect(SUPPORTED_INPUT_IMAGE_ACCEPT).toBe('image/jpeg,image/png,image/gif,image/webp')

    expect(isSupportedInputImageMimeType('image/jpeg')).toBe(true)
    expect(isSupportedInputImageMimeType('image/png')).toBe(true)
    expect(isSupportedInputImageMimeType('image/gif')).toBe(true)
    expect(isSupportedInputImageMimeType('image/webp')).toBe(true)

    expect(isSupportedInputImageMimeType('image/svg+xml')).toBe(false)
    expect(isSupportedInputImageMimeType('image/avif')).toBe(false)
    expect(isSupportedInputImageMimeType('text/plain')).toBe(false)
    expect(isSupportedInputImageMimeType('')).toBe(false)
  })
})
