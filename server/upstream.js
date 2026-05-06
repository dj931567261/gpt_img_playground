import { ApiError } from './errors.js'
import { sanitizeErrorMessage, toPositiveInt, truncateText } from './utils.js'

const MIME_MAP = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
}

function normalizeBase64Image(value, fallbackMime) {
  return value.startsWith('data:') ? value : `data:${fallbackMime};base64,${value}`
}

function normalizeBaseUrl(baseUrl) {
  return String(baseUrl || '').trim().replace(/\/+$/, '')
}

function buildApiUrl(baseUrl, path) {
  return `${normalizeBaseUrl(baseUrl)}/${path.replace(/^\/+/, '')}`
}

function isHttpUrl(value) {
  return typeof value === 'string' && /^https?:\/\//i.test(value)
}

function dataUrlToBlob(dataUrl) {
  const match = String(dataUrl || '').match(/^data:([^;,]+)?(;base64)?,([\s\S]*)$/)
  if (!match) throw new ApiError('invalid_request', '图片输入必须是 data URL', 400)

  const mime = match[1] || 'application/octet-stream'
  const isBase64 = Boolean(match[2])
  const payload = match[3] || ''
  const buffer = isBase64
    ? Buffer.from(payload.replace(/\s/g, ''), 'base64')
    : Buffer.from(decodeURIComponent(payload), 'utf8')
  return new Blob([buffer], { type: mime })
}

async function blobToDataUrl(blob, fallbackMime) {
  const buffer = Buffer.from(await blob.arrayBuffer())
  return `data:${blob.type || fallbackMime};base64,${buffer.toString('base64')}`
}

function collectNetworkErrorDetails(error) {
  const details = []
  const seen = new Set()
  let current = error

  for (let depth = 0; current && depth < 5; depth += 1) {
    if (typeof current === 'string') {
      const text = current.trim()
      if (text && !seen.has(text)) {
        seen.add(text)
        details.push(text)
      }
      break
    }

    if (!current || typeof current !== 'object') break

    const message = typeof current.message === 'string' ? current.message.trim() : ''
    const code = typeof current.code === 'string' ? current.code.trim() : ''

    if (message && !seen.has(message)) {
      seen.add(message)
      details.push(message)
    }
    if (code && !seen.has(code)) {
      seen.add(code)
      details.push(code)
    }

    current = current.cause
  }

  return details
}

function formatNetworkFailureMessage(url, error) {
  const details = collectNetworkErrorDetails(error)
  const detailSummary = details.join(' | ')
  const normalizedDetails = detailSummary.toLowerCase()
  const isHttpsRequest = String(url || '').trim().toLowerCase().startsWith('https://')
  const primaryDetail = details.find((detail) => detail.toLowerCase() !== 'fetch failed')
  const detailSuffix = primaryDetail ? `底层错误：${truncateText(primaryDetail, 160)}` : ''

  const tlsHandshakeFailed = isHttpsRequest && (
    normalizedDetails.includes('tlsv1 unrecognized name') ||
    normalizedDetails.includes('ssl alert number 112') ||
    normalizedDetails.includes('alert handshake failure') ||
    normalizedDetails.includes('unrecognized name') ||
    normalizedDetails.includes('eproto') ||
    normalizedDetails.includes('ssl routines')
  )

  if (tlsHandshakeFailed) {
    return [
      '上游 HTTPS/TLS 握手失败：当前环境无法与目标域名建立安全连接，请检查目标域名的证书、SNI 或反向代理 HTTPS 配置。',
      detailSuffix,
    ].filter(Boolean).join('\n')
  }

  if (isHttpsRequest && normalizedDetails.includes('fetch failed')) {
    return [
      '上游 HTTPS 请求失败：当前环境无法与目标接口建立连接，请检查域名解析、证书/SNI、反向代理或防火墙配置。',
      detailSuffix,
    ].filter(Boolean).join('\n')
  }

  return `上游请求失败：${detailSummary || (error instanceof Error ? error.message : String(error))}`
}

async function fetchWithTimeout(url, init, timeoutSeconds, secrets = []) {
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), timeoutSeconds * 1000)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } catch (error) {
    const message = error?.name === 'AbortError'
      ? `上游请求超时：超过 ${timeoutSeconds} 秒未返回`
      : formatNetworkFailureMessage(url, error)
    throw new ApiError('upstream_error', sanitizeErrorMessage(message, secrets), 502)
  } finally {
    clearTimeout(timeoutId)
  }
}

