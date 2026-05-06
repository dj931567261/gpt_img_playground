import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { openManagedDatabase } from './database.js'

let tempDir
let db
let app

async function startApp() {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gpt-img-http-'))
  db = await openManagedDatabase({
    dbPath: path.join(tempDir, 'app.db'),
    encryptionSecret: 'test-admin-secret',
  })
  app = createApp({
    db,
    distDir: tempDir,
    adminToken: 'admin-token',
    env: { ENABLE_API_PROXY: 'false', API_URL: 'https://api.example.com/v1' },
  })
}

function mockRequest({ method = 'GET', url = '/', headers = {}, body = '' } = {}) {
  const req = Readable.from(body ? [Buffer.from(body)] : [])
  req.method = method
  req.url = url
  req.headers = headers
  return req
}

function callApp(options) {
  return new Promise((resolve, reject) => {
    const req = mockRequest(options)
    const res = {
      status: 0,
      headers: {},
      chunks: [],
      writeHead(status, headers = {}) {
        this.status = status
        this.headers = headers
      },
      end(chunk) {
        if (chunk) this.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
        const text = Buffer.concat(this.chunks).toString('utf8')
        let json = null
        try {
          json = text ? JSON.parse(text) : null
        } catch {
          json = null
        }
        resolve({
          status: this.status,
          headers: this.headers,
          text,
          json,
        })
      },
    }

    try {
      app(req, res)
    } catch (error) {
      reject(error)
    }
  })
}

function adminHeaders() {
  return {
    authorization: 'Bearer admin-token',
    'content-type': 'application/json',
  }
}

async function waitFor(check, { attempts = 20, delayMs = 10 } = {}) {
  for (let index = 0; index < attempts; index += 1) {
    const result = await check()
    if (result) return result
    await new Promise((resolve) => setTimeout(resolve, delayMs))
  }
  throw new Error('waitFor timed out')
}

async function createChannel(overrides = {}) {
  return callApp({
    method: 'POST',
    url: '/api/admin/upstream-channels',
    headers: adminHeaders(),
    body: JSON.stringify({
      name: 'primary channel',
      upstreamApiUrl: 'https://api.example.com/v1',
      upstreamApiKey: 'sk-secret-admin',
      apiMode: 'images',
      codexCli: true,
      defaultModel: 'gpt-image-2',
      ...overrides,
    }),
  })
}

async function createManagedKey(channelId, overrides = {}) {
  return callApp({
    method: 'POST',
    url: '/api/admin/managed-keys',
    headers: adminHeaders(),
    body: JSON.stringify({
      name: 'managed key',
      quotaTotal: 5,
      channelId,
      model: 'gpt-image-2',
      ...overrides,
    }),
  })
}

