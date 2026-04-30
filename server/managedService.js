import { ApiError } from './errors.js'
import { callUpstreamImageApi, getRequestedImageCount } from './upstream.js'
import { getKeyPrefix, sanitizeErrorMessage } from './utils.js'

function durationSince(startedAt) {
  return Math.max(0, Date.now() - startedAt)
}

function sanitizeLogErrorMessage(apiError, secrets) {
  const sanitized = sanitizeErrorMessage(apiError.message, secrets)
  if (apiError.code !== 'upstream_error') return sanitized

  const safeLines = sanitized
    .split('\n')
    .filter((line) => !line.startsWith('原因：') && !line.startsWith('响应内容：'))

  return safeLines.join('\n').trim() || '上游请求失败，详情已从请求日志中脱敏'
}

function requireManagedKey(request) {
  if (!request || typeof request !== 'object') {
    throw new ApiError('invalid_request', '请求体必须是 JSON 对象', 400)
  }

  const managedKey = typeof request.managedKey === 'string' ? request.managedKey.trim() : ''
  if (!managedKey) throw new ApiError('invalid_managed_key', '托管 Key 无效', 401)
  return managedKey
}

export function inspectManagedKeyQuota(db, request) {
  return db.getManagedKeyQuota(requireManagedKey(request))
}

export async function generateManagedImage(db, request, options = {}) {
  const managedKey = requireManagedKey(request)

  const prompt = typeof request.prompt === 'string' ? request.prompt : ''
  const params = request.params && typeof request.params === 'object' ? request.params : {}
  const inputImageDataUrls = Array.isArray(request.inputImageDataUrls) ? request.inputImageDataUrls : []
  const maskDataUrl = typeof request.maskDataUrl === 'string' ? request.maskDataUrl : undefined
  const requestedCount = getRequestedImageCount(params)
  const startedAt = Date.now()
  let keyRecord = null
  let quotaRefunded = 0

  try {
    keyRecord = db.consumeQuota(managedKey, requestedCount)
    const result = await callUpstreamImageApi({
      key: keyRecord,
      prompt,
      params,
      inputImageDataUrls,
      maskDataUrl,
      timeoutSeconds: options.timeoutSeconds ?? Number(process.env.UPSTREAM_TIMEOUT_SECONDS || 300),
    })

    const returnedCount = Array.isArray(result.images) ? result.images.length : 0
    quotaRefunded = Math.max(0, requestedCount - returnedCount)
    const quotaRemaining = db.refundQuota(keyRecord.id, quotaRefunded)
    db.createRequestLog({
      managedKeyId: keyRecord.id,
      keyPrefix: keyRecord.keyPrefix,
      status: 'success',
      imageCountRequested: requestedCount,
      imageCountReturned: returnedCount,
      quotaCost: requestedCount,
      quotaRefunded,
      upstreamChannelId: keyRecord.channelId,
      upstreamChannelName: keyRecord.channelName,
      apiMode: keyRecord.apiMode,
      model: keyRecord.model,
      durationMs: durationSince(startedAt),
    })

    return {
      ...result,
      quotaRemaining,
    }
  } catch (error) {
    const apiError = error instanceof ApiError
      ? error
      : new ApiError('upstream_error', error instanceof Error ? error.message : String(error), 502)

    const logKeyRecord = keyRecord || apiError.managedKey || null
    if (logKeyRecord) {
      const logSecrets = [
        logKeyRecord.upstreamApiKey,
        logKeyRecord.upstreamApiUrl,
        managedKey,
        prompt,
        ...inputImageDataUrls,
        maskDataUrl,
      ]
      quotaRefunded = keyRecord ? requestedCount : 0
      if (keyRecord) db.refundQuota(keyRecord.id, quotaRefunded)
      db.createRequestLog({
        managedKeyId: logKeyRecord.id,
        keyPrefix: logKeyRecord.keyPrefix,
        status: 'error',
        imageCountRequested: requestedCount,
        imageCountReturned: 0,
        quotaCost: keyRecord ? requestedCount : 0,
        quotaRefunded,
        upstreamChannelId: logKeyRecord.channelId,
        upstreamChannelName: logKeyRecord.channelName,
        apiMode: logKeyRecord.apiMode,
        model: logKeyRecord.model,
        errorCode: apiError.code,
        errorMessage: sanitizeLogErrorMessage(apiError, logSecrets),
        secrets: logSecrets,
        durationMs: durationSince(startedAt),
      })
    } else if (apiError.code === 'invalid_managed_key') {
      db.createRequestLog({
        managedKeyId: null,
        keyPrefix: getKeyPrefix(managedKey),
        status: 'error',
        imageCountRequested: requestedCount,
        imageCountReturned: 0,
        quotaCost: 0,
        quotaRefunded: 0,
        errorCode: apiError.code,
        errorMessage: apiError.message,
        durationMs: durationSince(startedAt),
      })
    }

    throw apiError
  }
}
