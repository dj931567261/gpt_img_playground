import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useCloseOnEscape } from '../hooks/useCloseOnEscape'
import { fetchImageExamples, recordImageExampleClick, type ImageExamplePreset } from '../lib/api'
import { useStore } from '../store'

interface ExamplesModalProps {
  onClose: () => void
}

const CARD_HEIGHTS = [500, 540, 470, 520, 460, 490, 535, 510]

export default function ExamplesModal({ onClose }: ExamplesModalProps) {
  const [examples, setExamples] = useState<ImageExamplePreset[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  useCloseOnEscape(true, onClose)

  const loadExamples = async () => {
    setLoading(true)
    setError('')
    try {
      setExamples(await fetchImageExamples())
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadExamples()
  }, [])

  const trackExampleClick = (example: ImageExamplePreset) => {
    void recordImageExampleClick(example.id).catch(() => {
      // 点击统计失败不影响用户继续复用或生成。
    })
  }

  const applyExample = (example: ImageExamplePreset) => {
    const { setPrompt, setParams, clearInputImages, showToast } = useStore.getState()
    trackExampleClick(example)
    clearInputImages()
    setPrompt(example.prompt)
    setParams(example.params)
    showToast(`已复用「${example.title}」配置`, 'success')
    onClose()
  }

  const generateLikeExample = (example: ImageExamplePreset) => {
    applyExample(example)
  }

  const renderBody = () => {
    if (loading) {
      return (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
          {Array.from({ length: 8 }).map((_, index) => (
            <div
              key={index}
              className="h-[420px] overflow-hidden rounded-2xl border border-gray-200/70 bg-white/70 shadow-sm dark:border-white/[0.08] dark:bg-white/[0.04]"
            >
              <div className="h-[70%] animate-pulse bg-gray-100 dark:bg-white/[0.06]" />
              <div className="space-y-2 p-3">
                <div className="h-3 w-2/3 animate-pulse rounded bg-gray-100 dark:bg-white/[0.06]" />
                <div className="h-3 w-full animate-pulse rounded bg-gray-100 dark:bg-white/[0.06]" />
                <div className="h-3 w-4/5 animate-pulse rounded bg-gray-100 dark:bg-white/[0.06]" />
              </div>
            </div>
          ))}
        </div>
      )
    }

    if (error) {
      return (
        <div className="flex min-h-[320px] flex-col items-center justify-center gap-4 rounded-2xl border border-red-200/70 bg-red-50/70 p-6 text-center dark:border-red-400/20 dark:bg-red-500/10">
          <p className="max-w-xl whitespace-pre-wrap text-sm leading-6 text-red-600 dark:text-red-300">{error}</p>
          <button
            type="button"
            onClick={() => void loadExamples()}
            className="rounded-xl bg-red-500 px-4 py-2 text-sm font-medium text-white transition hover:bg-red-600"
          >
            重新加载
          </button>
        </div>
      )
    }

    if (!examples.length) {
      return (
        <div className="flex min-h-[320px] items-center justify-center rounded-2xl border border-gray-200/70 bg-white/60 p-6 text-sm text-gray-500 dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-gray-400">
          暂无可用示例
        </div>
      )
    }

    return (
      <div className="columns-1 [column-gap:1rem] sm:columns-2 lg:columns-3 xl:columns-4 2xl:columns-5">
        {examples.map((example, index) => (
          <article
            key={example.id}
            className="mb-4 grid w-full break-inside-avoid overflow-hidden rounded-2xl border border-gray-200/70 bg-white/80 shadow-sm dark:border-white/[0.08] dark:bg-white/[0.04]"
            style={{
              height: CARD_HEIGHTS[index % CARD_HEIGHTS.length],
              gridTemplateRows: '7fr 2fr 72px',
            }}
          >
            <div className="min-h-0 overflow-hidden bg-gray-100 dark:bg-white/[0.04]">
              <img
                src={example.imageDataUrl}
                alt={`${example.title} 示例图`}
                loading="lazy"
                className="h-full w-full object-cover"
              />
            </div>
            <div className="min-h-0 border-t border-gray-200/70 px-3 py-2 dark:border-white/[0.08]">
              <h4 className="mb-1 truncate text-sm font-semibold text-gray-800 dark:text-gray-100" title={example.title}>
                {example.title}
              </h4>
              <p
                data-selectable-text
                className="line-clamp-2 text-xs leading-5 text-gray-500 dark:text-gray-400"
                title={example.prompt}
              >
                {example.prompt}
              </p>
            </div>
            <div className="grid min-h-0 grid-cols-[44px_1fr] items-center gap-2 border-t border-gray-200/70 px-2 pt-2 pb-3 dark:border-white/[0.08]">
              <button
                type="button"
                onClick={() => applyExample(example)}
                className="flex h-11 items-center justify-center rounded-xl bg-gray-100 text-gray-600 transition hover:bg-gray-200 hover:text-gray-900 dark:bg-white/[0.06] dark:text-gray-300 dark:hover:bg-white/[0.1] dark:hover:text-white"
                title="复用配置"
                aria-label={`复用 ${example.title} 配置`}
              >
                <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                  <path d="M8 7a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2" />
                  <path d="M4 11a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8Z" />
                </svg>
              </button>
              <button
                type="button"
                onClick={() => generateLikeExample(example)}
                className="flex h-11 items-center justify-center gap-2 rounded-xl bg-blue-500 px-3 text-sm font-medium text-white shadow-sm transition hover:bg-blue-600 hover:shadow"
                title="复用配置到输入框"
              >
                <svg className="h-4 w-4 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                  <path d="M13 7l5 5-5 5" />
                  <path d="M18 12H6" />
                </svg>
                <span className="truncate">复用到输入</span>
              </button>
            </div>
          </article>
        ))}
      </div>
    )
  }

  return createPortal(
    <div
      data-no-drag-select
      className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div className="absolute inset-0 bg-black/30 backdrop-blur-sm animate-overlay-in" />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="examples-modal-title"
        className="relative z-10 flex max-h-[88vh] w-full max-w-[min(96vw,92rem)] flex-col rounded-3xl border border-white/50 bg-white/95 p-4 shadow-2xl ring-1 ring-black/5 animate-modal-in dark:border-white/[0.08] dark:bg-gray-900/95 dark:ring-white/10 sm:p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between gap-4">
          <h3 id="examples-modal-title" className="flex items-center gap-2 text-base font-semibold text-gray-800 dark:text-gray-100">
            <svg className="h-5 w-5 text-blue-500" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
              <path d="M4 5a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5Z" />
              <path d="m9 14 2 2 4-5" />
            </svg>
            示例
          </h3>
          <button
            onClick={onClose}
            className="rounded-full p-1 text-gray-400 transition hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-white/[0.06] dark:hover:text-gray-200"
            aria-label="关闭"
          >
            <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto pr-1 custom-scrollbar">
          {renderBody()}
        </div>
      </div>
    </div>,
    document.body,
  )
}
