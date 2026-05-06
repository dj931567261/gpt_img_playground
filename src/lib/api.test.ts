import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_PARAMS, DEFAULT_SETTINGS } from '../types'
import { callImageApi, fetchImageJobResult, fetchImageJobStatus, fetchManagedKeyQuota, submitImageJob } from './api'

describe('callImageApi', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('records actual params returned on Images API responses in Codex CLI mode', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      output_format: 'png',
      quality: 'medium',
      size: '1033x1522',
      data: [{
        b64_json: 'aW1hZ2U=',
        revised_prompt: '移除靴子',
      }],
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }))

    const result = await callImageApi({
      settings: { ...DEFAULT_SETTINGS, apiKey: 'test-key', codexCli: true },
      prompt: 'prompt',
      params: { ...DEFAULT_PARAMS },
      inputImageDataUrls: [],
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(result.actualParams).toEqual({
      output_format: 'png',
      quality: 'medium',
      size: '1033x1522',
    })
    expect(result.actualParamsList).toEqual([{
      output_format: 'png',
      quality: 'medium',
      size: '1033x1522',
    }])
    expect(result.revisedPrompts).toEqual(['移除靴子'])
  })

  it('does not synthesize actual quality in Codex CLI mode when the API omits it', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      output_format: 'png',
      size: '1033x1522',
      data: [{ b64_json: 'aW1hZ2U=' }],
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }))

    const result = await callImageApi({
      settings: { ...DEFAULT_SETTINGS, apiKey: 'test-key', codexCli: true },
      prompt: 'prompt',
      params: { ...DEFAULT_PARAMS },
      inputImageDataUrls: [],
    })

    expect(result.actualParams).toEqual({
      output_format: 'png',
      size: '1033x1522',
    })
    expect(result.actualParams?.quality).toBeUndefined()
    expect(result.actualParamsList).toEqual([{
      output_format: 'png',
      size: '1033x1522',
    }])
  })

  it('uses the same-origin API proxy path when API proxy is enabled', async () => {
    vi.stubEnv('VITE_API_PROXY_AVAILABLE', 'true')
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      data: [{ b64_json: 'aW1hZ2U=' }],
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }))

    await callImageApi({
      settings: {
        ...DEFAULT_SETTINGS,
        apiKey: 'test-key',
        apiProxy: true,
        baseUrl: 'http://api.example.com/v1',
      },
      prompt: 'prompt',
      params: { ...DEFAULT_PARAMS },
      inputImageDataUrls: [],
    })

    expect(fetchMock).toHaveBeenCalledWith(
      '/api-proxy/images/generations',
      expect.objectContaining({ method: 'POST' }),
    )
  })

  it('forwards the current API URL to the same-origin proxy when API proxy is enabled', async () => {
    vi.stubEnv('VITE_API_PROXY_AVAILABLE', 'true')
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      data: [{ b64_json: 'aW1hZ2U=' }],
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }))

    await callImageApi({
      settings: {
        ...DEFAULT_SETTINGS,
        apiKey: 'test-key',
        apiProxy: true,
        baseUrl: 'https://newapi.unrecycle.me',
      },
      prompt: 'prompt',
      params: { ...DEFAULT_PARAMS },
      inputImageDataUrls: [],
    })

    expect(fetchMock).toHaveBeenCalledWith(
      '/api-proxy/v1/images/generations',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          'X-API-Base-URL': 'https://newapi.unrecycle.me',
        }),
      }),
    )
  })

  it('ignores stored API proxy settings when the current deployment has no proxy', async () => {
    vi.stubEnv('VITE_API_PROXY_AVAILABLE', 'false')
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      data: [{ b64_json: 'aW1hZ2U=' }],
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }))

    await callImageApi({
      settings: {
        ...DEFAULT_SETTINGS,
        apiKey: 'test-key',
        apiProxy: true,
        baseUrl: 'http://api.example.com/v1',
      },
      prompt: 'prompt',
      params: { ...DEFAULT_PARAMS },
      inputImageDataUrls: [],
    })

    expect(fetchMock).toHaveBeenCalledWith(
      'http://api.example.com/v1/images/generations',
      expect.objectContaining({ method: 'POST' }),
    )
  })

  it('adds actionable context to browser fetch failures', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))

    await expect(callImageApi({
      settings: {
        ...DEFAULT_SETTINGS,
        apiKey: 'test-key',
        baseUrl: 'http://api.example.com/v1',
      },
      prompt: 'prompt',
      params: { ...DEFAULT_PARAMS },
      inputImageDataUrls: [],
    })).rejects.toThrow(/Images API 生成请求没有收到响应/)

    await expect(callImageApi({
      settings: {
        ...DEFAULT_SETTINGS,
        apiKey: 'test-key',
        baseUrl: 'http://api.example.com/v1',
      },
      prompt: 'prompt',
      params: { ...DEFAULT_PARAMS },
      inputImageDataUrls: [],
    })).rejects.toThrow(/CORS|API 代理|原始错误：Failed to fetch/)
  })

  it('adds timeout diagnostics to aborted requests', async () => {
    const abortError = Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' })
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(abortError)

    await expect(callImageApi({
      settings: {
        ...DEFAULT_SETTINGS,
        apiKey: 'test-key',
        baseUrl: 'http://api.example.com/v1',
        timeout: 10,
      },
      prompt: 'prompt',
      params: { ...DEFAULT_PARAMS },
      inputImageDataUrls: [],
    })).rejects.toThrow(/请求超时：Images API 生成超过 10 秒未返回/)
  })

  it('keeps HTTP status and API error details for non-2xx responses', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      error: { message: 'Invalid API key' },
    }), {
      status: 401,
      statusText: 'Unauthorized',
      headers: { 'Content-Type': 'application/json' },
    }))

    await expect(callImageApi({
      settings: {
        ...DEFAULT_SETTINGS,
        apiKey: 'test-key',
        baseUrl: 'http://api.example.com/v1',
      },
      prompt: 'prompt',
      params: { ...DEFAULT_PARAMS },
      inputImageDataUrls: [],
    })).rejects.toThrow(/API 返回错误（HTTP 401 Unauthorized）[\s\S]*Invalid API key[\s\S]*API Key/)
  })

  it('routes managed mode generation through same-origin backend without upstream secrets', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      images: ['data:image/png;base64,aW1hZ2U='],
      quotaRemaining: 9,
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }))

    const result = await callImageApi({
      settings: {
        ...DEFAULT_SETTINGS,
        generationMode: 'managed',
        managedKey: 'mgk_test',
        apiKey: 'sk-should-not-be-sent',
        baseUrl: 'https://api.example.com/v1',
      },
      prompt: 'prompt',
      params: { ...DEFAULT_PARAMS },
      inputImageDataUrls: [],
    })

    const request = fetchMock.mock.calls[0]
    expect(request[0]).toBe('/api/managed/generate')
    const body = JSON.parse(String((request[1] as RequestInit).body))
    expect(body).toMatchObject({
      managedKey: 'mgk_test',
      prompt: 'prompt',
      params: DEFAULT_PARAMS,
      inputImageDataUrls: [],
      maskDataUrl: null,
    })
    expect(JSON.stringify(body)).not.toContain('sk-should-not-be-sent')
    expect(JSON.stringify(body)).not.toContain('https://api.example.com')
    expect(result.quotaRemaining).toBe(9)
  })

  it('shows managed backend troubleshooting hints when managed mode cannot reach backend', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))

    await expect(callImageApi({
      settings: {
        ...DEFAULT_SETTINGS,
        generationMode: 'managed',
        managedKey: 'mgk_test',
        timeout: 10,
      },
      prompt: 'prompt',
      params: { ...DEFAULT_PARAMS },
      inputImageDataUrls: [],
    })).rejects.toThrow(/托管模式生成请求没有收到响应[\s\S]*内置后端[\s\S]*\/api\/managed\/generate/)
  })

  it('queries managed key quota through same-origin backend without sending upstream config', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      quotaRemaining: 7,
      quotaTotal: 10,
      model: 'gpt-image-2',
      apiMode: 'images',
      enabled: true,
      channelEnabled: true,
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }))

    const result = await fetchManagedKeyQuota({
      managedKey: 'mgk_test',
      timeout: 30,
    })

    const request = fetchMock.mock.calls[0]
    expect(request[0]).toBe('/api/managed/quota')
    expect(JSON.parse(String((request[1] as RequestInit).body))).toEqual({ managedKey: 'mgk_test' })
    expect(result).toMatchObject({
      quotaRemaining: 7,
      quotaTotal: 10,
      model: 'gpt-image-2',
      apiMode: 'images',
      enabled: true,
      channelEnabled: true,
    })
  })
})

