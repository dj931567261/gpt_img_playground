import { ApiError } from './errors.js'
import { callUpstreamImageApi, getRequestedImageCount } from './upstream.js'
import { getKeyPrefix, sanitizeErrorMessage } from './utils.js'

function durationSince(startedAt) {
  return Math.max(0, Date.now() - startedAt)
}

const MANAGED_UPSTREAM_PUBLIC_MESSAGE = '图片生成暂时失败。系统已尝试所有可用渠道，请稍后重试；如果连续失败，可以调整提示词、图片尺寸或参考图后再试。'

function toApiError(error) {
  return error instanceof ApiError
    ? error
    : new ApiError('upstream_error', error instanceof Error ? error.message : String(error), 502)
}

function sanitizeLogErrorMessage(apiError, secrets) {
  const sanitized = sanitizeErrorMessage(apiError.message, secrets)
  if (apiError.code !== 'upstream_error') return sanitized

  const safeLines = sanitized
    .split('\n')
    .map((line) => line.replace(/\s+\|\s*(?:<!doctype|<html\b|<head\b|<body\b|<!--\[if)[\s\S]*$/i, '').trim())
    .filter((line) => (
      line &&
      !line.startsWith('原因：') &&
      !line.startsWith('响应内容：') &&
      !/(?:<!doctype|<html\b|<head\b|<body\b|<!--\[if)/i.test(line)
    ))

  return safeLines.join('\n').trim() || '上游请求失败，详情已从请求日志中脱敏'
}

function buildManagedChannelRequestKey(keyRecord, channel) {
  return {
    ...keyRecord,
    channelId: channel.id,
    channelName: channel.name,
    channelEnabled: channel.enabled,
    channelDefaultModel: channel.defaultModel,
    upstreamApiUrl: channel.upstreamApiUrl,
    upstreamApiKey: channel.upstreamApiKey,
    upstreamApiKeyMasked: channel.upstreamApiKeyMasked,
    apiMode: channel.apiMode || keyRecord.apiMode,
    codexCli: typeof channel.codexCli === 'boolean' ? channel.codexCli : keyRecord.codexCli,
    model: keyRecord.model || channel.defaultModel || '',
  }
}

function summarizeAttemptError(apiError, secrets = []) {
  return sanitizeLogErrorMessage(apiError, secrets)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 2)
    .join(' | ')
}

function createAggregateChannelError(channels, failures, secrets = []) {
  if (!failures.length) {
    return new ApiError('upstream_error', '当前没有可用的上游渠道响应', 502, {
      publicMessage: '当前暂时没有可用的生图渠道，请稍后再试。',
    })
  }

  const lines = [`已尝试 ${channels.length} 个启用渠道，均失败：`]
  for (const failure of failures) {
    const label = failure.channel.name || failure.channel.id || '未命名渠道'
    lines.push(`- ${label}: ${summarizeAttemptError(failure.error, secrets)}`)
  }
  return new ApiError('upstream_error', lines.join('\n'), failures.at(-1)?.error.status || 502, {
    publicMessage: MANAGED_UPSTREAM_PUBLIC_MESSAGE,
  })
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
  let attemptChannels = []

  try {
    keyRecord = db.consumeQuota(managedKey, requestedCount)
    attemptChannels = db.listManagedKeyCandidateChannels(keyRecord)
    const failures = []
    const timeoutSeconds = options.timeoutSeconds ?? Number(process.env.UPSTREAM_TIMEOUT_SECONDS || 300)

    for (const channel of attemptChannels) {
      const requestKey = buildManagedChannelRequestKey(keyRecord, channel)
      try {
        const result = await callUpstreamImageApi({
          key: requestKey,
          prompt,
          params,
          inputImageDataUrls,
          maskDataUrl,
          timeoutSeconds,
        })

        const returnedCount = Array.isArray(result.images) ? result.images.length : 0
        quotaRefunded = Math.max(0, requestedCount - returnedCount)
        const quotaRemaining = db.refundQuota(keyRecord.id, quotaRefunded)
        db.touchUpstreamChannelUsage(channel.id)
        db.createRequestLog({
          managedKeyId: keyRecord.id,
          keyPrefix: keyRecord.keyPrefix,
          status: 'success',
          imageCountRequested: requestedCount,
          imageCountReturned: returnedCount,
          quotaCost: requestedCount,
          quotaRefunded,
          upstreamChannelId: channel.id,
          upstreamChannelName: channel.name,
          apiMode: requestKey.apiMode,
          model: requestKey.model,
          durationMs: durationSince(startedAt),
        })

        return {
          ...result,
          quotaRemaining,
        }
      } catch (error) {
        failures.push({ channel, error: toApiError(error) })
        db.touchUpstreamChannelUsage(channel.id)
      }
    }

    throw createAggregateChannelError(
      attemptChannels,
      failures,
      [managedKey, prompt, ...inputImageDataUrls, maskDataUrl, ...attemptChannels.flatMap((channel) => [channel.upstreamApiKey, channel.upstreamApiUrl])],
    )
  } catch (error) {
    const apiError = toApiError(error)

    const logKeyRecord = keyRecord || apiError.managedKey || null
    if (logKeyRecord) {
      const logSecrets = [
        ...attemptChannels.flatMap((channel) => [channel.upstreamApiKey, channel.upstreamApiUrl]),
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
        upstreamChannelId: null,
        upstreamChannelName: '',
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