function createRequestHeaders(upstreamKey) {
  return {
    Authorization: `Bearer ${upstreamKey}`,
    'Cache-Control': 'no-store, no-cache, max-age=0',
    Pragma: 'no-cache',
  }
}

async function getUpstreamErrorMessage(response, secrets = []) {
  const statusText = response.statusText ? ` ${response.statusText}` : ''
  const lines = [`上游 API 返回错误（HTTP ${response.status}${statusText}）`]
  try {
    const text = await response.text()
    const trimmed = text.trim()
    if (trimmed) {
      let extracted = null
      try {
        const payload = JSON.parse(trimmed)
        const error = payload?.error
        if (typeof error === 'string') extracted = error
        if (error && typeof error.message === 'string') extracted = error.message
        if (!extracted && typeof payload?.message === 'string') extracted = payload.message
        if (!extracted && typeof payload?.detail === 'string') extracted = payload.detail
        if (!extracted && typeof payload?.error_description === 'string') extracted = payload.error_description
      } catch {
        // 非 JSON 时使用截断后的文本。
      }
      lines.push(`原因：${extracted || truncateText(trimmed)}`)
    }
  } catch {
    lines.push('原因：响应内容读取失败')
  }
  return sanitizeErrorMessage(lines.join('\n'), secrets)
}

function pickActualParams(source) {
  if (!source || typeof source !== 'object') return {}
  const actualParams = {}

  if (typeof source.size === 'string') actualParams.size = source.size
  if (['auto', 'low', 'medium', 'high'].includes(source.quality)) actualParams.quality = source.quality
  if (['png', 'jpeg', 'webp'].includes(source.output_format)) actualParams.output_format = source.output_format
  if (typeof source.output_compression === 'number') actualParams.output_compression = source.output_compression
  if (['auto', 'low'].includes(source.moderation)) actualParams.moderation = source.moderation
  if (typeof source.n === 'number') actualParams.n = source.n

  return actualParams
}

function mergeActualParams(...sources) {
  const merged = Object.assign({}, ...sources.filter((source) => source && Object.keys(source).length))
  return Object.keys(merged).length ? merged : undefined
}

function createResponsesImageTool(params, isEdit, codexCli, maskDataUrl) {
  const tool = {
    type: 'image_generation',
    action: isEdit ? 'edit' : 'generate',
    size: params.size,
    output_format: params.output_format,
  }

  if (!codexCli) tool.quality = params.quality
  if (params.output_format !== 'png' && params.output_compression != null) {
    tool.output_compression = params.output_compression
  }
  if (maskDataUrl) {
    tool.input_image_mask = { image_url: maskDataUrl }
  }
  return tool
}

function createResponsesInput(prompt, inputImageDataUrls) {
  const text = `Use the following text as the complete prompt. Do not rewrite it:\n${prompt}`
  if (!inputImageDataUrls.length) return text
  return [
    {
      role: 'user',
      content: [
        { type: 'input_text', text },
        ...inputImageDataUrls.map((dataUrl) => ({ type: 'input_image', image_url: dataUrl })),
      ],
    },
  ]
}

function extractResponsesResult(result) {
  if (typeof result === 'string' && result.trim()) return result
  if (!result || typeof result !== 'object') return null
  return result.b64_json || result.image || result.data || null
}

function parseResponsesImageResults(payload, fallbackMime) {
  const output = payload?.output
  if (!Array.isArray(output) || !output.length) throw new ApiError('upstream_error', '上游接口未返回图片数据', 502)

  const results = []
  for (const item of output) {
    if (item?.type !== 'image_generation_call') continue
    const rawResult = extractResponsesResult(item.result)
    if (typeof rawResult === 'string' && rawResult.trim()) {
      results.push({
        image: normalizeBase64Image(rawResult, fallbackMime),
        actualParams: mergeActualParams(pickActualParams(item)),
        revisedPrompt: typeof item.revised_prompt === 'string' ? item.revised_prompt : undefined,
      })
    }
  }

  if (!results.length) throw new ApiError('upstream_error', '上游接口未返回可用图片数据', 502)
  return results
}

function normalizeParams(params = {}) {
  const outputFormat = ['png', 'jpeg', 'webp'].includes(params.output_format) ? params.output_format : 'png'
  const quality = ['auto', 'low', 'medium', 'high'].includes(params.quality) ? params.quality : 'auto'
  const moderation = ['auto', 'low'].includes(params.moderation) ? params.moderation : 'auto'
  const n = toPositiveInt(params.n, 1)
  return {
    size: typeof params.size === 'string' && params.size.trim() ? params.size.trim() : 'auto',
    quality,
    output_format: outputFormat,
    output_compression: typeof params.output_compression === 'number' ? params.output_compression : null,
    moderation,
    n,
  }
}

