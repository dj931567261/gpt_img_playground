import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import initSqlJs from 'sql.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openManagedDatabase } from './database.js'
import { generateManagedImage } from './managedService.js'
import { getKeyPrefix, hashManagedKey, nowIso } from './utils.js'

let tempDir
let db

async function createDb() {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gpt-img-managed-'))
  db = await openManagedDatabase({ dbPath: path.join(tempDir, 'app.db') })
  return db
}

function createChannel(overrides = {}) {
  return db.createUpstreamChannel({
    name: 'primary channel',
    upstreamApiUrl: 'https://api.example.com/v1',
    upstreamApiKey: 'sk-secret-upstream',
    apiMode: 'images',
    codexCli: false,
    defaultModel: 'gpt-image-2',
    ...overrides,
  })
}

function createKey(overrides = {}) {
  const channel = overrides.channelId ? null : createChannel(overrides.channel || {})
  return db.createManagedKey({
    name: 'demo',
    quotaTotal: 2,
    channelId: overrides.channelId || channel.id,
    model: 'gpt-image-2',
    ...overrides,
  })
}

async function writeLegacyDb(dbPath, managedKey) {
  const SQL = await initSqlJs()
  const legacyDb = new SQL.Database()
  legacyDb.run(`
    CREATE TABLE managed_keys (
      id TEXT PRIMARY KEY,
      name TEXT,
      key_hash TEXT NOT NULL UNIQUE,
      key_prefix TEXT NOT NULL,
      upstream_api_url TEXT NOT NULL,
      upstream_api_key TEXT NOT NULL,
      model TEXT NOT NULL,
      api_mode TEXT NOT NULL CHECK (api_mode IN ('images', 'responses')),
      codex_cli INTEGER NOT NULL DEFAULT 1,
      quota_total INTEGER NOT NULL,
      quota_remaining INTEGER NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      last_used_at TEXT
    );

    CREATE TABLE managed_request_logs (
      id TEXT PRIMARY KEY,
      managed_key_id TEXT,
      key_prefix TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('success', 'error')),
      image_count_requested INTEGER NOT NULL,
      image_count_returned INTEGER NOT NULL DEFAULT 0,
      quota_cost INTEGER NOT NULL,
      quota_refunded INTEGER NOT NULL DEFAULT 0,
      api_mode TEXT,
      model TEXT,
      error_code TEXT,
      error_message TEXT,
      duration_ms INTEGER,
      created_at TEXT NOT NULL
    );
  `)
  const now = nowIso()
  legacyDb.run(
    `INSERT INTO managed_keys (
      id, name, key_hash, key_prefix, upstream_api_url, upstream_api_key, model,
      api_mode, codex_cli, quota_total, quota_remaining, enabled, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    [
      'legacy-key-id',
      'legacy key',
      hashManagedKey(managedKey),
      getKeyPrefix(managedKey),
      'https://legacy.example.com/v1',
      'sk-legacy-secret',
      'gpt-image-legacy',
      'images',
      0,
      1,
      1,
      now,
      now,
    ],
  )
  fs.writeFileSync(dbPath, Buffer.from(legacyDb.export()), { mode: 0o600 })
  legacyDb.close()
}

describe('managed generation service', () => {
  beforeEach(async () => {
    await createDb()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    db?.close()
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true })
  })

  it('creates upstream channels and managed keys without returning raw upstream keys', () => {
    const channel = createChannel()

    expect(channel.upstreamApiKey).toBeUndefined()
    expect(channel.upstreamApiKeyMasked).toBe('sk-***ream')

    const created = createKey({ channelId: channel.id })
    expect(created.managedKey).toMatch(/^mgk_/)
    expect(created.keyPrefix).toMatch(/^mgk_/)
    expect(created.channelId).toBe(channel.id)
    expect(created.channelName).toBe('全部启用渠道轮询（1 个）')
    expect(created.availableChannelCount).toBe(1)
    expect(created.upstreamApiKey).toBeUndefined()
    expect(created.upstreamApiKeyMasked).toBeUndefined()
    expect(created.upstreamApiUrl).toBeUndefined()

    const channels = db.listUpstreamChannels()
    const keys = db.listManagedKeys()
    expect(channels).toHaveLength(1)
    expect(keys).toHaveLength(1)
    expect(JSON.stringify(channels)).not.toContain('sk-secret-upstream')
    expect(JSON.stringify(keys)).not.toContain('sk-secret-upstream')
    expect(JSON.stringify(keys)).not.toContain('sk-***ream')
    expect(JSON.stringify(keys)).not.toContain('https://api.example.com')
  })

  it('rejects upstream config fields on managed key create/update', () => {
    const channel = createChannel()

    expect(() => db.createManagedKey({
      name: 'legacy payload',
      quotaTotal: 1,
      channelId: channel.id,
      model: 'gpt-image-2',
      upstreamApiKey: 'sk-should-not-be-accepted',
    })).toThrow(/不能提交上游配置字段/)

    const created = createKey({ channelId: channel.id })
    expect(() => db.updateManagedKey(created.id, {
      upstreamApiUrl: 'https://should-not-pass.example.com/v1',
    })).toThrow(/不能提交上游配置字段/)
    expect(() => db.updateManagedKey(created.id, {
      apiMode: 'images',
    })).toThrow(/不能提交上游配置字段/)
  })

  it('uses matching enabled channels for upstream calls and refunds partial success without logging secrets', async () => {
    const channel = createChannel()
    const created = createKey({ channelId: channel.id, quotaTotal: 2 })
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      data: [{ b64_json: 'aW1hZ2U=' }],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }))

    const result = await generateManagedImage(db, {
      managedKey: created.managedKey,
      prompt: 'sensitive full prompt should not be logged',
      params: { n: 2, size: 'auto', quality: 'auto', output_format: 'png', moderation: 'auto' },
      inputImageDataUrls: [],
      maskDataUrl: null,
    })

    expect(fetchMock).toHaveBeenCalledWith('https://api.example.com/v1/images/generations', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer sk-secret-upstream' }),
    }))
    expect(result.images).toEqual(['data:image/png;base64,aW1hZ2U='])
    expect(result.quotaRemaining).toBe(1)

    const [key] = db.listManagedKeys()
    expect(key.quotaRemaining).toBe(1)
    expect(key.channelName).toBe('全部启用渠道轮询（1 个）')

    const [log] = db.listRequestLogs()
    expect(log.status).toBe('success')
    expect(log.upstreamChannelId).toBe(channel.id)
    expect(log.upstreamChannelName).toBe('primary channel')
    expect(log.imageCountRequested).toBe(2)
    expect(log.imageCountReturned).toBe(1)
    expect(log.quotaCost).toBe(2)
    expect(log.quotaRefunded).toBe(1)
    expect(JSON.stringify(log)).not.toContain('sensitive full prompt')
    expect(JSON.stringify(log)).not.toContain('data:image')
    expect(JSON.stringify(log)).not.toContain('sk-secret-upstream')
  })

  it('falls back to the next matching enabled channel when the first one fails', async () => {
    const primaryChannel = createChannel({
      name: 'primary channel',
      upstreamApiUrl: 'https://first.example.com/v1',
      upstreamApiKey: 'sk-first-secret',
    })
    const backupChannel = createChannel({
      name: 'backup channel',
      upstreamApiUrl: 'https://second.example.com/v1',
      upstreamApiKey: 'sk-second-secret',
    })
    const created = createKey({ channelId: primaryChannel.id, quotaTotal: 1 })
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({
        error: { message: 'temporary upstream failure' },
      }), { status: 500, statusText: 'Server Error', headers: { 'Content-Type': 'application/json' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        data: [{ b64_json: 'YmFja3Vw' }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }))

    const result = await generateManagedImage(db, {
      managedKey: created.managedKey,
      prompt: 'fallback prompt',
      params: { n: 1, output_format: 'png' },
    })

    expect(result.images).toEqual(['data:image/png;base64,YmFja3Vw'])
    expect(fetchMock).toHaveBeenNthCalledWith(1, 'https://first.example.com/v1/images/generations', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer sk-first-secret' }),
    }))
    expect(fetchMock).toHaveBeenNthCalledWith(2, 'https://second.example.com/v1/images/generations', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer sk-second-secret' }),
    }))

    const [log] = db.listRequestLogs()
    expect(log.status).toBe('success')
    expect(log.upstreamChannelId).toBe(backupChannel.id)
    expect(log.upstreamChannelName).toBe('backup channel')
  })

  it('tries higher weight channels before lower weight channels', async () => {
    const lowChannel = createChannel({
      name: 'low weight channel',
      upstreamApiUrl: 'https://low.example.com/v1',
      upstreamApiKey: 'sk-low-secret',
      weight: 1,
    })
    const highChannel = createChannel({
      name: 'high weight channel',
      upstreamApiUrl: 'https://high.example.com/v1',
      upstreamApiKey: 'sk-high-secret',
      weight: 10,
    })
    const created = createKey({ channelId: lowChannel.id, quotaTotal: 1 })
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      data: [{ b64_json: 'aW1hZ2U=' }],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }))

    const result = await generateManagedImage(db, {
      managedKey: created.managedKey,
      prompt: 'weighted prompt',
      params: { n: 1, output_format: 'png' },
    })

    expect(result.images).toEqual(['data:image/png;base64,aW1hZ2U='])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith('https://high.example.com/v1/images/generations', expect.any(Object))

    const [log] = db.listRequestLogs()
    expect(log.upstreamChannelId).toBe(highChannel.id)
    expect(log.upstreamChannelName).toBe('high weight channel')
  })

  it('refunds quota and strips upstream response details from request logs', async () => {
    const created = createKey({ quotaTotal: 1 })
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      error: { message: 'bad key sk-secret-upstream for prompt unique-sensitive and data:image/png;base64,aW5wdXQ=' },
    }), { status: 500, statusText: 'Server Error', headers: { 'Content-Type': 'application/json' } }))

    await expect(generateManagedImage(db, {
      managedKey: created.managedKey,
      prompt: 'unique-sensitive-prompt with more text',
      params: { n: 1, size: 'auto', quality: 'auto', output_format: 'png', moderation: 'auto' },
      inputImageDataUrls: ['data:image/png;base64,aW5wdXQ='],
      maskDataUrl: 'data:image/png;base64,bWFzaw==',
    })).rejects.toMatchObject({ code: 'upstream_error' })

    const [key] = db.listManagedKeys()
    expect(key.quotaRemaining).toBe(1)

    const [log] = db.listRequestLogs()
    expect(log.status).toBe('error')
    expect(log.quotaRefunded).toBe(1)
    expect(log.errorMessage).toContain('HTTP 500')
    expect(log.errorMessage).not.toContain('sk-secret-upstream')
    expect(log.errorMessage).not.toContain('unique-sensitive')
    expect(log.errorMessage).not.toContain('data:image')
  })

  it('summarizes HTML upstream error pages without leaking markup', async () => {
    const subapi = createChannel({
      name: 'subapi',
      upstreamApiUrl: 'https://subapi.example.com/v1',
      upstreamApiKey: 'sk-subapi-secret',
    })
    createChannel({
      name: 'otherLLm',
      upstreamApiUrl: 'https://other.example.com/v1',
      upstreamApiKey: 'sk-other-secret',
    })
    createChannel({
      name: 'cpaUS',
      upstreamApiUrl: 'https://cpa.example.com/v1',
      upstreamApiKey: 'sk-cpa-secret',
    })
    const created = createKey({ channelId: subapi.id, quotaTotal: 1 })
    const html = '<!--[if lt IE 7]> <html class="no-js ie6 oldie" lang="en-US"> <![endif]--><body>cloudflare</body>'
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(html, { status: 504, statusText: 'Gateway Timeout' }))
      .mockResolvedValueOnce(new Response(html, { status: 524, statusText: '<none>' }))
      .mockResolvedValueOnce(new Response('rate limit', { status: 429, statusText: 'Too Many Requests' }))

    let thrown
    try {
      await generateManagedImage(db, {
        managedKey: created.managedKey,
        prompt: 'prompt',
        params: { n: 1, output_format: 'png' },
      })
    } catch (error) {
      thrown = error
    }

    expect(thrown).toMatchObject({ code: 'upstream_error' })
    expect(thrown.publicMessage).toBe('图片生成暂时失败。系统已尝试所有可用渠道，请稍后重试；如果连续失败，可以调整提示词、图片尺寸或参考图后再试。')
    expect(thrown.message).toContain('- subapi: 上游 API 返回错误（HTTP 504 Gateway Timeout，上游网关超时）')
    expect(thrown.message).toContain('- otherLLm: 上游 API 返回错误（HTTP 524，Cloudflare 处理超时）')
    expect(thrown.message).toContain('- cpaUS: 上游 API 返回错误（HTTP 429 Too Many Requests，上游限流或额度不足）')
    expect(thrown.message).not.toContain('<html')
    expect(thrown.message).not.toContain('<!--[if')
    expect(thrown.message).not.toContain('<none>')

    const [log] = db.listRequestLogs()
    expect(log.errorMessage).toContain('已尝试 3 个启用渠道，均失败')
    expect(log.errorMessage).toContain('- subapi: 上游 API 返回错误（HTTP 504 Gateway Timeout，上游网关超时）')
    expect(log.errorMessage).not.toContain('<html')
    expect(log.errorMessage).not.toContain('<!--[if')
    expect(log.errorMessage).not.toContain('<none>')
  })

  it('redacts upstream URLs from fetch failure errors and logs', async () => {
    const created = createKey({
      channel: {
        upstreamApiUrl: 'https://private-upstream.example.com/v1',
      },
      quotaTotal: 1,
    })
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error(
      'Failed to fetch https://private-upstream.example.com/v1/images/generations with sk-secret-upstream',
    ))

    await expect(generateManagedImage(db, {
      managedKey: created.managedKey,
      prompt: 'prompt',
      params: { n: 1, output_format: 'png' },
    })).rejects.toMatchObject({
      code: 'upstream_error',
      message: expect.not.stringContaining('private-upstream.example.com'),
    })

    const [log] = db.listRequestLogs()
    expect(log.errorMessage).not.toContain('private-upstream.example.com')
    expect(log.errorMessage).not.toContain('sk-secret-upstream')
  })

  it('surfaces HTTPS/TLS handshake failures with actionable diagnostics', async () => {
    const created = createKey({
      channel: {
        upstreamApiUrl: 'https://tls-upstream.example.com/v1',
      },
      quotaTotal: 1,
    })
    const fetchError = new TypeError('fetch failed')
    fetchError.cause = Object.assign(
      new Error('write EPROTO tlsv1 unrecognized name:SSL alert number 112'),
      { code: 'EPROTO' },
    )
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(fetchError)

    await expect(generateManagedImage(db, {
      managedKey: created.managedKey,
      prompt: 'prompt',
      params: { n: 1, output_format: 'png' },
    })).rejects.toMatchObject({
      code: 'upstream_error',
      message: expect.stringContaining('上游 HTTPS/TLS 握手失败'),
    })

    const [log] = db.listRequestLogs()
    expect(log.errorMessage).toContain('上游 HTTPS/TLS 握手失败')
    expect(log.errorMessage).toContain('证书、SNI')
    expect(log.errorMessage).not.toContain('tls-upstream.example.com')
  })

  it('rejects disabled keys and disabled channels before calling upstream', async () => {
    const keyDisabled = createKey({ quotaTotal: 1 })
    db.disableManagedKey(keyDisabled.id)
    for (const channel of db.listUpstreamChannels()) {
      db.disableUpstreamChannel(channel.id)
    }
    const disabledChannel = createChannel({
      name: 'disabled channel',
      upstreamApiKey: 'sk-disabled-channel',
      apiMode: 'responses',
      codexCli: true,
      defaultModel: 'gpt-5.5',
    })
    const channelDisabledKey = createKey({
      channelId: disabledChannel.id,
      quotaTotal: 1,
      model: 'gpt-5.5',
    })
    db.disableUpstreamChannel(disabledChannel.id)
    const fetchMock = vi.spyOn(globalThis, 'fetch')

    await expect(generateManagedImage(db, {
      managedKey: keyDisabled.managedKey,
      prompt: 'prompt',
      params: { n: 1 },
    })).rejects.toMatchObject({ code: 'managed_key_disabled' })

    await expect(generateManagedImage(db, {
      managedKey: channelDisabledKey.managedKey,
      prompt: 'prompt',
      params: { n: 1 },
    })).rejects.toMatchObject({ code: 'upstream_channel_disabled' })

    expect(fetchMock).not.toHaveBeenCalled()
    expect(JSON.stringify(db.listRequestLogs())).not.toContain('sk-disabled-channel')
  })

  it('migrates legacy managed key upstream config into upstream channels', async () => {
    db.close()
    fs.rmSync(tempDir, { recursive: true, force: true })
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gpt-img-managed-legacy-'))
    const dbPath = path.join(tempDir, 'app.db')
    const legacyManagedKey = 'mgk_legacy_plaintext_for_test'
    await writeLegacyDb(dbPath, legacyManagedKey)
    db = await openManagedDatabase({ dbPath })

    const [channel] = db.listUpstreamChannels()
    const [key] = db.listManagedKeys()
    expect(channel.name).toContain('迁移渠道')
    expect(channel.upstreamApiKeyMasked).toBe('sk-***cret')
    expect(key.channelId).toBe(channel.id)
    expect(key.channelName).toBe('全部启用渠道轮询（1 个）')

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      data: [{ b64_json: 'bGVnYWN5' }],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }))

    const result = await generateManagedImage(db, {
      managedKey: legacyManagedKey,
      prompt: 'legacy prompt',
      params: { n: 1, output_format: 'png' },
    })

    expect(fetchMock).toHaveBeenCalledWith('https://legacy.example.com/v1/images/generations', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer sk-legacy-secret' }),
    }))
    expect(result.images).toEqual(['data:image/png;base64,bGVnYWN5'])
  })
})
