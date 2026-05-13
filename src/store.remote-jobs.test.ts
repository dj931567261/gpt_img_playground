import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_PARAMS, DEFAULT_SETTINGS } from './types'
import type { TaskRecord } from './types'

const dbState = vi.hoisted(() => ({
  tasks: new Map<string, any>(),
  images: new Map<string, any>(),
}))

const apiMocks = vi.hoisted(() => ({
  submitImageJob: vi.fn(),
  fetchImageJobStatus: vi.fn(),
  fetchImageJobResult: vi.fn(),
}))

vi.mock('./lib/db', () => ({
  getAllTasks: vi.fn(async () => Array.from(dbState.tasks.values()).map((task) => ({ ...task }))),
  putTask: vi.fn(async (task: TaskRecord) => {
    dbState.tasks.set(task.id, { ...task })
    return task.id
  }),
  deleteTask: vi.fn(async (id: string) => {
    dbState.tasks.delete(id)
    return undefined
  }),
  clearTasks: vi.fn(async () => {
    dbState.tasks.clear()
    return undefined
  }),
  getImage: vi.fn(async (id: string) => dbState.images.get(id)),
  getAllImages: vi.fn(async () => Array.from(dbState.images.values()).map((image) => ({ ...image }))),
  putImage: vi.fn(async (image: any) => {
    dbState.images.set(image.id, { ...image })
    return image.id
  }),
  deleteImage: vi.fn(async (id: string) => {
    dbState.images.delete(id)
    return undefined
  }),
  clearImages: vi.fn(async () => {
    dbState.images.clear()
    return undefined
  }),
  storeImage: vi.fn(async (dataUrl: string, source = 'upload') => {
    const id = `img-${dbState.images.size + 1}`
    dbState.images.set(id, { id, dataUrl, source, createdAt: Date.now() })
    return id
  }),
  hashDataUrl: vi.fn(async (dataUrl: string) => `hash-${dataUrl.length}`),
}))

vi.mock('./lib/api', () => apiMocks)

vi.mock('./lib/canvasImage', () => ({
  optimizeInputImageForUpload: vi.fn(async (dataUrl: string) => ({
    dataUrl,
    bytes: dataUrl.length,
    optimized: false,
    qualityAdjusted: false,
    resized: false,
  })),
  optimizeMaskedInputImageForUpload: vi.fn(async (imageDataUrl: string, maskDataUrl: string) => ({
    image: {
      dataUrl: imageDataUrl,
      bytes: imageDataUrl.length,
      optimized: false,
      qualityAdjusted: false,
      resized: false,
    },
    mask: {
      dataUrl: maskDataUrl,
      bytes: maskDataUrl.length,
      optimized: false,
      qualityAdjusted: false,
      resized: false,
    },
  })),
  validateMaskMatchesImage: vi.fn(async () => 'partial'),
}))

import { storeImage } from './lib/db'
import { initStore, useStore } from './store'

function runningRemoteTask(overrides: Partial<TaskRecord> = {}): TaskRecord {
  const createdAt = Date.now()
  return {
    id: 'task-remote',
    prompt: 'prompt',
    params: { ...DEFAULT_PARAMS },
    timeoutSeconds: DEFAULT_SETTINGS.timeout,
    inputImageIds: [],
    maskTargetImageId: null,
    maskImageId: null,
    outputImages: [],
    status: 'running',
    error: null,
    createdAt,
    finishedAt: null,
    elapsed: null,
    remoteJobId: 'job-remote',
    remoteJobSecret: 'secret-remote',
    ...overrides,
  }
}

async function waitForTask(taskId: string, predicate: (task: TaskRecord | undefined) => boolean): Promise<TaskRecord> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const task = useStore.getState().tasks.find((item) => item.id === taskId)
    if (predicate(task)) return task as TaskRecord
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  throw new Error(`任务 ${taskId} 未在预期时间内达到目标状态`)
}