describe('image job API helpers', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('submits custom generation to the same-origin job backend', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      jobId: 'job_test',
      jobSecret: 'secret_test',
      status: 'queued',
    }), {
      status: 202,
      headers: { 'Content-Type': 'application/json' },
    }))

    const result = await submitImageJob({
      settings: {
        ...DEFAULT_SETTINGS,
        apiKey: 'sk-test',
        baseUrl: 'https://newapi.unrecycle.me',
        model: 'gpt-image-2',
        apiMode: 'images',
      },
      prompt: 'prompt',
      params: { ...DEFAULT_PARAMS },
      inputImageDataUrls: ['data:image/png;base64,aW5wdXQ='],
    })

    const request = fetchMock.mock.calls[0]
    expect(request[0]).toBe('/api/jobs/image')
    expect((request[1] as RequestInit).method).toBe('POST')
    expect(JSON.parse(String((request[1] as RequestInit).body))).toMatchObject({
      generationMode: 'custom',
      apiKey: 'sk-test',
      baseUrl: 'https://newapi.unrecycle.me',
      model: 'gpt-image-2',
      apiMode: 'images',
      prompt: 'prompt',
      inputImageDataUrls: ['data:image/png;base64,aW5wdXQ='],
      maskDataUrl: null,
    })
    expect(result).toEqual({
      jobId: 'job_test',
      jobSecret: 'secret_test',
      status: 'queued',
    })
  })

  it('polls job status and result from the same-origin backend', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1234567890)
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({
        id: 'job_test',
        status: 'running',
        createdAt: 1,
        startedAt: 2,
        finishedAt: null,
        error: null,
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        images: ['data:image/png;base64,aW1hZ2U='],
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }))

    const status = await fetchImageJobStatus({ jobId: 'job_test', jobSecret: 'secret_test' }, 30)
    const result = await fetchImageJobResult({ jobId: 'job_test', jobSecret: 'secret_test' }, 30)

    expect(fetchMock.mock.calls[0][0]).toBe('/api/jobs/job_test?secret=secret_test&_ts=1234567890')
    expect(fetchMock.mock.calls[1][0]).toBe('/api/jobs/job_test/result?secret=secret_test&_ts=1234567890')
    expect(status).toMatchObject({
      id: 'job_test',
      status: 'running',
      createdAt: 1,
      startedAt: 2,
      finishedAt: null,
      error: null,
    })
    expect(result.images).toEqual(['data:image/png;base64,aW1hZ2U='])
  })
})
