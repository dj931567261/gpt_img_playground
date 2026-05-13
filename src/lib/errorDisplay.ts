function removeHtmlErrorSuffix(line: string): string {
  return line
    .replace(/\s+\|\s*(?:<!doctype|<html\b|<head\b|<body\b|<!--\[if)[\s\S]*$/i, '')
    .trimEnd()
}

function enhanceKnownUpstreamStatus(line: string): string {
  return line
    .replace('HTTP 504 Gateway Timeout）', 'HTTP 504 Gateway Timeout，上游网关超时）')
    .replace('HTTP 524 <none>）', 'HTTP 524，Cloudflare 处理超时）')
    .replace('HTTP 429 Too Many Requests）', 'HTTP 429 Too Many Requests，上游限流或额度不足）')
}

const FRIENDLY_MANAGED_UPSTREAM_ERROR = '图片生成暂时失败。系统已尝试所有可用渠道，请稍后重试；如果连续失败，可以调整提示词、图片尺寸或参考图后再试。'

function isManagedAggregateUpstreamError(text: string): boolean {
  return /已尝试\s*\d+\s*个启用渠道，均失败/.test(text) ||
    /upstream_error\s*:\s*已尝试\s*\d+\s*个启用渠道，均失败/i.test(text)
}

export function formatDisplayErrorMessage(value: string | null | undefined): string {
  const fallback = '生成失败'
  const text = String(value || '').trim()
  if (!text) return fallback

  if (isManagedAggregateUpstreamError(text)) return FRIENDLY_MANAGED_UPSTREAM_ERROR

  const lines = text
    .split(/\r?\n/)
    .map((line) => enhanceKnownUpstreamStatus(removeHtmlErrorSuffix(line)))
    .map((line) => line.trimEnd())
    .filter((line) => line.trim())
    .filter((line) => !/(?:<!doctype|<html\b|<\/html>|<head\b|<body\b|<!--\[if)/i.test(line))

  return lines.join('\n').trim() || fallback
}