async function parseImagesPayload(payload, mime, timeoutSeconds, secrets) {
  const data = payload?.data
  if (!Array.isArray(data) || !data.length) throw new ApiError('upstream_error', '上游接口未返回图片数据', 502)

  const images = []
  const revisedPrompts = []
  for (const item of data) {
    const b64 = item?.b64_json
    if (typeof b64 === 'string' && b64.trim()) {
      images.push(normalizeBase64Image(b64, mime))
      revisedPrompts.push(typeof item.revised_prompt === 'string' ? item.revised_prompt : undefined)
      continue
    }

    if (isHttpUrl(item?.url)) {
      const imageResponse = await fetchWithTimeout(item.url, { cache: 'no-store' }, timeoutSeconds, secrets)
      if (!imageResponse.ok) throw new ApiError('upstream_error', `图片 URL 下载失败：HTTP ${imageResponse.status}`, 502)
      images.push(await blobToDataUrl(await imageResponse.blob(), mime))
      revisedPrompts.push(typeof item.revised_prompt === 'string' ? item.revised_prompt : undefined)
    }
  }

  if (!images.length) throw new ApiError('upstream_error', '上游接口未返回可用图片数据', 502)
  const actualParams = mergeActualParams(pickActualParams(payload))
  return {
    images,
    actualParams,
    actualParamsList: images.map(() => actualParams),
    revisedPrompts,
  }
}

async function callImagesSingle({ key, prompt, params, inputImageDataUrls, maskDataUrl, timeoutSeconds }) {
  const isEdit = inputImageDataUrls.length > 0
  const mime = MIME_MAP[params.output_format] || 'image/png'
  const secrets = [key.upstreamApiKey]
  const headers = createRequestHeaders(key.upstreamApiKey)
  let requestUrl
  let response

  if (isEdit) {
    const formData = new FormData()
    formData.append('model', key.model)
    formData.append('prompt', key.codexCli ? `Use the following text as the complete prompt. Do not rewrite it:\n${prompt}` : prompt)
    formData.append('size', params.size)
    formData.append('output_format', params.output_format)
    formData.append('moderation', params.moderation)
    if (!key.codexCli) formData.append('quality', params.quality)
    if (params.output_format !== 'png' && params.output_compression != null) {
      formData.append('output_compression', String(params.output_compression))
    }
    if (params.n > 1) formData.append('n', String(params.n))

    inputImageDataUrls.forEach((dataUrl, index) => {
      const blob = dataUrlToBlob(dataUrl)
      const ext = blob.type.split('/')[1] || 'png'
      formData.append('image[]', blob, `input-${index + 1}.${ext}`)
    })
    if (maskDataUrl) formData.append('mask', dataUrlToBlob(maskDataUrl), 'mask.png')

    requestUrl = buildApiUrl(key.upstreamApiUrl, 'images/edits')
    response = await fetchWithTimeout(requestUrl, {
      method: 'POST',
      headers,
      cache: 'no-store',
      body: formData,
    }, timeoutSeconds, [...secrets, requestUrl])
  } else {
    const body = {
      model: key.model,
      prompt: key.codexCli ? `Use the following text as the complete prompt. Do not rewrite it:\n${prompt}` : prompt,
      size: params.size,
      output_format: params.output_format,
      moderation: params.moderation,
    }
    if (!key.codexCli) body.quality = params.quality
    if (params.output_format !== 'png' && params.output_compression != null) {
      body.output_compression = params.output_compression
    }
    if (params.n > 1) body.n = params.n

    requestUrl = buildApiUrl(key.upstreamApiUrl, 'images/generations')
    response = await fetchWithTimeout(requestUrl, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify(body),
    }, timeoutSeconds, [...secrets, requestUrl])
  }

  if (!response.ok) throw new ApiError('upstream_error', await getUpstreamErrorMessage(response, secrets), 502)
  return parseImagesPayload(await response.json(), mime, timeoutSeconds, secrets)
}

