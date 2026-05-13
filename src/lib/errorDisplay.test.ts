import { describe, expect, it } from 'vitest'
import { formatDisplayErrorMessage } from './errorDisplay'

describe('formatDisplayErrorMessage', () => {
  it('replaces managed channel aggregate failures with a friendly message', () => {
    const message = [
      '已尝试 3 个启用渠道，均失败：',
      '- subapi: 上游 API 返回错误（HTTP 504 Gateway Timeout） | <!--[if lt IE 7]> <html class="no-js ie6 oldie" lang="en-US"> <![endif]-->',
      '- otherLLm: 上游 API 返回错误（HTTP 524 <none>） | <!--[if lt IE 7]> <html class="no-js ie6 oldie" lang="en-US"> <![endif]-->',
      '- cpaUS: 上游 API 返回错误（HTTP 429 Too Many Requests）',
    ].join('\n')

    const formatted = formatDisplayErrorMessage(message)

    expect(formatted).toBe('图片生成暂时失败。系统已尝试所有可用渠道，请稍后重试；如果连续失败，可以调整提示词、图片尺寸或参考图后再试。')
    expect(formatted).not.toContain('已尝试 3 个启用渠道，均失败')
    expect(formatted).not.toContain('<html')
    expect(formatted).not.toContain('<!--[if')
  })

  it('also replaces aggregate failures when they are prefixed by the log error code', () => {
    const formatted = formatDisplayErrorMessage('upstream_error: 已尝试 3 个启用渠道，均失败：\n- subapi: HTTP 502')

    expect(formatted).toBe('图片生成暂时失败。系统已尝试所有可用渠道，请稍后重试；如果连续失败，可以调整提示词、图片尺寸或参考图后再试。')
  })

  it('still cleans non-aggregate upstream details when they are shown directly', () => {
    const formatted = formatDisplayErrorMessage(
      '上游 API 返回错误（HTTP 524 <none>） | <!--[if lt IE 7]> <html class="no-js ie6 oldie" lang="en-US"> <![endif]-->',
    )

    expect(formatted).toContain('HTTP 524，Cloudflare 处理超时')
    expect(formatted).not.toContain('<html')
    expect(formatted).not.toContain('<!--[if')
  })
})
