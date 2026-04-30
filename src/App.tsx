import { useEffect } from 'react'
import { initStore } from './store'
import { useStore } from './store'
import { normalizeBaseUrl } from './lib/api'
import type { ApiMode, GenerationMode } from './types'
import Header from './components/Header'
import SearchBar from './components/SearchBar'
import TaskGrid from './components/TaskGrid'
import InputBar from './components/InputBar'
import DetailModal from './components/DetailModal'
import Lightbox from './components/Lightbox'
import SettingsModal from './components/SettingsModal'
import ConfirmDialog from './components/ConfirmDialog'
import Toast from './components/Toast'
import MaskEditorModal from './components/MaskEditorModal'
import ImageContextMenu from './components/ImageContextMenu'

export default function App() {
  const setSettings = useStore((s) => s.setSettings)

  useEffect(() => {
    const searchParams = new URLSearchParams(window.location.search)
    const nextSettings: {
      baseUrl?: string
      apiKey?: string
      managedKey?: string
      codexCli?: boolean
      apiMode?: ApiMode
      generationMode?: GenerationMode
    } = {}

    const apiUrlParam = searchParams.get('apiUrl')
    if (apiUrlParam !== null) {
      nextSettings.baseUrl = normalizeBaseUrl(apiUrlParam.trim())
    }

    const apiKeyParam = searchParams.get('apiKey')
    if (apiKeyParam !== null) {
      nextSettings.apiKey = apiKeyParam.trim()
    }

    const managedKeyParam = searchParams.get('managedKey')
    if (managedKeyParam !== null) {
      nextSettings.managedKey = managedKeyParam.trim()
    }

    const codexCliParam = searchParams.get('codexCli')
    if (codexCliParam !== null) {
      const normalizedCodexCli = codexCliParam.trim().toLowerCase()
      if (normalizedCodexCli === 'false') nextSettings.codexCli = false
      if (normalizedCodexCli === 'true') nextSettings.codexCli = true
    }

    const apiModeParam = searchParams.get('apiMode')
    if (apiModeParam === 'images' || apiModeParam === 'responses') {
      nextSettings.apiMode = apiModeParam
    }

    const generationModeParam = searchParams.get('generationMode')
    if (generationModeParam === 'managed' || generationModeParam === 'custom') {
      nextSettings.generationMode = generationModeParam
    }

    setSettings(nextSettings)

    if (
      searchParams.has('apiUrl') ||
      searchParams.has('apiKey') ||
      searchParams.has('managedKey') ||
      searchParams.has('codexCli') ||
      searchParams.has('apiMode') ||
      searchParams.has('generationMode')
    ) {
      searchParams.delete('apiUrl')
      searchParams.delete('apiKey')
      searchParams.delete('managedKey')
      searchParams.delete('codexCli')
      searchParams.delete('apiMode')
      searchParams.delete('generationMode')

      const nextSearch = searchParams.toString()
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`
      window.history.replaceState(null, '', nextUrl)
    }

    initStore()
  }, [setSettings])

  useEffect(() => {
    const preventPageImageDrag = (e: DragEvent) => {
      if ((e.target as HTMLElement | null)?.closest('img')) {
        e.preventDefault()
      }
    }

    document.addEventListener('dragstart', preventPageImageDrag)
    return () => document.removeEventListener('dragstart', preventPageImageDrag)
  }, [])

  return (
    <>
      <Header />
      <main data-home-main data-drag-select-surface className="pb-48">
        <div className="safe-area-x max-w-7xl mx-auto">
          <SearchBar />
          <TaskGrid />
        </div>
      </main>
      <InputBar />
      <DetailModal />
      <Lightbox />
      <SettingsModal />
      <ConfirmDialog />
      <Toast />
      <MaskEditorModal />
      <ImageContextMenu />
    </>
  )
}