describe('backend admin HTTP API', () => {
  beforeEach(startApp)

  afterEach(() => {
    vi.restoreAllMocks()
    db?.close()
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true })
  })

  it('serves the admin page as a login gate and protects the management UI bundle', async () => {
    const pageResponse = await callApp({ url: '/admin' })
    expect(pageResponse.status).toBe(200)
    expect(pageResponse.text).toContain('data-admin-gate="login"')
    expect(pageResponse.text).toContain('sessionStorage')
    expect(pageResponse.text).toContain('sessionStorage.removeItem')
    expect(pageResponse.text).toContain('/api/admin/verify')
    expect(pageResponse.text).toContain('/api/admin/ui')
    expect(pageResponse.text).not.toContain('id="channelForm"')
    expect(pageResponse.text).not.toContain('id="createForm"')
    expect(pageResponse.text).not.toContain('id="logsTable"')
    expect(pageResponse.text).not.toContain('创建上游渠道')
    expect(pageResponse.text).not.toContain('channelsTable')
    expect(pageResponse.text).not.toContain('明文托管 Key')
    expect(pageResponse.text).not.toContain('/api/admin/upstream-channels')
    expect(pageResponse.text).not.toContain('/api/admin/managed-keys')
    expect(pageResponse.text).not.toContain('/api/admin/request-logs')

    const verifyUnauthorized = await callApp({ url: '/api/admin/verify' })
    expect(verifyUnauthorized.status).toBe(401)

    const verifyWrongToken = await callApp({
      url: '/api/admin/verify',
      headers: { authorization: 'Bearer wrong-token' },
    })
    expect(verifyWrongToken.status).toBe(401)

    const verifyResponse = await callApp({
      url: '/api/admin/verify',
      headers: { authorization: 'Bearer admin-token' },
    })
    expect(verifyResponse.status).toBe(200)
    expect(verifyResponse.json).toEqual({ ok: true })

    const uiUnauthorized = await callApp({ url: '/api/admin/ui' })
    expect(uiUnauthorized.status).toBe(401)

    const uiResponse = await callApp({
      url: '/api/admin/ui',
      headers: { authorization: 'Bearer admin-token' },
    })
    expect(uiResponse.status).toBe(200)
    expect(uiResponse.headers['Content-Type']).toContain('text/html')
    expect(uiResponse.text).toContain('id="channelForm"')
    expect(uiResponse.text).toContain('id="createForm"')
    expect(uiResponse.text).toContain('id="logsTable"')
    expect(uiResponse.text).toContain('退出 / 重新登录')
    expect(uiResponse.text).toContain('/api/admin/upstream-channels')
    expect(uiResponse.text).toContain('/api/admin/managed-keys')
    expect(uiResponse.text).toContain('/api/admin/request-logs')
  })

  it('ships admin UI refresh wiring that uses the session token and ignores stale refreshes', async () => {
    const uiResponse = await callApp({
      url: '/api/admin/ui',
      headers: { authorization: 'Bearer admin-token' },
    })

    expect(uiResponse.status).toBe(200)
    expect(uiResponse.text).toContain('let refreshRunId = 0')
    expect(uiResponse.text).toContain('const runId = ++refreshRunId')
    expect(uiResponse.text).toContain('if (runId !== refreshRunId || !gate) return false')
    expect(uiResponse.text).toContain("api('/api/admin/upstream-channels')")
    expect(uiResponse.text).toContain('const tbody = renderTableShell(channelsTable')
    expect(uiResponse.text).toContain('const cells = createCells(tr, 8)')
    expect(uiResponse.text).toContain("channelsTable.className = 'channels-table'")
    expect(uiResponse.text).toContain("name.className = 'channel-list-control'")
    expect(uiResponse.text).toContain("apiKey.className = 'channel-list-control'")
    expect(uiResponse.text).toContain("cells[7].className = 'sticky-actions actions-cell'")
    expect(uiResponse.text).toContain("actionRow.className = 'action-row'")
    expect(uiResponse.text).toContain("removeButton.textContent = '删除'")
    expect(uiResponse.text).toContain("if (!window.confirm('确认删除/停用上游渠道「' + (channel.name || channel.id) + '」？")
    expect(uiResponse.text).toContain("api('/api/admin/upstream-channels/' + channel.id, { method: 'DELETE' })")
    expect(uiResponse.text).toContain("setNotice(channelResult, '渠道已删除/停用，列表已刷新')")
    expect(uiResponse.text).toContain("copy.textContent = '复制 Key'")
    expect(uiResponse.text).toContain('copy.disabled = !key.secretAvailable')
    expect(uiResponse.text).toContain("copy.title = '旧版本创建的托管 Key 未保存可复制明文，请重新创建'")
    expect(uiResponse.text).toContain("api('/api/admin/managed-keys/' + key.id + '/secret')")
    expect(uiResponse.text).toContain('navigator.clipboard')
    const deleteHandlerIndex = uiResponse.text.indexOf('removeButton.onclick = () => {')
    const deleteConfirmIndex = uiResponse.text.indexOf('if (!window.confirm(', deleteHandlerIndex)
    const deleteCallIndex = uiResponse.text.indexOf("api('/api/admin/upstream-channels/' + channel.id, { method: 'DELETE' })", deleteHandlerIndex)
    expect(deleteHandlerIndex).toBeGreaterThanOrEqual(0)
    expect(deleteConfirmIndex).toBeGreaterThan(deleteHandlerIndex)
    expect(deleteCallIndex).toBeGreaterThan(deleteConfirmIndex)
    expect(uiResponse.text.slice(deleteConfirmIndex, deleteCallIndex)).toContain(') return')
    expect(uiResponse.text).not.toContain('removeButton.onclick = () => runAdminAction')
    expect(uiResponse.text).toContain('function formToObject(form)')
    expect(uiResponse.text).toContain("form.querySelector('[name=\"' + name + '\"]')")
    expect(uiResponse.text).toContain('function isNodeConnected(node)')
    expect(uiResponse.text).toContain('renderChannels(nextChannels)')
    expect(uiResponse.text).toContain('渠道创建成功，列表已刷新')
    expect(uiResponse.text).toContain('暂无上游渠道，请先创建并启用渠道。')
    expect(uiResponse.text).not.toContain('Object.fromEntries')
    expect(uiResponse.text).not.toContain('FormData')
    expect(uiResponse.text).not.toContain('channelsTable.innerHTML')
    expect(uiResponse.text).not.toContain('keysTable.innerHTML')
    expect(uiResponse.text).not.toContain('logsTable.innerHTML')
    expect(uiResponse.text).not.toContain('.append(')
    expect(uiResponse.text).not.toContain('.remove()')

    const pageResponse = await callApp({ url: '/admin' })
    expect(pageResponse.text).toContain("sessionStorage.setItem(ADMIN_SESSION_TOKEN_KEY, value)")
    expect(pageResponse.text).toContain('function withCacheBuster(path)')
    expect(pageResponse.text).toContain("const requestPath = method === 'GET' ? withCacheBuster(path) : path")
    expect(pageResponse.text).toContain("'Cache-Control': 'no-cache'")
    expect(pageResponse.text).toContain("Pragma: 'no-cache'")
    expect(pageResponse.text).toContain("fetch(withCacheBuster('/api/admin/ui')")
    expect(pageResponse.text).toContain('replaceChildrenCompat(adminView, fragment)')
    expect(pageResponse.text).toContain('controller.bind(window.__gptImageAdminGate)')
    expect(pageResponse.text).toContain('await adminController.refresh()')
    expect(pageResponse.text).toContain('.channels-table { min-width: 1120px; table-layout: fixed; }')
    expect(pageResponse.text).toContain('.channel-list-control { box-sizing: border-box; width: 100%; min-width: 0; height: 38px; }')
    expect(pageResponse.text).toContain('.action-row { display: flex; flex-wrap: nowrap; gap: 8px; align-items: center; }')
    expect(pageResponse.text).toContain('.sticky-actions { position: sticky; right: 0;')
    expect(pageResponse.text).not.toContain('template.content')
    expect(pageResponse.text).not.toContain('adminView.replaceChildren(')
    expect(pageResponse.text).not.toContain('adminView.innerHTML =')
  })

  it('protects admin APIs and never returns raw upstream keys in channel/key responses', async () => {
    const unauthorized = await callApp({ url: '/api/admin/upstream-channels' })
    expect(unauthorized.status).toBe(401)

    const channelResponse = await createChannel()
    expect(channelResponse.status).toBe(201)
    expect(channelResponse.json.upstreamApiKey).toBeUndefined()
    expect(channelResponse.json.upstreamApiKeyMasked).toBe('sk-***dmin')
    expect(channelResponse.text).not.toContain('sk-secret-admin')

    const listChannelsResponse = await callApp({
      url: '/api/admin/upstream-channels',
      headers: { authorization: 'Bearer admin-token' },
    })
    expect(listChannelsResponse.json).toHaveLength(1)
    expect(listChannelsResponse.text).not.toContain('sk-secret-admin')

    const patchChannelResponse = await callApp({
      method: 'PATCH',
      url: `/api/admin/upstream-channels/${channelResponse.json.id}`,
      headers: adminHeaders(),
      body: JSON.stringify({ defaultModel: 'gpt-image-3' }),
    })
    expect(patchChannelResponse.status).toBe(200)
    expect(patchChannelResponse.json.defaultModel).toBe('gpt-image-3')
    expect(patchChannelResponse.text).not.toContain('sk-secret-admin')

    const createKeyResponse = await createManagedKey(channelResponse.json.id)
    expect(createKeyResponse.status).toBe(201)
    expect(createKeyResponse.json.managedKey).toMatch(/^mgk_/)
    expect(createKeyResponse.json.channelName).toBe('primary channel')
    expect(createKeyResponse.json.secretAvailable).toBe(true)
    expect(createKeyResponse.json.upstreamApiKeyMasked).toBeUndefined()
    expect(createKeyResponse.text).not.toContain('sk-secret-admin')
    expect(createKeyResponse.text).not.toContain('sk-***dmin')
    expect(createKeyResponse.text).not.toContain('https://api.example.com')

    const listKeysResponse = await callApp({
      url: '/api/admin/managed-keys',
      headers: { authorization: 'Bearer admin-token' },
    })
    expect(listKeysResponse.json).toHaveLength(1)
    expect(listKeysResponse.json[0].channelName).toBe('primary channel')
    expect(listKeysResponse.json[0].secretAvailable).toBe(true)
    expect(listKeysResponse.text).not.toContain('sk-secret-admin')
    expect(listKeysResponse.text).not.toContain('sk-***dmin')
    expect(listKeysResponse.text).not.toContain('https://api.example.com')
  })

  it('persists upstream channels created through admin POST and returns them from GET', async () => {
    const channelResponse = await createChannel({
      name: 'round-trip channel',
      upstreamApiUrl: 'https://round-trip.example.com/v1',
      upstreamApiKey: 'sk-round-trip-secret',
      defaultModel: 'gpt-image-round-trip',
    })
    expect(channelResponse.status).toBe(201)
    expect(channelResponse.json.id).toMatch(/^uch_/)
    expect(channelResponse.json.name).toBe('round-trip channel')
    expect(channelResponse.text).not.toContain('sk-round-trip-secret')

    const storedChannel = db.selectOne(
      'SELECT id, name, upstream_api_url, upstream_api_key, default_model FROM upstream_channels WHERE id = ?',
      [channelResponse.json.id],
    )
    expect(storedChannel).toMatchObject({
      id: channelResponse.json.id,
      name: 'round-trip channel',
      upstream_api_url: 'https://round-trip.example.com/v1',
      upstream_api_key: 'sk-round-trip-secret',
      default_model: 'gpt-image-round-trip',
    })

    const listChannelsResponse = await callApp({
      url: '/api/admin/upstream-channels',
      headers: { authorization: 'Bearer admin-token' },
    })
    expect(listChannelsResponse.status).toBe(200)
    expect(listChannelsResponse.json).toHaveLength(1)
    expect(listChannelsResponse.json[0]).toMatchObject({
      id: channelResponse.json.id,
      name: 'round-trip channel',
      upstreamApiUrl: 'https://round-trip.example.com/v1',
      upstreamApiKeyMasked: 'sk-***cret',
      defaultModel: 'gpt-image-round-trip',
      enabled: true,
    })
    expect(listChannelsResponse.text).not.toContain('sk-round-trip-secret')
  })

  it('rejects upstream config fields in managed key create payloads', async () => {
    const channelResponse = await createChannel({ upstreamApiKey: 'sk-contract-secret' })
    const response = await createManagedKey(channelResponse.json.id, {
      upstreamApiKey: 'sk-legacy-payload',
      upstreamApiUrl: 'https://legacy.example.com/v1',
      apiMode: 'responses',
      codexCli: false,
    })

    expect(response.status).toBe(400)
    expect(response.json.error.code).toBe('invalid_request')
    expect(response.json.error.message).toContain('不能提交上游配置字段')
    expect(response.text).not.toContain('sk-legacy-payload')
    expect(response.text).not.toContain('sk-contract-secret')
  })

  it('supports admin quota updates and soft-disable', async () => {
    const channelResponse = await createChannel({ upstreamApiKey: 'sk-editable-secret' })
    const createResponse = await createManagedKey(channelResponse.json.id, { quotaTotal: 3 })
    const id = createResponse.json.id

    const patchResponse = await callApp({
      method: 'PATCH',
      url: `/api/admin/managed-keys/${id}`,
      headers: adminHeaders(),
      body: JSON.stringify({ quotaTotal: 7, quotaRemaining: 7, enabled: true }),
    })
    expect(patchResponse.status).toBe(200)
    expect(patchResponse.json.quotaTotal).toBe(7)
    expect(patchResponse.json.quotaRemaining).toBe(7)
    expect(patchResponse.text).not.toContain('sk-editable-secret')

    const overflowQuotaResponse = await callApp({
      method: 'PATCH',
      url: `/api/admin/managed-keys/${id}`,
      headers: adminHeaders(),
      body: JSON.stringify({ quotaRemaining: 999 }),
    })
    expect(overflowQuotaResponse.status).toBe(200)
    expect(overflowQuotaResponse.json.quotaRemaining).toBe(7)

    const deleteResponse = await callApp({
      method: 'DELETE',
      url: `/api/admin/managed-keys/${id}`,
      headers: { authorization: 'Bearer admin-token' },
    })
    expect(deleteResponse.status).toBe(200)
    expect(deleteResponse.json.enabled).toBe(false)

    const disableChannelResponse = await callApp({
      method: 'DELETE',
      url: `/api/admin/upstream-channels/${channelResponse.json.id}`,
      headers: { authorization: 'Bearer admin-token' },
    })
    expect(disableChannelResponse.status).toBe(200)
    expect(disableChannelResponse.json.enabled).toBe(false)
  })

  it('returns clear 400 errors for invalid admin JSON bodies', async () => {
    const createResponse = await callApp({
      method: 'POST',
      url: '/api/admin/managed-keys',
      headers: adminHeaders(),
    })

    expect(createResponse.status).toBe(400)
    expect(createResponse.json.error.code).toBe('invalid_request')

    const channelResponse = await createChannel({ upstreamApiKey: 'sk-patch-target' })
    const created = await createManagedKey(channelResponse.json.id)

    const patchResponse = await callApp({
      method: 'PATCH',
      url: `/api/admin/managed-keys/${created.json.id}`,
      headers: adminHeaders(),
      body: '[]',
    })

    expect(patchResponse.status).toBe(400)
    expect(patchResponse.json.error.code).toBe('invalid_request')

    const invalidChannelResponse = await callApp({
      method: 'PATCH',
      url: `/api/admin/upstream-channels/${channelResponse.json.id}`,
      headers: adminHeaders(),
      body: JSON.stringify({ apiMode: 'invalid' }),
    })
    expect(invalidChannelResponse.status).toBe(400)
    expect(invalidChannelResponse.json.error.code).toBe('invalid_request')
  })

  it('does not serve files outside the configured static directory', async () => {
    const siblingDir = `${tempDir}-evil`
    fs.mkdirSync(siblingDir)
    fs.writeFileSync(path.join(siblingDir, 'secret.txt'), 'secret')

    try {
      const response = await callApp({
        url: `/..%2f${path.basename(siblingDir)}/secret.txt`,
      })

      expect(response.status).toBe(403)
      expect(response.text).not.toContain('secret')
    } finally {
      fs.rmSync(siblingDir, { recursive: true, force: true })
    }
  })

  it('returns clear errors for malformed URL encoding', async () => {
    const response = await callApp({ url: '/%E0%A4%A' })

    expect(response.status).toBe(400)
    expect(response.json.error.code).toBe('invalid_request')
  })

  it('serves managed generation through the key channel without returning upstream secrets or logging prompts/images', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      data: [{ b64_json: 'aW1hZ2U=' }],
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }))

    const channelResponse = await createChannel({ upstreamApiKey: 'sk-managed-secret' })
    const createResponse = await createManagedKey(channelResponse.json.id, { quotaTotal: 2 })

    const generateResponse = await callApp({
      method: 'POST',
      url: '/api/managed/generate',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        managedKey: createResponse.json.managedKey,
        prompt: 'sensitive prompt should not be logged',
        params: { n: 1, output_format: 'png' },
        inputImageDataUrls: ['data:image/png;base64,aW5wdXQ='],
        maskDataUrl: 'data:image/png;base64,bWFzaw==',
      }),
    })
    expect(generateResponse.status).toBe(200)
    expect(generateResponse.json.images).toEqual(['data:image/png;base64,aW1hZ2U='])
    expect(generateResponse.json.quotaRemaining).toBe(1)
    expect(generateResponse.text).not.toContain('sk-managed-secret')
    expect(generateResponse.text).not.toContain('https://api.example.com')

    const logsResponse = await callApp({
      url: '/api/admin/request-logs',
      headers: { authorization: 'Bearer admin-token' },
    })
    expect(logsResponse.status).toBe(200)
    expect(logsResponse.json[0].status).toBe('success')
    expect(logsResponse.json[0].upstreamChannelName).toBe('primary channel')
    expect(logsResponse.text).not.toContain('sensitive prompt')
    expect(logsResponse.text).not.toContain('data:image')
    expect(logsResponse.text).not.toContain('sk-managed-secret')
  })

  it('returns current managed key quota without exposing upstream secrets', async () => {
    const channelResponse = await createChannel({ upstreamApiKey: 'sk-quota-secret' })
    const createResponse = await createManagedKey(channelResponse.json.id, { quotaTotal: 4 })

    const quotaResponse = await callApp({
      method: 'POST',
      url: '/api/managed/quota',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ managedKey: createResponse.json.managedKey }),
    })

    expect(quotaResponse.status).toBe(200)
    expect(quotaResponse.json).toMatchObject({
      name: 'managed key',
      channelName: 'primary channel',
      model: 'gpt-image-2',
      apiMode: 'images',
      quotaRemaining: 4,
      quotaTotal: 4,
      enabled: true,
      channelEnabled: true,
    })
    expect(quotaResponse.text).not.toContain('sk-quota-secret')
    expect(quotaResponse.text).not.toContain('https://api.example.com')

    const invalidQuotaResponse = await callApp({
      method: 'POST',
      url: '/api/managed/quota',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ managedKey: 'mgk_invalid' }),
    })

    expect(invalidQuotaResponse.status).toBe(401)
    expect(invalidQuotaResponse.json.error.code).toBe('invalid_managed_key')
  })

  it('runs custom image jobs through the same-origin backend and exposes polling endpoints', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      data: [{ b64_json: 'aW1hZ2U=' }],
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }))

    const createJobResponse = await callApp({
      method: 'POST',
      url: '/api/jobs/image',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        generationMode: 'custom',
        apiKey: 'sk-custom-secret',
        baseUrl: 'https://newapi.unrecycle.me',
        model: 'gpt-image-2',
        apiMode: 'images',
        codexCli: true,
        timeoutSeconds: 300,
        prompt: 'custom prompt',
        params: { n: 1, output_format: 'png' },
        inputImageDataUrls: ['data:image/png;base64,aW5wdXQ='],
        maskDataUrl: null,
      }),
    })

    expect(createJobResponse.status).toBe(202)
    expect(createJobResponse.json.jobId).toMatch(/^job_/)
    expect(createJobResponse.json.jobSecret).toBeTruthy()
    expect(createJobResponse.text).not.toContain('sk-custom-secret')
    expect(createJobResponse.text).not.toContain('https://newapi.unrecycle.me')

    const jobPath = `/api/jobs/${createJobResponse.json.jobId}?secret=${encodeURIComponent(createJobResponse.json.jobSecret)}`
    const statusResponse = await waitFor(async () => {
      const response = await callApp({ url: jobPath })
      return response.json?.status === 'done' ? response : null
    })

    expect(statusResponse.status).toBe(200)
    expect(statusResponse.json.status).toBe('done')
    expect(statusResponse.json.error).toBeNull()

    const resultResponse = await callApp({
      url: `/api/jobs/${createJobResponse.json.jobId}/result?secret=${encodeURIComponent(createJobResponse.json.jobSecret)}`,
    })
    expect(resultResponse.status).toBe(200)
    expect(resultResponse.json.images).toEqual(['data:image/png;base64,aW1hZ2U='])
    expect(resultResponse.text).not.toContain('sk-custom-secret')
  })

  it('keeps completed image jobs available after app recreation', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      data: [{ b64_json: 'cGVyc2lzdGVk' }],
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }))

    const createJobResponse = await callApp({
      method: 'POST',
      url: '/api/jobs/image',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        generationMode: 'custom',
        apiKey: 'sk-custom-secret',
        baseUrl: 'https://newapi.unrecycle.me',
        model: 'gpt-image-2',
        apiMode: 'images',
        codexCli: true,
        timeoutSeconds: 300,
        prompt: 'persisted prompt',
        params: { n: 1, output_format: 'png' },
        inputImageDataUrls: [],
        maskDataUrl: null,
      }),
    })

    const jobPath = `/api/jobs/${createJobResponse.json.jobId}?secret=${encodeURIComponent(createJobResponse.json.jobSecret)}`
    await waitFor(async () => {
      const response = await callApp({ url: jobPath })
      return response.json?.status === 'done' ? response : null
    })

    db.close()
    db = await openManagedDatabase({
      dbPath: path.join(tempDir, 'app.db'),
      encryptionSecret: 'test-admin-secret',
    })
    app = createApp({
      db,
      distDir: tempDir,
      adminToken: 'admin-token',
      env: { ENABLE_API_PROXY: 'false', API_URL: 'https://api.example.com/v1', DATA_DIR: tempDir },
    })

    const statusResponse = await callApp({ url: jobPath })
    const resultResponse = await callApp({
      url: `/api/jobs/${createJobResponse.json.jobId}/result?secret=${encodeURIComponent(createJobResponse.json.jobSecret)}`,
    })
    expect(statusResponse.status).toBe(200)
    expect(statusResponse.json.status).toBe('done')
    expect(resultResponse.status).toBe(200)
    expect(resultResponse.json.images).toEqual(['data:image/png;base64,cGVyc2lzdGVk'])
  })

  it('returns managed key plaintext for newly created keys and rejects legacy keys without stored secret', async () => {
    const channelResponse = await createChannel({ upstreamApiKey: 'sk-copy-secret' })
    const createResponse = await createManagedKey(channelResponse.json.id, { quotaTotal: 4 })

    const secretResponse = await callApp({
      url: `/api/admin/managed-keys/${createResponse.json.id}/secret`,
      headers: { authorization: 'Bearer admin-token' },
    })

    expect(secretResponse.status).toBe(200)
    expect(secretResponse.json).toMatchObject({
      id: createResponse.json.id,
      name: 'managed key',
      managedKey: createResponse.json.managedKey,
    })
    expect(secretResponse.text).not.toContain('sk-copy-secret')

    const legacyChannelResponse = await createChannel({ name: 'legacy channel', upstreamApiKey: 'sk-legacy-admin' })
    const legacyResponse = await callApp({
      method: 'POST',
      url: '/api/admin/managed-keys',
      headers: adminHeaders(),
      body: JSON.stringify({
        name: 'legacy plain secret test',
        quotaTotal: 2,
        channelId: legacyChannelResponse.json.id,
        model: 'gpt-image-2',
      }),
    })
    db.db.run('UPDATE managed_keys SET encrypted_secret = NULL WHERE id = ?', [legacyResponse.json.id])

    const unavailableSecretResponse = await callApp({
      url: `/api/admin/managed-keys/${legacyResponse.json.id}/secret`,
      headers: { authorization: 'Bearer admin-token' },
    })

    expect(unavailableSecretResponse.status).toBe(409)
    expect(unavailableSecretResponse.json.error.code).toBe('managed_key_secret_unavailable')

    const keysResponse = await callApp({
      url: '/api/admin/managed-keys',
      headers: { authorization: 'Bearer admin-token' },
    })
    const legacyKey = keysResponse.json.find((item) => item.id === legacyResponse.json.id)
    expect(legacyKey.secretAvailable).toBe(false)
  })

  it('proxies allowed API paths without duplicating /v1 in Docker runtime mode', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"ok":true}', {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }))
    app = createApp({
      db,
      distDir: tempDir,
      adminToken: 'admin-token',
      env: { ENABLE_API_PROXY: 'true', API_URL: 'https://api.example.com/v1' },
    })

    const response = await callApp({
      method: 'POST',
      url: '/api-proxy/v1/images/generations',
      headers: {
        authorization: 'Bearer sk-client-secret',
        'content-type': 'application/json',
      },
      body: '{"model":"x"}',
    })

    expect(response.status).toBe(200)
    expect(response.text).toBe('{"ok":true}')
    expect(fetchMock).toHaveBeenCalledWith('https://api.example.com/v1/images/generations', expect.objectContaining({
      method: 'POST',
    }))
  })

  it('uses the client-specified proxy API URL and strips browser-only forwarding headers', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"ok":true}', {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }))
    app = createApp({
      db,
      distDir: tempDir,
      adminToken: 'admin-token',
      env: { ENABLE_API_PROXY: 'true', API_URL: 'https://api.example.com/v1' },
    })

    const response = await callApp({
      method: 'POST',
      url: '/api-proxy/images/edits',
      headers: {
        authorization: 'Bearer sk-client-secret',
        'content-type': 'multipart/form-data; boundary=test',
        origin: 'http://127.0.0.1:8081',
        referer: 'http://127.0.0.1:8081/',
        'x-api-base-url': 'https://newapi.unrecycle.me',
      },
      body: '--test--',
    })

    expect(response.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledWith('https://newapi.unrecycle.me/v1/images/edits', expect.objectContaining({
      method: 'POST',
    }))

    const fetchOptions = fetchMock.mock.calls[0][1]
    expect(fetchOptions?.headers).toMatchObject({
      authorization: 'Bearer sk-client-secret',
      'content-type': 'multipart/form-data; boundary=test',
    })
    expect(fetchOptions?.headers.origin).toBeUndefined()
    expect(fetchOptions?.headers.referer).toBeUndefined()
    expect(fetchOptions?.headers['x-api-base-url']).toBeUndefined()
  })
})
