import React, { useEffect, useRef, useState } from 'react'
import { useStore, addImageFromUrl } from '../store'
import { copyImageSourceToClipboard, getClipboardFailureMessage } from '../lib/clipboard'

const LONG_PRESS_MS = 500
const LONG_PRESS_MOVE_TOLERANCE = 14

type MenuInfo = {
  src: string
  x: number
  y: number
  trigger: 'contextmenu' | 'longpress'
}

type LongPressState = {
  src: string
  x: number
  y: number
  opened: boolean
}

export default function ImageContextMenu() {
  const [menuInfo, setMenuInfo] = useState<MenuInfo | null>(null)
  const [savePreviewSrc, setSavePreviewSrc] = useState('')
  const showToast = useStore((s) => s.showToast)
  const inputImages = useStore((s) => s.inputImages)
  const setDetailTaskId = useStore((s) => s.setDetailTaskId)
  const setLightboxImageId = useStore((s) => s.setLightboxImageId)
  const setMaskEditorImageId = useStore((s) => s.setMaskEditorImageId)
  const menuRef = useRef<HTMLDivElement>(null)
  const longPressTimerRef = useRef<number | null>(null)
  const longPressStateRef = useRef<LongPressState | null>(null)
  const suppressClickUntilRef = useRef(0)

  useEffect(() => {
    if (isEmbeddedPage()) return

    const openMenu = (next: MenuInfo) => {
      if (!next.src) return
      setMenuInfo(next)
    }

    const onContextMenu = (e: MouseEvent) => {
      if (Date.now() < suppressClickUntilRef.current) {
        e.preventDefault()
        return
      }

      const src = getContextMenuImageSrc(e.target)
      if (!src) return

      e.preventDefault()
      openMenu({
        src,
        x: e.clientX,
        y: e.clientY,
        trigger: 'contextmenu',
      })
    }

    const clearLongPress = () => {
      if (longPressTimerRef.current != null) {
        window.clearTimeout(longPressTimerRef.current)
        longPressTimerRef.current = null
      }
      longPressStateRef.current = null
    }

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        clearLongPress()
        return
      }

      const src = getContextMenuImageSrc(e.target)
      if (!src) {
        clearLongPress()
        return
      }

      const touch = e.touches[0]
      longPressStateRef.current = {
        src,
        x: touch.clientX,
        y: touch.clientY,
        opened: false,
      }
      longPressTimerRef.current = window.setTimeout(() => {
        const state = longPressStateRef.current
        if (!state) return

        state.opened = true
        suppressClickUntilRef.current = Date.now() + 900
        openMenu({
          src: state.src,
          x: state.x,
          y: state.y,
          trigger: 'longpress',
        })
      }, LONG_PRESS_MS)
    }

    const onTouchMove = (e: TouchEvent) => {
      const state = longPressStateRef.current
      if (!state || e.touches.length !== 1) {
        clearLongPress()
        return
      }

      const touch = e.touches[0]
      if (
        Math.abs(touch.clientX - state.x) > LONG_PRESS_MOVE_TOLERANCE ||
        Math.abs(touch.clientY - state.y) > LONG_PRESS_MOVE_TOLERANCE
      ) {
        clearLongPress()
      }
    }

    const onTouchEnd = (e: TouchEvent) => {
      const state = longPressStateRef.current
      const didOpen = Boolean(state?.opened)
      clearLongPress()
      if (!didOpen) return

      e.preventDefault()
      e.stopPropagation()
    }

    const onTouchCancel = () => {
      clearLongPress()
    }

    const onClickCapture = (e: MouseEvent) => {
      if (Date.now() >= suppressClickUntilRef.current) return
      if (!getContextMenuImageSrc(e.target)) return
      e.preventDefault()
      e.stopPropagation()
    }

    window.addEventListener('contextmenu', onContextMenu)
    window.addEventListener('touchstart', onTouchStart, { capture: true, passive: true })
    window.addEventListener('touchmove', onTouchMove, { capture: true, passive: true })
    window.addEventListener('touchend', onTouchEnd, { capture: true, passive: false })
    window.addEventListener('touchcancel', onTouchCancel, true)
    document.addEventListener('click', onClickCapture, true)

    return () => {
      window.removeEventListener('contextmenu', onContextMenu)
      window.removeEventListener('touchstart', onTouchStart, true)
      window.removeEventListener('touchmove', onTouchMove, true)
      window.removeEventListener('touchend', onTouchEnd, true)
      window.removeEventListener('touchcancel', onTouchCancel, true)
      document.removeEventListener('click', onClickCapture, true)
      clearLongPress()
    }
  }, [])

  useEffect(() => {
    if (!menuInfo) return
    const close = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return
      }
      if (e.target instanceof Element && e.target.closest('[data-lightbox-root]')) {
        window.dispatchEvent(new Event('image-context-menu-dismiss-lightbox-click'))
      }
      setMenuInfo(null)
    }
    window.addEventListener('mousedown', close, true)
    window.addEventListener('touchstart', close, true)
    window.addEventListener('wheel', close, true)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('mousedown', close, true)
      window.removeEventListener('touchstart', close, true)
      window.removeEventListener('wheel', close, true)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [menuInfo])

  const closeSavePreview = () => setSavePreviewSrc('')

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation()
    if (!menuInfo) return
    setMenuInfo(null)
    try {
      await copyImageSourceToClipboard(menuInfo.src)
      showToast('图片已复制', 'success')
    } catch (err) {
      console.error(err)
      showToast(getClipboardFailureMessage('复制失败', err), 'error')
    }
  }

  const handleSave = async (e: React.MouseEvent) => {
    e.stopPropagation()
    if (!menuInfo) return
    const currentMenuInfo = menuInfo
    setMenuInfo(null)

    const isTouchMenu = currentMenuInfo.trigger === 'longpress' || isLikelyTouchDevice()
    if (isTouchMenu) {
      setSavePreviewSrc(currentMenuInfo.src)
      showToast('已打开保存视图，请在图片上长按保存', 'success')
      return
    }

    try {
      const res = await fetch(currentMenuInfo.src)
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      const ext = blob.type.split('/')[1] || 'png'
      a.download = `image-${Date.now()}.${ext}`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
      showToast('开始下载', 'success')
    } catch (err) {
      console.error(err)
      showToast('下载失败', 'error')
    }
  }

  const handleEdit = async (e: React.MouseEvent) => {
    e.stopPropagation()
    if (!menuInfo) return
    setMenuInfo(null)
    if (inputImages.length >= 16) {
      showToast('参考图数量已达上限（16 张），无法继续添加', 'error')
      return
    }

    try {
      await addImageFromUrl(menuInfo.src)
      setDetailTaskId(null)
      setLightboxImageId(null)
      setMaskEditorImageId(null)
      showToast('已加入参考图', 'success')
    } catch (err) {
      console.error(err)
      showToast(`加入参考图失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    }
  }

  if (!menuInfo && !savePreviewSrc) return null

  const isTouchMenu = menuInfo ? (menuInfo.trigger === 'longpress' || isLikelyTouchDevice()) : isLikelyTouchDevice()
  const saveLabel = isTouchMenu ? '保存图片' : '下载'
  let left = menuInfo?.x ?? 0
  let top = menuInfo?.y ?? 0
  const MENU_WIDTH = 120
  const MENU_HEIGHT = 128

  if (left + MENU_WIDTH > window.innerWidth) {
    left -= MENU_WIDTH
  }
  if (top + MENU_HEIGHT > window.innerHeight) {
    top -= MENU_HEIGHT
  }

  return (
    <>
      {savePreviewSrc && (
        <div
          data-no-drag-select
          className="fixed inset-0 z-[10000] flex flex-col bg-black/90 text-white"
        >
          <div className="flex items-center justify-between px-4 py-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
            <div className="text-sm text-white/80">在图片上长按，即可使用系统菜单保存</div>
            <button
              type="button"
              onClick={closeSavePreview}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white/90 transition hover:bg-white/15"
              aria-label="关闭保存视图"
            >
              <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
          <div className="flex min-h-0 flex-1 items-center justify-center px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
            <img
              src={savePreviewSrc}
              className="allow-image-save max-h-full max-w-full rounded-xl object-contain shadow-2xl"
              alt=""
            />
          </div>
        </div>
      )}
      {menuInfo && (
        <>
          {isTouchMenu && <div className="fixed inset-0 z-[9998] bg-black/15 backdrop-blur-[1px]" />}
          <div
            ref={menuRef}
            className={
              isTouchMenu
                ? 'fixed inset-x-4 z-[9999] overflow-hidden rounded-2xl border border-gray-200/80 bg-white/95 py-1 shadow-2xl ring-1 ring-black/5 backdrop-blur-xl dark:border-gray-700 dark:bg-gray-800/95 dark:ring-white/10'
                : 'fixed z-[9999] w-[120px] overflow-hidden rounded-lg border border-gray-100 bg-white py-1 shadow-xl animate-fade-in dark:border-gray-700 dark:bg-gray-800'
            }
            style={isTouchMenu ? { bottom: 'max(1rem, env(safe-area-inset-bottom))' } : { left, top }}
            onContextMenu={(e) => e.preventDefault()}
          >
            <button
              onClick={handleCopy}
              className={`w-full px-4 text-left text-sm text-gray-700 transition-colors dark:text-gray-200 ${
                isTouchMenu ? 'flex items-center gap-3 py-3.5 hover:bg-gray-50 dark:hover:bg-gray-700/50' : 'flex items-center gap-2 py-2 hover:bg-gray-50 dark:hover:bg-gray-700/50'
              }`}
            >
              <svg className="h-4 w-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2z" />
              </svg>
              复制
            </button>
            <button
              onClick={handleSave}
              className={`w-full px-4 text-left text-sm text-gray-700 transition-colors dark:text-gray-200 ${
                isTouchMenu ? 'flex items-center gap-3 py-3.5 hover:bg-gray-50 dark:hover:bg-gray-700/50' : 'flex items-center gap-2 py-2 hover:bg-gray-50 dark:hover:bg-gray-700/50'
              }`}
            >
              <svg className="h-4 w-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
              {saveLabel}
            </button>
            <button
              onClick={handleEdit}
              className={`w-full px-4 text-left text-sm text-gray-700 transition-colors dark:text-gray-200 ${
                isTouchMenu ? 'flex items-center gap-3 py-3.5 hover:bg-gray-50 dark:hover:bg-gray-700/50' : 'flex items-center gap-2 py-2 hover:bg-gray-50 dark:hover:bg-gray-700/50'
              }`}
            >
              <svg className="h-4 w-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
              </svg>
              编辑
            </button>
          </div>
        </>
      )}
    </>
  )
}

function isEmbeddedPage() {
  try {
    return window.self !== window.top
  } catch {
    return true
  }
}

function getContextMenuImageSrc(target: EventTarget | null) {
  if (!(target instanceof Element)) return ''
  const image = target.closest<HTMLImageElement>('img[data-image-context-target="true"]')
  if (!image) return ''
  return image.currentSrc || image.src || ''
}

function isLikelyTouchDevice() {
  if (typeof window === 'undefined') return false
  if (navigator.maxTouchPoints > 0) return true
  return window.matchMedia?.('(pointer: coarse)').matches ?? false
}
