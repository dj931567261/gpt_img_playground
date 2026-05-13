import type { ApiMode, AppSettings, ImageApiResponse, ResponsesApiResponse, TaskParams } from '../types'
import { dataUrlToBlob, imageDataUrlToPngBlob, maskDataUrlToPngBlob } from './canvasImage'
import { buildApiUrl, isApiProxyAvailable, normalizeBaseUrl, readClientDevProxyConfig } from './devProxy'

const MIME_MAP: Record<string, string> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
}

const MAX_MASK_EDIT_FILE_BYTES = 50 * 1024 * 1024
const MAX_IMAGE_INPUT_PAYLOAD_BYTES = 512 * 1024 * 1024

export { normalizeBaseUrl } from './devProxy'

function isHttpUrl(value: unknown): value is string {
  return typeof value === 'string' && /^https?:\/\//i.test(value)
}

function normalizeBase64Image(value: string, fallbackMime: string): string {
  return value.startsWith('data:') ? value : `data:${fallbackMime};base64,${value}`
}

function formatMiB(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MiB`
}

function getDataUrlEncodedByteSize(dataUrl: string): number {
  return dataUrl.length
}

function getDataUrlDecodedByteSize(dataUrl: string): number {
  const commaIndex = dataUrl.indexOf(',')
  if (commaIndex < 0) return dataUrl.length

  const meta = dataUrl.slice(0, commaIndex)
  const payload = dataUrl.slice(commaIndex + 1)
  if (!/;base64/i.test(meta)) return decodeURIComponent(payload).length

  const normalized = payload.replace(/\s/g, '')
  const padding = normalized.endsWith('==') ? 2 : normalized.endsWith('=') ? 1 : 0
  return Math.max(0, Math.floor((normalized.length * 3) / 4) - padding)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object')
}

function truncateText(value: string, maxLength = 800): string {
  return value.length > maxLength ? `${value.slice(0, maxLength)}…` : value
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  if (typeof error === 'string') return error
  return String(error)
}

function isAbortError(error: unknown): boolean {
  return isRecord(error) && error.name === 'AbortError'
}

function extractApiErrorMessage(payload: unknown): string | null {
  if (!isRecord(payload)) return null

  const { error, message, detail, error_description: errorDescription } = payload
  if (typeof error === 'string' && error.trim()) return error.trim()
  if (isRecord(error) && typeof error.message === 'string' && error.message.trim()) {
    return error.message.trim()
  }
  if (typeof message === 'string' && message.trim()) return message.trim()
  if (typeof detail === 'string' && detail.trim()) return detail.trim()
  if (typeof errorDescription === 'string' && errorDescription.trim()) {
    return errorDescription.trim()
  }

  return null
}

function getHttpStatusHint(status: number): string {
  if (status === 400) return '检查模型 ID、尺寸、质量、输出格式、提示词、参考图或遮罩参数是否符合接口要求。'
  if (status === 401) return '检查 API Key 是否正确、是否过期，或代理层是否正确转发了 Authorization 请求头。'
  if (status === 403) return '检查账号/项目权限、模型访问权限、组织限制或安全策略。'
  if (status === 404) return '检查 API URL 是否正确包含 /v1、接口类型是否匹配，或代理路径是否正确。'
  if (status === 408) return '请求在服务端等待超时，可以稍后重试或调大请求超时时间。'
  if (status === 413) return '上传内容过大，请压缩参考图/遮罩，或减少输入图片数量。'
  if (status === 429) return '触发限流或额度不足，请稍后重试，或检查账号额度与并发数量。'
  if (status >= 500) return '服务端或上游模型服务异常，建议稍后重试；若使用代理，请检查代理日志。'
  return ''
}

function formatFetchFailureMessage(
  error: unknown,
  context: {
    operation: string
    url: string
    timeoutSeconds?: number
    useApiProxy?: boolean
    failureReasons?: string[]
  },
): string {
  const originalMessage = getErrorMessage(error)

  if (isAbortError(error)) {
    const timeoutText = context.timeoutSeconds
      ? `超过 ${context.timeoutSeconds} 秒未返回`
      : '超过设置的超时时间未返回'
    return [
      `请求超时：${context.operation}${timeoutText}。`,
      `请求地址：${context.url}`,
      '建议：稍后重试、调大设置里的请求超时，或检查接口/代理服务是否可用。',
      `原始错误：${originalMessage}`,
    ].join('\n')
  }

  const possibleReasons = context.failureReasons ?? (
    context.useApiProxy === undefined
      ? [
          '图片临时 URL 已过期或不可访问',
          '图片服务器未允许浏览器跨域下载',
          '本机网络、DNS 或 HTTPS 证书异常',
        ]
      : context.useApiProxy
        ? [
            '同源 API 代理未启动、未部署或转发失败',
            '代理目标地址不可达，或代理服务没有正确处理 CORS/鉴权',
            '本机网络、DNS 或 HTTPS 证书异常',
          ]
        : [
            'API URL 不可访问、域名/DNS/网络异常',
            '目标接口未允许浏览器跨域请求（CORS）',
            'HTTPS 页面请求了 HTTP 接口，被浏览器拦截',
            '如当前部署提供 API 代理，可在设置中开启“API 代理”后重试',
          ]
  )

  return [
    `${context.operation}请求没有收到响应。浏览器只返回了网络层错误，无法读取服务端具体响应。`,
    `请求地址：${context.url}`,
    '可能原因：',
    ...possibleReasons.map((reason) => `- ${reason}`),
    `原始错误：${originalMessage}`,
  ].join('\n')
}

async function fetchWithFriendlyErrors(
  url: string,
  init: RequestInit,
  context: {
    operation: string
    timeoutSeconds?: number
    useApiProxy?: boolean
    failureReasons?: string[]
  },
): Promise<Response> {
  try {
    return await fetch(url, init)
  } catch (error) {
    throw new Error(formatFetchFailureMessage(error, { ...context, url }))
  }
}

function assertMaxBytes(label: string, bytes: number, maxBytes: number) {
  if (bytes > maxBytes) {
    throw new Error(`${label}过大：${formatMiB(bytes)}，上限为 ${formatMiB(maxBytes)}`)
  }
}

function assertImageInputPayloadSize(bytes: number) {
  assertMaxBytes('图像输入有效负载总大小', bytes, MAX_IMAGE_INPUT_PAYLOAD_BYTES)
}

function assertMaskEditFileSize(label: string, bytes: number) {
  assertMaxBytes(label, bytes, MAX_MASK_EDIT_FILE_BYTES)
}

async function blobToDataUrl(blob: Blob, fallbackMime: string): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''

  for (let i = 0; i < bytes.length; i += 0x8000) {
    const chunk = bytes.subarray(i, i + 0x8000)
    binary += String.fromCharCode(...chunk)
  }

  return `data:${blob.type || fallbackMime};base64,${btoa(binary)}`
}

async function fetchImageUrlAsDataUrl(
  url: string,
  fallbackMime: string,
  signal: AbortSignal,
  timeoutSeconds?: number,
): Promise<string> {
  const response = await fetchWithFriendlyErrors(
    url,
    {
      cache: 'no-store',
      signal,
    },
    { operation: '图片结果下载', timeoutSeconds },
  )

  if (!response.ok) {
    throw new Error(`图片 URL 下载失败：HTTP ${response.status}`)
  }

  return blobToDataUrl(await response.blob(), fallbackMime)
}

async function getApiErrorMessage(response: Response): Promise<string> {
  const statusText = response.statusText ? ` ${response.statusText}` : ''
  const lines = [`API 返回错误（HTTP ${response.status}${statusText}）`]

  try {
    const bodyText = await response.text()
    const trimmedBody = bodyText.trim()
    if (trimmedBody) {
      let apiMessage: string | null = null
      try {
        apiMessage = extractApiErrorMessage(JSON.parse(trimmedBody))
      } catch {
        /* 响应不是 JSON 时保留原始文本 */
      }

      if (apiMessage) {
        lines.push(`原因：${apiMessage}`)
      } else {
        lines.push(`响应内容：${truncateText(trimmedBody)}`)
      }
    }
  } catch {
    lines.push('响应内容读取失败')
  }

  const hint = getHttpStatusHint(response.status)
  if (hint) lines.push(`建议：${hint}`)

  return lines.join('\n')
}

function createRequestHeaders(settings: AppSettings): Record<string, string> {
  return {
    Authorization: `Bearer ${settings.apiKey}`,
    'Cache-Control': 'no-store, no-cache, max-age=0',
    Pragma: 'no-cache',
  }
}

function createProxyRequestHeaders(
  settings: AppSettings,
  useApiProxy: boolean,
): Record<string, string> {
  if (!useApiProxy) return {}

  const normalizedBaseUrl = normalizeBaseUrl(settings.baseUrl)
  if (!normalizedBaseUrl) return {}

  return {
    'X-API-Base-URL': normalizedBaseUrl,
  }
}

function createResponsesImageTool(
  params: TaskParams,
  isEdit: boolean,
  settings: AppSettings,
  maskDataUrl?: string,
): Record<string, unknown> {
  const tool: Record<string, unknown> = {
    type: 'image_generation',
    action: isEdit ? 'edit' : 'generate',
    size: params.size,
    output_format: params.output_format,
  }

  if (!settings.codexCli) {
    tool.quality = params.quality
  }

  if (params.output_format !== 'png' && params.output_compression != null) {
    tool.output_compression = params.output_compression
  }

  if (maskDataUrl) {
    tool.input_image_mask = {
      image_url: maskDataUrl,
    }
  }

  return tool
}

function createResponsesInput(prompt: string, inputImageDataUrls: string[]): unknown {
  const text = `Use the following text as the complete prompt. Do not rewrite it:\n${prompt}`
  if (!inputImageDataUrls.length) return text

  return [
    {
      role: 'user',
      content: [
        { type: 'input_text', text },
        ...inputImageDataUrls.map((dataUrl) => ({
          type: 'input_image',
          image_url: dataUrl,
        })),
      ],
    },
  ]
}

export interface CallApiOptions {
  settings: AppSettings
  prompt: string
  params: TaskParams
  /** 输入图片的 data URL 列表 */
  inputImageDataUrls: string[]
  maskDataUrl?: string
}

export interface CallApiResult {
  /** base64 data URL 列表 */
  images: string[]
  /** API 返回的实际生效参数 */
  actualParams?: Partial<TaskParams>
  /** 每张图片对应的实际生效参数 */
  actualParamsList?: Array<Partial<TaskParams> | undefined>
  /** 每张图片对应的 API 改写提示词 */
  revisedPrompts?: Array<string | undefined>
  /** 托管 Key 模式下的剩余额度 */
  quotaRemaining?: number
}

export interface ImageJobHandle {
  jobId: string
  jobSecret: string
  status: 'queued' | 'running'
}

export interface ImageJobStatusResult {
  id: string
  status: 'queued' | 'running' | 'done' | 'error'
  createdAt: number
  startedAt: number | null
  finishedAt: number | null
  error: string | null
}

export interface ManagedKeyQuotaResult {
  name: string
  keyPrefix: string
  channelName: string
  model: string
  apiMode: ApiMode
  codexCli?: boolean
  routingMode?: 'single_channel' | 'all_enabled_channels'
  availableChannelCount?: number
  quotaTotal: number
  quotaRemaining: number
  enabled: boolean
  channelEnabled: boolean
  lastUsedAt: string | null
}

export interface ImageExamplePreset {
  id: string
  title: string
  prompt: string
  imageDataUrl: string
  params: TaskParams
  clickCount: number
}

function normalizeExamplePreset(value: unknown): ImageExamplePreset | null {
  if (!isRecord(value)) return null
  const id = typeof value.id === 'string' ? value.id.trim() : ''
  const title = typeof value.title === 'string' ? value.title.trim() : ''
  const prompt = typeof value.prompt === 'string' ? value.prompt.trim() : ''
  const imageDataUrl = typeof value.imageDataUrl === 'string' ? value.imageDataUrl.trim() : ''
  if (!id || !title || !prompt || !imageDataUrl) return null

  const rawParams = isRecord(value.params) ? value.params : {}
  const outputFormat = rawParams.output_format === 'jpeg' || rawParams.output_format === 'webp'
    ? rawParams.output_format
    : 'png'
  const compression = typeof rawParams.output_compression === 'number'
    ? Math.max(0, Math.min(100, Math.floor(rawParams.output_compression)))
    : null

  return {
    id,
    title,
    prompt,
    imageDataUrl,
    params: {
      size: typeof rawParams.size === 'string' && rawParams.size.trim() ? rawParams.size.trim() : 'auto',
      quality: rawParams.quality === 'low' || rawParams.quality === 'medium' || rawParams.quality === 'high'
        ? rawParams.quality
        : 'auto',
      output_format: outputFormat,
      output_compression: outputFormat === 'png' ? null : compression,
      moderation: rawParams.moderation === 'low' ? 'low' : 'auto',
      n: typeof rawParams.n === 'number' ? Math.max(1, Math.min(4, Math.floor(rawParams.n))) : 1,
    },
    clickCount: typeof value.clickCount === 'number' ? Math.max(0, Math.floor(value.clickCount)) : 0,
  }
}

export async function fetchImageExamples(): Promise<ImageExamplePreset[]> {
  const response = await fetch('/api/examples', {
    cache: 'no-store',
    headers: {
      'Cache-Control': 'no-store, no-cache, max-age=0',
      Pragma: 'no-cache',
    },
  })
  if (!response.ok) throw new Error(await getApiErrorMessage(response))

  const payload = await response.json()
  if (!Array.isArray(payload)) return []
  return payload
    .map(normalizeExamplePreset)
    .filter((example): example is ImageExamplePreset => Boolean(example))
}

export async function recordImageExampleClick(id: string): Promise<void> {
  const exampleId = String(id || '').trim()
  if (!exampleId) return
  const response = await fetch(`/api/examples/${encodeURIComponent(exampleId)}/click`, {
    method: 'POST',
    cache: 'no-store',
    headers: {
      'Cache-Control': 'no-store, no-cache, max-age=0',
      Pragma: 'no-cache',
    },
  })
  if (!response.ok) throw new Error(await getApiErrorMessage(response))
}

function parseResponsesImageResults(payload: ResponsesApiResponse, fallbackMime: string): Array<{
  image: string
  actualParams?: Partial<TaskParams>
  revisedPrompt?: string
}> {
  const output = payload.output
  if (!Array.isArray(output) || !output.length) {
    throw new Error('接口未返回图片数据')
  }

  const results: Array<{ image: string; actualParams?: Partial<TaskParams>; revisedPrompt?: string }> = []

  for (const item of output) {
    if (item?.type !== 'image_generation_call') continue

    const result = item.result
    if (typeof result === 'string' && result.trim()) {
      results.push({
        image: normalizeBase64Image(result, fallbackMime),
        actualParams: mergeActualParams(pickActualParams(item)),
        revisedPrompt: typeof item.revised_prompt === 'string' ? item.revised_prompt : undefined,
      })
    }
  }

  if (!results.length) {
    throw new Error('接口未返回可用图片数据')
  }

  return results
}

function pickActualParams(source: unknown): Partial<TaskParams> {
  if (!source || typeof source !== 'object') return {}
  const record = source as Record<string, unknown>
  const actualParams: Partial<TaskParams> = {}

  if (typeof record.size === 'string') actualParams.size = record.size
  if (record.quality === 'auto' || record.quality === 'low' || record.quality === 'medium' || record.quality === 'high') {
    actualParams.quality = record.quality
  }
  if (record.output_format === 'png' || record.output_format === 'jpeg' || record.output_format === 'webp') {
    actualParams.output_format = record.output_format
  }
  if (typeof record.output_compression === 'number') actualParams.output_compression = record.output_compression
  if (record.moderation === 'auto' || record.moderation === 'low') actualParams.moderation = record.moderation
  if (typeof record.n === 'number') actualParams.n = record.n

  return actualParams
}

function mergeActualParams(...sources: Array<Partial<TaskParams>>): Partial<TaskParams> | undefined {
  const merged = Object.assign({}, ...sources.filter((source) => Object.keys(source).length))
  return Object.keys(merged).length ? merged : undefined
}

export async function callImageApi(opts: CallApiOptions): Promise<CallApiResult> {
  if (opts.settings.generationMode === 'managed') {
    return callManagedImageApi(opts)
  }

  return opts.settings.apiMode === 'responses'
    ? callResponsesImageApi(opts)
    : callImagesApi(opts)
}

function createImageJobRequestBody(opts: CallApiOptions): Record<string, unknown> {
  const { settings, prompt, params, inputImageDataUrls, maskDataUrl } = opts
  const baseBody: Record<string, unknown> = {
    generationMode: settings.generationMode,
    prompt,
    params,
    inputImageDataUrls,
    maskDataUrl: maskDataUrl ?? null,
    timeoutSeconds: settings.timeout,
  }

  if (settings.generationMode === 'managed') {
    baseBody.managedKey = settings.managedKey
    return baseBody
  }

  baseBody.apiKey = settings.apiKey
  baseBody.baseUrl = settings.baseUrl
  baseBody.model = settings.model
  baseBody.apiMode = settings.apiMode
  baseBody.codexCli = settings.codexCli
  return baseBody
}

function isValidImageJobStatus(value: unknown): value is ImageJobStatusResult['status'] {
  return value === 'queued' || value === 'running' || value === 'done' || value === 'error'
}

function getLocalJobFailureReasons(path: string): string[] {
  return [
    '当前部署没有启动内置后端，或 Node 后端服务不可用',
    `反向代理没有把 ${path} 转发到当前应用后端`,
    '服务器重启、网络异常，或浏览器/平台中断了当前请求',
  ]
}

function buildJobQuery(
  path: string,
  job: Pick<ImageJobHandle, 'jobId' | 'jobSecret'>,
  cacheBust = false,
): string {
  const params = new URLSearchParams({ secret: job.jobSecret })
  if (cacheBust) {
    params.set('_ts', String(Date.now()))
  }
  return `${path}/${encodeURIComponent(job.jobId)}?${params.toString()}`
}

export async function submitImageJob(opts: CallApiOptions): Promise<ImageJobHandle> {
  const { settings } = opts
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), settings.timeout * 1000)

  try {
    const response = await fetchWithFriendlyErrors('/api/jobs/image', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store, no-cache, max-age=0',
        Pragma: 'no-cache',
      },
      cache: 'no-store',
      body: JSON.stringify(createImageJobRequestBody(opts)),
      signal: controller.signal,
    }, {
      operation: '服务端任务提交',
      timeoutSeconds: settings.timeout,
      failureReasons: getLocalJobFailureReasons('/api/jobs/image'),
    })

    if (!response.ok) {
      throw new Error(await getApiErrorMessage(response))
    }

    const payload = await response.json() as Partial<ImageJobHandle>
    const jobId = typeof payload.jobId === 'string' ? payload.jobId.trim() : ''
    const jobSecret = typeof payload.jobSecret === 'string' ? payload.jobSecret.trim() : ''
    const status = payload.status === 'running' ? 'running' : 'queued'
    if (!jobId || !jobSecret) {
      throw new Error('服务端未返回有效的任务凭证')
    }

    return { jobId, jobSecret, status }
  } finally {
    clearTimeout(timeoutId)
  }
}

export async function fetchImageJobStatus(
  job: Pick<ImageJobHandle, 'jobId' | 'jobSecret'>,
  timeout: number,
): Promise<ImageJobStatusResult> {
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), timeout * 1000)

  try {
    const requestUrl = buildJobQuery('/api/jobs', job, true)
    const response = await fetchWithFriendlyErrors(requestUrl, {
      method: 'GET',
      headers: {
        'Cache-Control': 'no-store, no-cache, max-age=0',
        Pragma: 'no-cache',
      },
      cache: 'no-store',
      signal: controller.signal,
    }, {
      operation: '服务端任务状态查询',
      timeoutSeconds: timeout,
      failureReasons: getLocalJobFailureReasons('/api/jobs/:id'),
    })

    if (!response.ok) {
      throw new Error(await getApiErrorMessage(response))
    }

    const payload = await response.json() as Partial<ImageJobStatusResult>
    if (!isValidImageJobStatus(payload.status) || typeof payload.id !== 'string') {
      throw new Error('服务端返回了无效的任务状态')
    }

    return {
      id: payload.id,
      status: payload.status,
      createdAt: typeof payload.createdAt === 'number' ? payload.createdAt : Date.now(),
      startedAt: typeof payload.startedAt === 'number' ? payload.startedAt : null,
      finishedAt: typeof payload.finishedAt === 'number' ? payload.finishedAt : null,
      error: typeof payload.error === 'string' ? payload.error : null,
    }
  } finally {
    clearTimeout(timeoutId)
  }
}

export async function fetchImageJobResult(
  job: Pick<ImageJobHandle, 'jobId' | 'jobSecret'>,
  timeout: number,
): Promise<CallApiResult> {
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), timeout * 1000)

  try {
    const requestUrl = buildJobQuery('/api/jobs', job, true).replace(/\?/, '/result?')
    const response = await fetchWithFriendlyErrors(requestUrl, {
      method: 'GET',
      headers: {
        'Cache-Control': 'no-store, no-cache, max-age=0',
        Pragma: 'no-cache',
      },
      cache: 'no-store',
      signal: controller.signal,
    }, {
      operation: '服务端任务结果获取',
      timeoutSeconds: timeout,
      failureReasons: getLocalJobFailureReasons('/api/jobs/:id/result'),
    })

    if (!response.ok) {
      throw new Error(await getApiErrorMessage(response))
    }

    const payload = await response.json() as CallApiResult
    if (!Array.isArray(payload.images) || !payload.images.length) {
      throw new Error('服务端任务未返回图片数据')
    }
    return payload
  } finally {
    clearTimeout(timeoutId)
  }
}

export async function fetchManagedKeyQuota(
  settings: Pick<AppSettings, 'managedKey' | 'timeout'>,
): Promise<ManagedKeyQuotaResult> {
  const managedKey = settings.managedKey.trim()
  if (!managedKey) throw new Error('请先填写托管 Key')

  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), settings.timeout * 1000)

  try {
    const response = await fetchWithFriendlyErrors('/api/managed/quota', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store, no-cache, max-age=0',
        Pragma: 'no-cache',
      },
      cache: 'no-store',
      body: JSON.stringify({ managedKey }),
      signal: controller.signal,
    }, {
      operation: '托管 Key 剩余额度查询',
      timeoutSeconds: settings.timeout,
      failureReasons: [
        '当前部署没有启动内置后端，或 Node 后端服务不可用',
        '反向代理没有把 /api/managed/quota 转发到当前应用后端',
        '服务器重启、网络异常，或浏览器/平台中断了当前请求',
      ],
    })

    if (!response.ok) {
      throw new Error(await getApiErrorMessage(response))
    }

    const payload = await response.json() as Partial<ManagedKeyQuotaResult>
    if (typeof payload.quotaRemaining !== 'number' || typeof payload.quotaTotal !== 'number') {
      throw new Error('托管后端未返回额度信息')
    }

    return {
      name: typeof payload.name === 'string' ? payload.name : '',
      keyPrefix: typeof payload.keyPrefix === 'string' ? payload.keyPrefix : '',
      channelName: typeof payload.channelName === 'string' ? payload.channelName : '',
      model: typeof payload.model === 'string' ? payload.model : '',
      apiMode: payload.apiMode === 'responses' ? 'responses' : 'images',
      codexCli: Boolean(payload.codexCli),
      routingMode: payload.routingMode === 'single_channel' ? 'single_channel' : 'all_enabled_channels',
      availableChannelCount: typeof payload.availableChannelCount === 'number' ? payload.availableChannelCount : undefined,
      quotaTotal: payload.quotaTotal,
      quotaRemaining: payload.quotaRemaining,
      enabled: Boolean(payload.enabled),
      channelEnabled: Boolean(payload.channelEnabled),
      lastUsedAt: typeof payload.lastUsedAt === 'string' ? payload.lastUsedAt : null,
    }
  } finally {
    clearTimeout(timeoutId)
  }
}

async function callManagedImageApi(opts: CallApiOptions): Promise<CallApiResult> {
  const { settings, prompt, params, inputImageDataUrls, maskDataUrl } = opts
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), settings.timeout * 1000)

  try {
    const response = await fetchWithFriendlyErrors('/api/managed/generate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store, no-cache, max-age=0',
        Pragma: 'no-cache',
      },
      cache: 'no-store',
      body: JSON.stringify({
        managedKey: settings.managedKey,
        prompt,
        params,
        inputImageDataUrls,
        maskDataUrl: maskDataUrl ?? null,
      }),
      signal: controller.signal,
    }, {
      operation: '托管模式生成',
      timeoutSeconds: settings.timeout,
      failureReasons: [
        '当前部署没有启动内置后端，或 Node 后端服务不可用',
        '反向代理没有把 /api/managed/generate 转发到当前应用后端',
        '服务器重启、网络异常，或浏览器/平台中断了当前请求',
      ],
    })

    if (!response.ok) {
      throw new Error(await getApiErrorMessage(response))
    }

    const payload = await response.json() as CallApiResult
    if (!Array.isArray(payload.images) || !payload.images.length) {
      throw new Error('托管后端未返回图片数据')
    }

    return payload
  } finally {
    clearTimeout(timeoutId)
  }
}

async function callImagesApi(opts: CallApiOptions): Promise<CallApiResult> {
  const n = opts.params.n > 0 ? opts.params.n : 1
  if (opts.settings.codexCli && n > 1) {
    return callImagesApiConcurrent(opts, n)
  }

  return callImagesApiSingle(opts)
}

async function callImagesApiConcurrent(opts: CallApiOptions, n: number): Promise<CallApiResult> {
  const singleOpts = { ...opts, params: { ...opts.params, n: 1, quality: 'auto' as const } }
  const results = await Promise.allSettled(
    Array.from({ length: n }).map(() => callImagesApiSingle(singleOpts)),
  )

  const successfulResults = results
    .filter((r): r is PromiseFulfilledResult<CallApiResult> => r.status === 'fulfilled')
    .map((r) => r.value)

  if (successfulResults.length === 0) {
    const firstError = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')
    if (firstError) throw firstError.reason
    throw new Error('所有并发请求均失败')
  }

  const images = successfulResults.flatMap((r) => r.images)
  const actualParamsList = successfulResults.flatMap((r) =>
    r.actualParamsList?.length ? r.actualParamsList : r.images.map(() => r.actualParams),
  )
  const revisedPrompts = successfulResults.flatMap((r) =>
    r.revisedPrompts?.length ? r.revisedPrompts : r.images.map(() => undefined),
  )
  const actualParams = mergeActualParams(
    successfulResults[0]?.actualParams ?? {},
    { n: images.length },
  )

  return { images, actualParams, actualParamsList, revisedPrompts }
}

async function callImagesApiSingle(opts: CallApiOptions): Promise<CallApiResult> {
  const { settings, prompt: originalPrompt, params, inputImageDataUrls } = opts
  const prompt = settings.codexCli
    ? `Use the following text as the complete prompt. Do not rewrite it:\n${originalPrompt}`
    : originalPrompt
  const isEdit = inputImageDataUrls.length > 0
  const mime = MIME_MAP[params.output_format] || 'image/png'
  const proxyConfig = readClientDevProxyConfig()
  const useApiProxy = settings.apiProxy && isApiProxyAvailable(proxyConfig)
  const requestHeaders = createRequestHeaders(settings)
  const proxyRequestHeaders = createProxyRequestHeaders(settings, useApiProxy)

  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), settings.timeout * 1000)

  try {
    let response: Response

    if (isEdit) {
      const formData = new FormData()
      formData.append('model', settings.model)
      formData.append('prompt', prompt)
      formData.append('size', params.size)
      formData.append('output_format', params.output_format)
      formData.append('moderation', params.moderation)

      if (!settings.codexCli) {
        formData.append('quality', params.quality)
      }

      if (params.output_format !== 'png' && params.output_compression != null) {
        formData.append('output_compression', String(params.output_compression))
      }
      if (params.n > 1) {
        formData.append('n', String(params.n))
      }

      const imageBlobs: Blob[] = []
      for (let i = 0; i < inputImageDataUrls.length; i++) {
        const dataUrl = inputImageDataUrls[i]
        const blob = opts.maskDataUrl && i === 0
          ? await imageDataUrlToPngBlob(dataUrl)
          : await dataUrlToBlob(dataUrl)
        imageBlobs.push(blob)
      }

      const maskBlob = opts.maskDataUrl ? await maskDataUrlToPngBlob(opts.maskDataUrl) : null
      if (opts.maskDataUrl) {
        assertMaskEditFileSize('遮罩主图文件', imageBlobs[0]?.size ?? 0)
        assertMaskEditFileSize('遮罩文件', maskBlob?.size ?? 0)
      }
      assertImageInputPayloadSize(
        imageBlobs.reduce((sum, blob) => sum + blob.size, 0) + (maskBlob?.size ?? 0),
      )

      for (let i = 0; i < imageBlobs.length; i++) {
        const blob = imageBlobs[i]
        const ext = blob.type.split('/')[1] || 'png'
        formData.append('image[]', blob, `input-${i + 1}.${ext}`)
      }

      if (maskBlob) {
        formData.append('mask', maskBlob, 'mask.png')
      }

      const requestUrl = buildApiUrl(settings.baseUrl, 'images/edits', proxyConfig, useApiProxy)
      response = await fetchWithFriendlyErrors(requestUrl, {
        method: 'POST',
        headers: {
          ...requestHeaders,
          ...proxyRequestHeaders,
        },
        cache: 'no-store',
        body: formData,
        signal: controller.signal,
      }, {
        operation: 'Images API 编辑',
        timeoutSeconds: settings.timeout,
        useApiProxy,
      })
    } else {
      const body: Record<string, unknown> = {
        model: settings.model,
        prompt,
        size: params.size,
        output_format: params.output_format,
        moderation: params.moderation,
      }

      if (!settings.codexCli) {
        body.quality = params.quality
      }

      if (params.output_format !== 'png' && params.output_compression != null) {
        body.output_compression = params.output_compression
      }
      if (params.n > 1) {
        body.n = params.n
      }

      const requestUrl = buildApiUrl(settings.baseUrl, 'images/generations', proxyConfig, useApiProxy)
      response = await fetchWithFriendlyErrors(requestUrl, {
        method: 'POST',
        headers: {
          ...requestHeaders,
          ...proxyRequestHeaders,
          'Content-Type': 'application/json',
        },
        cache: 'no-store',
        body: JSON.stringify(body),
        signal: controller.signal,
      }, {
        operation: 'Images API 生成',
        timeoutSeconds: settings.timeout,
        useApiProxy,
      })
    }

    if (!response.ok) {
      throw new Error(await getApiErrorMessage(response))
    }

    const payload = await response.json() as ImageApiResponse
    const data = payload.data
    if (!Array.isArray(data) || !data.length) {
      throw new Error('接口未返回图片数据')
    }

    const images: string[] = []
    const revisedPrompts: Array<string | undefined> = []
    for (const item of data) {
      const b64 = item.b64_json
      if (b64) {
        images.push(normalizeBase64Image(b64, mime))
        revisedPrompts.push(typeof item.revised_prompt === 'string' ? item.revised_prompt : undefined)
        continue
      }

      if (isHttpUrl(item.url)) {
        images.push(await fetchImageUrlAsDataUrl(item.url, mime, controller.signal, settings.timeout))
        revisedPrompts.push(typeof item.revised_prompt === 'string' ? item.revised_prompt : undefined)
      }
    }

    if (!images.length) {
      throw new Error('接口未返回可用图片数据')
    }

    const actualParams = mergeActualParams(
      pickActualParams(payload),
    )
    return {
      images,
      actualParams,
      actualParamsList: images.map(() => actualParams),
      revisedPrompts,
    }
  } finally {
    clearTimeout(timeoutId)
  }
}

async function callResponsesImageApi(opts: CallApiOptions): Promise<CallApiResult> {
  const n = opts.params.n > 0 ? opts.params.n : 1
  if (n === 1) {
    return callResponsesImageApiSingle(opts)
  }

  const promises = Array.from({ length: n }).map(() => callResponsesImageApiSingle(opts))
  const results = await Promise.allSettled(promises)
  
  const successfulResults = results
    .filter((r): r is PromiseFulfilledResult<CallApiResult> => r.status === 'fulfilled')
    .map((r) => r.value)

  if (successfulResults.length === 0) {
    const firstError = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')
    if (firstError) throw firstError.reason
    throw new Error('所有并发请求均失败')
  }

  const images = successfulResults.flatMap((r) => r.images)
  const actualParamsList = successfulResults.flatMap((r) =>
    r.actualParamsList?.length ? r.actualParamsList : r.images.map(() => r.actualParams),
  )
  const revisedPrompts = successfulResults.flatMap((r) =>
    r.revisedPrompts?.length ? r.revisedPrompts : r.images.map(() => undefined),
  )
  const actualParams = mergeActualParams(
    successfulResults[0]?.actualParams ?? {},
    images.length === opts.params.n ? { n: opts.params.n } : { n: images.length },
  )

  return { images, actualParams, actualParamsList, revisedPrompts }
}

async function callResponsesImageApiSingle(opts: CallApiOptions): Promise<CallApiResult> {
  const { settings, prompt, params, inputImageDataUrls } = opts
  const mime = MIME_MAP[params.output_format] || 'image/png'
  const proxyConfig = readClientDevProxyConfig()
  const useApiProxy = settings.apiProxy && isApiProxyAvailable(proxyConfig)
  const requestHeaders = createRequestHeaders(settings)
  const proxyRequestHeaders = createProxyRequestHeaders(settings, useApiProxy)
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), settings.timeout * 1000)

  try {
    if (opts.maskDataUrl) {
      assertMaskEditFileSize('遮罩主图文件', getDataUrlDecodedByteSize(inputImageDataUrls[0] ?? ''))
      assertMaskEditFileSize('遮罩文件', getDataUrlDecodedByteSize(opts.maskDataUrl))
    }
    assertImageInputPayloadSize(
      inputImageDataUrls.reduce((sum, dataUrl) => sum + getDataUrlEncodedByteSize(dataUrl), 0) +
        (opts.maskDataUrl ? getDataUrlEncodedByteSize(opts.maskDataUrl) : 0),
    )

    const body = {
      model: settings.model,
      input: createResponsesInput(prompt, inputImageDataUrls),
      tools: [createResponsesImageTool(params, inputImageDataUrls.length > 0, settings, opts.maskDataUrl)],
      tool_choice: 'required',
    }

    const requestUrl = buildApiUrl(settings.baseUrl, 'responses', proxyConfig, useApiProxy)
    const response = await fetchWithFriendlyErrors(requestUrl, {
      method: 'POST',
      headers: {
        ...requestHeaders,
        ...proxyRequestHeaders,
        'Content-Type': 'application/json',
      },
      cache: 'no-store',
      body: JSON.stringify(body),
      signal: controller.signal,
    }, {
      operation: 'Responses API 生成',
      timeoutSeconds: settings.timeout,
      useApiProxy,
    })

    if (!response.ok) {
      throw new Error(await getApiErrorMessage(response))
    }

    const payload = await response.json() as ResponsesApiResponse
    const imageResults = parseResponsesImageResults(payload, mime)
    const actualParams = mergeActualParams(
      imageResults[0]?.actualParams ?? {},
    )
    return {
      images: imageResults.map((result) => result.image),
      actualParams,
      actualParamsList: imageResults.map((result) =>
        mergeActualParams(result.actualParams ?? {}),
      ),
      revisedPrompts: imageResults.map((result) => result.revisedPrompt),
    }
  } finally {
    clearTimeout(timeoutId)
  }
}
