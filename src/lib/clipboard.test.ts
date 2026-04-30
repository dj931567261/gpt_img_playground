import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyImageSourceToClipboard } from './clipboard'

class MockClipboardItem {
  static supports = vi.fn(() => true)
  items: Record<string, Blob | Promise<Blob>>

  constructor(items: Record<string, Blob | Promise<Blob>>) {
    this.items = items
  }
}

describe('copyImageSourceToClipboard', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    MockClipboardItem.supports.mockClear()
  })

  it('preserves the original data URL image type and calls clipboard.write before reading the image', async () => {
    const src = 'data:image/webp;base64,aW1hZ2U='
    const fetchMock = vi.fn(async () => new Response(new Blob(['image'], { type: 'image/webp' })))
    const writeMock = vi.fn(async (items: ClipboardItem[]) => {
      const item = items[0] as unknown as MockClipboardItem
      await item.items['image/webp']
    })

    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('ClipboardItem', MockClipboardItem)
    vi.stubGlobal('navigator', { clipboard: { write: writeMock } })

    const copyPromise = copyImageSourceToClipboard(src)

    expect(writeMock).toHaveBeenCalledTimes(1)
    const clipboardItem = writeMock.mock.calls[0][0][0] as unknown as MockClipboardItem
    expect(Object.keys(clipboardItem.items)).toEqual(['image/webp'])
    expect(fetchMock).not.toHaveBeenCalled()

    await copyPromise

    expect(fetchMock).toHaveBeenCalledWith(src)
  })
})