async function callImagesApi({ key, prompt, params, inputImageDataUrls, maskDataUrl, timeoutSeconds }) {
  if (key.codexCli && params.n > 1) {
    const singleParams = { ...params, n: 1, quality: 'auto' }
    const results = await Promise.allSettled(
      Array.from({ length: params.n }, () => callImagesSingle({
        key,
        prompt,
        params: singleParams,
        inputImageDataUrls,
        maskDataUrl,
        timeoutSeconds,
      })),
    )
    return mergeSettledResults(results, params.n)
  }

  return callImagesSingle({ key, prompt, params, inputImageDataUrls, maskDataUrl, timeoutSeconds })
}

async function callResponsesSingle({ key, prompt, params, inputImageDataUrls, maskDataUrl, timeoutSeconds }) {
  const mime = MIME_MAP[params.output_format] || 'image/png'
  const secrets = [key.upstreamApiKey]
  const body = {
    model: key.model,
    input: createResponsesInput(prompt, inputImageDataUrls),
    tools: [createResponsesImageTool(params, inputImageDataUrls.length > 0, key.codexCli, maskDataUrl)],
    tool_choice: 'required',
  }

  const requestUrl = buildApiUrl(key.upstreamApiUrl, 'responses')
  const response = await fetchWithTimeout(requestUrl, {
    method: 'POST',
    headers: { ...createRequestHeaders(key.upstreamApiKey), 'Content-Type': 'application/json' },
    cache: 'no-store',
    body: JSON.stringify(body),
  }, timeoutSeconds, [...secrets, requestUrl])

  if (!response.ok) throw new ApiError('upstream_error', await getUpstreamErrorMessage(response, secrets), 502)
  const imageResults = parseResponsesImageResults(await response.json(), mime)
  const actualParams = mergeActualParams(imageResults[0]?.actualParams ?? {})
  return {
    images: imageResults.map((result) => result.image),
    actualParams,
    actualParamsList: imageResults.map((result) => mergeActualParams(result.actualParams ?? {})),
    revisedPrompts: imageResults.map((result) => result.revisedPrompt),
  }
}

function mergeSettledResults(results, requestedCount) {
  const successfulResults = results
    .filter((result) => result.status === 'fulfilled')
    .map((result) => result.value)

  if (!successfulResults.length) {
    const firstError = results.find((result) => result.status === 'rejected')
    if (firstError) throw firstError.reason
    throw new ApiError('upstream_error', '所有并发请求均失败', 502)
  }

  const images = successfulResults.flatMap((result) => result.images)
  const actualParamsList = successfulResults.flatMap((result) => (
    result.actualParamsList?.length ? result.actualParamsList : result.images.map(() => result.actualParams)
  ))
  const revisedPrompts = successfulResults.flatMap((result) => (
    result.revisedPrompts?.length ? result.revisedPrompts : result.images.map(() => undefined)
  ))
  const actualParams = mergeActualParams(
    successfulResults[0]?.actualParams ?? {},
    { n: images.length === requestedCount ? requestedCount : images.length },
  )

  return { images, actualParams, actualParamsList, revisedPrompts }
}

async function callResponsesApi({ key, prompt, params, inputImageDataUrls, maskDataUrl, timeoutSeconds }) {
  if (params.n === 1) {
    return callResponsesSingle({ key, prompt, params, inputImageDataUrls, maskDataUrl, timeoutSeconds })
  }

  const results = await Promise.allSettled(
    Array.from({ length: params.n }, () => callResponsesSingle({
      key,
      prompt,
      params: { ...params, n: 1 },
      inputImageDataUrls,
      maskDataUrl,
      timeoutSeconds,
    })),
  )
  return mergeSettledResults(results, params.n)
}

export async function callUpstreamImageApi({ key, prompt, params, inputImageDataUrls = [], maskDataUrl, timeoutSeconds = 300 }) {
  const normalizedParams = normalizeParams(params)
  const normalizedInputImages = Array.isArray(inputImageDataUrls) ? inputImageDataUrls : []
  const normalizedMask = typeof maskDataUrl === 'string' && maskDataUrl.trim() ? maskDataUrl : undefined

  if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
    throw new ApiError('invalid_request', '请输入提示词', 400)
  }

  return key.apiMode === 'responses'
    ? callResponsesApi({ key, prompt: prompt.trim(), params: normalizedParams, inputImageDataUrls: normalizedInputImages, maskDataUrl: normalizedMask, timeoutSeconds })
    : callImagesApi({ key, prompt: prompt.trim(), params: normalizedParams, inputImageDataUrls: normalizedInputImages, maskDataUrl: normalizedMask, timeoutSeconds })
}

export function getRequestedImageCount(params = {}) {
  return toPositiveInt(params.n, 1)
}