describe('remote image job tracking', () => {
  beforeEach(() => {
    dbState.tasks.clear()
    dbState.images.clear()
    apiMocks.submitImageJob.mockReset()
    apiMocks.fetchImageJobStatus.mockReset()
    apiMocks.fetchImageJobResult.mockReset()
    vi.mocked(storeImage).mockReset()
    vi.mocked(storeImage).mockImplementation(async (dataUrl: string, source = 'upload') => {
      const id = `img-${dbState.images.size + 1}`
      dbState.images.set(id, { id, dataUrl, source, createdAt: Date.now() })
      return id
    })

    useStore.setState({
      settings: { ...DEFAULT_SETTINGS, generationMode: 'managed', managedKey: 'mgk_test' },
      prompt: 'prompt',
      inputImages: [],
      maskDraft: null,
      maskEditorImageId: null,
      params: { ...DEFAULT_PARAMS },
      tasks: [],
      detailTaskId: null,
      lightboxImageId: null,
      lightboxImageList: [],
      showSettings: false,
      toast: null,
      confirmDialog: null,
      showToast: vi.fn(),
      setConfirmDialog: vi.fn(),
      searchQuery: '',
      filterStatus: 'all',
      filterFavorite: false,
      selectedTaskIds: [],
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('stops polling immediately when the backend job has already failed', async () => {
    const task = runningRemoteTask()
    dbState.tasks.set(task.id, { ...task })
    apiMocks.fetchImageJobStatus.mockResolvedValue({
      id: task.remoteJobId,
      status: 'error',
      createdAt: task.createdAt,
      startedAt: task.createdAt,
      finishedAt: task.createdAt + 123,
      error: '上游 HTTPS/TLS 握手失败',
    })

    await initStore()
    const failedTask = await waitForTask(task.id, (currentTask) => currentTask?.status === 'error')

    expect(failedTask.error).toBe('上游 HTTPS/TLS 握手失败')
    expect(failedTask.remoteJobId).toBeUndefined()
    expect(failedTask.remoteJobSecret).toBeUndefined()
    expect(useStore.getState().detailTaskId).toBe(task.id)
    expect(apiMocks.fetchImageJobStatus).toHaveBeenCalledTimes(1)
    expect(apiMocks.fetchImageJobResult).not.toHaveBeenCalled()
  })

  it('recovers a completed backend job after the local timeout has elapsed', async () => {
    const task = runningRemoteTask({
      createdAt: Date.now() - ((DEFAULT_SETTINGS.timeout + 5) * 1000),
    })
    dbState.tasks.set(task.id, { ...task })
    apiMocks.fetchImageJobStatus.mockResolvedValue({
      id: task.remoteJobId,
      status: 'done',
      createdAt: task.createdAt,
      startedAt: task.createdAt,
      finishedAt: Date.now(),
      error: null,
    })
    apiMocks.fetchImageJobResult.mockResolvedValue({
      images: ['data:image/png;base64,result'],
      actualParams: { n: 1 },
      actualParamsList: [],
      revisedPrompts: [],
    })

    await initStore()
    const completedTask = await waitForTask(task.id, (currentTask) => currentTask?.status === 'done')

    expect(completedTask.outputImages).toHaveLength(1)
    expect(completedTask.remoteJobId).toBeUndefined()
    expect(completedTask.remoteJobSecret).toBeUndefined()
    expect(apiMocks.fetchImageJobStatus).toHaveBeenCalledTimes(1)
    expect(apiMocks.fetchImageJobResult).toHaveBeenCalledTimes(1)
  })

  it('keeps a completed backend job from being discarded when the timeout expires during status polling', async () => {
    const now = Date.now()
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(now)
    const task = runningRemoteTask({
      createdAt: now - ((DEFAULT_SETTINGS.timeout * 1000) - 500),
    })
    dbState.tasks.set(task.id, { ...task })
    apiMocks.fetchImageJobStatus.mockImplementation(async () => {
      nowSpy.mockReturnValue(now + 1000)
      return {
        id: task.remoteJobId,
        status: 'done',
        createdAt: task.createdAt,
        startedAt: task.createdAt,
        finishedAt: now + 1000,
        error: null,
      }
    })
    apiMocks.fetchImageJobResult.mockResolvedValue({
      images: ['data:image/png;base64,result'],
      actualParams: { n: 1 },
      actualParamsList: [],
      revisedPrompts: [],
    })

    await initStore()
    const completedTask = await waitForTask(task.id, (currentTask) => currentTask?.status === 'done')

    expect(completedTask.outputImages).toHaveLength(1)
    expect(apiMocks.fetchImageJobResult).toHaveBeenCalledWith(
      { jobId: task.remoteJobId, jobSecret: task.remoteJobSecret },
      60,
    )
  })

  it('fails clearly when the backend job is done but the browser cannot save the result', async () => {
    const task = runningRemoteTask()
    dbState.tasks.set(task.id, { ...task })
    apiMocks.fetchImageJobStatus.mockResolvedValue({
      id: task.remoteJobId,
      status: 'done',
      createdAt: task.createdAt,
      startedAt: task.createdAt,
      finishedAt: Date.now(),
      error: null,
    })
    apiMocks.fetchImageJobResult.mockResolvedValue({
      images: ['data:image/png;base64,result'],
      actualParams: { n: 1 },
      actualParamsList: [],
      revisedPrompts: [],
    })
    vi.mocked(storeImage).mockRejectedValueOnce(new Error('QuotaExceededError'))

    await initStore()
    const failedTask = await waitForTask(task.id, (currentTask) => currentTask?.status === 'error')

    expect(failedTask.error).toContain('服务端已完成，但浏览器保存结果失败')
    expect(failedTask.error).toContain('QuotaExceededError')
    expect(apiMocks.fetchImageJobStatus).toHaveBeenCalledTimes(1)
    expect(apiMocks.fetchImageJobResult).toHaveBeenCalledTimes(1)
  })
})
