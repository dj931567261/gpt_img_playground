import fs from 'node:fs'
import path from 'node:path'
import initSqlJs from 'sql.js'
import { ApiError } from './errors.js'
import { DEFAULT_IMAGE_EXAMPLES } from './defaultExamples.js'
import {
  createManagedKeySecret,
  decryptManagedKeySecret,
  encryptManagedKeySecret,
  getKeyPrefix,
  hashManagedKey,
  hashSecretToken,
  maskSecret,
  nowIso,
  randomId,
  sanitizeErrorMessage,
  toPositiveInt,
} from './utils.js'

let sqlPromise

async function getSql() {
  if (!sqlPromise) sqlPromise = initSqlJs()
  return sqlPromise
}

function normalizeBoolean(value) {
  return value ? 1 : 0
}

function normalizeApiMode(value) {
  return value === 'images' || value === 'responses' ? value : null
}

function normalizeRoutingMode(value) {
  return value === 'single_channel' || value === 'all_enabled_channels' ? value : null
}

function toNonNegativeIntOrUndefined(value) {
  const num = Number(value)
  if (!Number.isFinite(num)) return undefined
  return Math.max(0, Math.floor(num))
}

function normalizeChannelWeight(value, fallback = 5) {
  if (value == null || value === '') return fallback
  const num = Number(value)
  if (!Number.isFinite(num)) {
    throw new ApiError('invalid_request', '渠道权重必须是 0-10 的数字', 400)
  }
  const weight = Math.floor(num)
  if (weight < 0 || weight > 10) {
    throw new ApiError('invalid_request', '渠道权重必须在 0-10 之间', 400)
  }
  return weight
}

const MAX_EXAMPLE_IMAGE_DATA_URL_LENGTH = 12 * 1024 * 1024

function requireObjectInput(input, message = '请求体必须是 JSON 对象') {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ApiError('invalid_request', message, 400)
  }
  return input
}

function normalizeRequiredString(value, message) {
  const normalized = String(value || '').trim()
  if (!normalized) throw new ApiError('invalid_request', message, 400)
  return normalized
}

function normalizeOptionalString(value) {
  const normalized = String(value || '').trim()
  return normalized || null
}

function normalizeExampleText(value, message, maxLength = 4000) {
  const normalized = String(value || '').trim()
  if (!normalized) throw new ApiError('invalid_request', message, 400)
  if (normalized.length > maxLength) {
    throw new ApiError('invalid_request', `${message.replace('请填写', '')}过长`, 400)
  }
  return normalized
}

function normalizeExampleSize(value) {
  const normalized = String(value || 'auto').trim()
  return normalized || 'auto'
}

function normalizeExampleQuality(value) {
  return ['auto', 'low', 'medium', 'high'].includes(value) ? value : 'auto'
}

function normalizeExampleOutputFormat(value) {
  return ['png', 'jpeg', 'webp'].includes(value) ? value : 'png'
}

function normalizeExampleModeration(value) {
  return value === 'low' ? 'low' : 'auto'
}

function normalizeExampleCompression(value) {
  if (value == null || value === '') return null
  const num = Number(value)
  if (!Number.isFinite(num)) return null
  return Math.max(0, Math.min(100, Math.floor(num)))
}

function normalizeExampleN(value) {
  const num = Number(value)
  if (!Number.isFinite(num)) return 1
  return Math.max(1, Math.min(4, Math.floor(num)))
}

function normalizeExampleParams(input = {}) {
  const params = input && typeof input === 'object' ? input : {}
  const outputFormat = normalizeExampleOutputFormat(params.output_format)
  return {
    size: normalizeExampleSize(params.size),
    quality: normalizeExampleQuality(params.quality),
    output_format: outputFormat,
    output_compression: outputFormat === 'png' ? null : normalizeExampleCompression(params.output_compression),
    moderation: normalizeExampleModeration(params.moderation),
    n: normalizeExampleN(params.n),
  }
}

function normalizeExampleImageDataUrl(value, required = true) {
  const normalized = String(value || '').trim()
  if (!normalized) {
    if (required) throw new ApiError('invalid_request', '请上传示例图片', 400)
    return undefined
  }
  if (!/^data:image\/(?:png|jpe?g|webp|svg\+xml)(?:;[^,]*)?,/i.test(normalized)) {
    throw new ApiError('invalid_request', '示例图片必须是 PNG、JPEG、WebP 或 SVG 图片', 400)
  }
  if (normalized.length > MAX_EXAMPLE_IMAGE_DATA_URL_LENGTH) {
    throw new ApiError('invalid_request', '示例图片过大，请压缩后再上传', 413)
  }
  return normalized
}

function rowToUpstreamChannel(row) {
  if (!row) return null
  return {
    id: row.id,
    name: row.name ?? '',
    upstreamApiUrl: row.upstream_api_url,
    upstreamApiKey: row.upstream_api_key,
    upstreamApiKeyMasked: maskSecret(row.upstream_api_key),
    apiMode: row.api_mode,
    codexCli: Boolean(row.codex_cli),
    defaultModel: row.default_model ?? '',
    weight: normalizeChannelWeight(row.weight, 5),
    enabled: Boolean(row.enabled),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastUsedAt: row.last_used_at ?? null,
  }
}

function publicUpstreamChannel(row) {
  const channel = rowToUpstreamChannel(row)
  if (!channel) return null
  const { upstreamApiKey, ...safeChannel } = channel
  return safeChannel
}

function rowToManagedKey(row) {
  if (!row) return null
  return {
    id: row.id,
    name: row.name ?? '',
    keyPrefix: row.key_prefix,
    encryptedSecret: row.encrypted_secret ?? null,
    channelId: row.channel_id ?? null,
    channelName: row.channel_name ?? '',
    channelEnabled: Boolean(row.channel_enabled),
    channelDefaultModel: row.channel_default_model ?? '',
    upstreamApiUrl: row.channel_upstream_api_url ?? '',
    upstreamApiKey: row.channel_upstream_api_key ?? '',
    upstreamApiKeyMasked: maskSecret(row.channel_upstream_api_key),
    model: row.model,
    apiMode: row.key_api_mode ?? row.channel_api_mode ?? 'images',
    codexCli: Boolean((row.key_codex_cli ?? row.channel_codex_cli) ?? 1),
    routingMode: normalizeRoutingMode(row.routing_mode) ?? 'all_enabled_channels',
    quotaTotal: Number(row.quota_total),
    quotaRemaining: Number(row.quota_remaining),
    enabled: Boolean(row.enabled),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastUsedAt: row.last_used_at ?? null,
  }
}

function publicManagedKey(row) {
  const key = rowToManagedKey(row)
  if (!key) return null
  const { upstreamApiKey, upstreamApiUrl, upstreamApiKeyMasked, encryptedSecret, ...safeKey } = key
  return {
    ...safeKey,
    secretAvailable: Boolean(encryptedSecret),
  }
}

function publicManagedKeyQuota(row) {
  const key = rowToManagedKey(row)
  if (!key) return null
  return {
    name: key.name,
    keyPrefix: key.keyPrefix,
    channelName: key.channelName,
    model: key.model,
    apiMode: key.apiMode,
    quotaTotal: key.quotaTotal,
    quotaRemaining: key.quotaRemaining,
    enabled: key.enabled,
    channelEnabled: key.channelEnabled,
    lastUsedAt: key.lastUsedAt,
  }
}

function assertNoManagedKeyUpstreamConfig(input) {
  const forbiddenFields = [
    'upstreamApiUrl',
    'upstreamApiKey',
    'apiMode',
    'codexCli',
    'routingMode',
  ].filter((field) => Object.prototype.hasOwnProperty.call(input, field))

  if (forbiddenFields.length) {
    throw new ApiError(
      'invalid_request',
      `托管 Key 不能提交上游配置字段：${forbiddenFields.join(', ')}`,
      400,
    )
  }
}

function rowToLog(row) {
  return {
    id: row.id,
    managedKeyId: row.managed_key_id ?? null,
    keyPrefix: row.key_prefix,
    managedKeyName: row.managed_key_name ?? null,
    status: row.status,
    imageCountRequested: Number(row.image_count_requested),
    imageCountReturned: Number(row.image_count_returned),
    quotaCost: Number(row.quota_cost),
    quotaRefunded: Number(row.quota_refunded),
    upstreamChannelId: row.upstream_channel_id ?? row.key_channel_id ?? null,
    upstreamChannelName: row.upstream_channel_name ?? row.key_channel_name ?? null,
    apiMode: row.api_mode ?? null,
    model: row.model ?? null,
    errorCode: row.error_code ?? null,
    errorMessage: row.error_message ?? null,
    durationMs: row.duration_ms == null ? null : Number(row.duration_ms),
    createdAt: row.created_at,
  }
}

function rowToImageJob(row) {
  if (!row) return null
  return {
    id: row.id,
    secretHash: row.secret_hash,
    generationMode: row.generation_mode,
    status: row.status,
    resultPath: row.result_path ?? null,
    errorMessage: row.error_message ?? null,
    createdAt: row.created_at,
    startedAt: row.started_at ?? null,
    finishedAt: row.finished_at ?? null,
  }
}

function rowToImageExample(row) {
  if (!row) return null
  const outputFormat = normalizeExampleOutputFormat(row.output_format)
  return {
    id: row.id,
    title: row.title ?? '',
    prompt: row.prompt ?? '',
    imageDataUrl: row.image_data_url ?? '',
    params: {
      size: row.size ?? 'auto',
      quality: normalizeExampleQuality(row.quality),
      output_format: outputFormat,
      output_compression: row.output_compression == null ? null : Number(row.output_compression),
      moderation: normalizeExampleModeration(row.moderation),
      n: normalizeExampleN(row.n),
    },
    enabled: Boolean(row.enabled),
    clickCount: Number(row.click_count || 0),
    displayOrder: Number(row.display_order || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function publicImageExample(row) {
  const example = rowToImageExample(row)
  if (!example) return null
  const { enabled, displayOrder, createdAt, updatedAt, ...publicExample } = example
  return publicExample
}

function managedKeySelectClause() {
  return `
    k.id,
    k.name,
    k.key_hash,
    k.key_prefix,
    k.encrypted_secret,
    k.channel_id,
    k.model,
    k.api_mode AS key_api_mode,
    k.codex_cli AS key_codex_cli,
    k.routing_mode,
    k.quota_total,
    k.quota_remaining,
    k.enabled,
    k.created_at,
    k.updated_at,
    k.last_used_at,
    c.name AS channel_name,
    c.upstream_api_url AS channel_upstream_api_url,
    c.upstream_api_key AS channel_upstream_api_key,
    c.api_mode AS channel_api_mode,
    c.codex_cli AS channel_codex_cli,
    c.default_model AS channel_default_model,
    c.enabled AS channel_enabled
  `
}

export class ManagedDatabase {
  constructor({ db, dbPath, encryptionSecret }) {
    this.db = db
    this.dbPath = dbPath
    this.encryptionSecret = String(encryptionSecret || '')
  }

  static async open({ dbPath, encryptionSecret }) {
    const SQL = await getSql()
    let db
    if (dbPath && dbPath !== ':memory:' && fs.existsSync(dbPath)) {
      db = new SQL.Database(fs.readFileSync(dbPath))
    } else {
      db = new SQL.Database()
    }

    const managedDb = new ManagedDatabase({ db, dbPath, encryptionSecret })
    managedDb.initSchema()
    managedDb.save()
    return managedDb
  }

  initSchema() {
    this.db.run(`
      CREATE TABLE IF NOT EXISTS upstream_channels (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        upstream_api_url TEXT NOT NULL,
        upstream_api_key TEXT NOT NULL,
        api_mode TEXT NOT NULL CHECK (api_mode IN ('images', 'responses')),
        codex_cli INTEGER NOT NULL DEFAULT 1,
        default_model TEXT,
        weight INTEGER NOT NULL DEFAULT 5 CHECK (weight >= 0 AND weight <= 10),
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_used_at TEXT
      );
    `)
    this.migrateUpstreamChannels()

    if (!this.tableExists('managed_keys')) {
      this.db.run(`
        CREATE TABLE managed_keys (
          id TEXT PRIMARY KEY,
          name TEXT,
          key_hash TEXT NOT NULL UNIQUE,
          key_prefix TEXT NOT NULL,
          encrypted_secret TEXT,
          channel_id TEXT NOT NULL,
          model TEXT NOT NULL,
          api_mode TEXT NOT NULL CHECK (api_mode IN ('images', 'responses')),
          codex_cli INTEGER NOT NULL DEFAULT 1,
          routing_mode TEXT NOT NULL DEFAULT 'all_enabled_channels' CHECK (routing_mode IN ('single_channel', 'all_enabled_channels')),
          quota_total INTEGER NOT NULL,
          quota_remaining INTEGER NOT NULL,
          enabled INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          last_used_at TEXT,
          FOREIGN KEY (channel_id) REFERENCES upstream_channels(id)
        );
      `)
    } else {
      this.migrateManagedKeys()
    }

    if (!this.tableExists('managed_request_logs')) {
      this.db.run(`
        CREATE TABLE managed_request_logs (
          id TEXT PRIMARY KEY,
          managed_key_id TEXT,
          key_prefix TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('success', 'error')),
          image_count_requested INTEGER NOT NULL,
          image_count_returned INTEGER NOT NULL DEFAULT 0,
          quota_cost INTEGER NOT NULL,
          quota_refunded INTEGER NOT NULL DEFAULT 0,
          upstream_channel_id TEXT,
          upstream_channel_name TEXT,
          api_mode TEXT,
          model TEXT,
          error_code TEXT,
          error_message TEXT,
          duration_ms INTEGER,
          created_at TEXT NOT NULL,
          FOREIGN KEY (managed_key_id) REFERENCES managed_keys(id)
        );
      `)
    } else {
      this.migrateRequestLogs()
    }

    if (!this.tableExists('image_jobs')) {
      this.db.run(`
        CREATE TABLE image_jobs (
          id TEXT PRIMARY KEY,
          secret_hash TEXT NOT NULL,
          generation_mode TEXT NOT NULL CHECK (generation_mode IN ('custom', 'managed')),
          status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'done', 'error')),
          result_path TEXT,
          error_message TEXT,
          created_at TEXT NOT NULL,
          started_at TEXT,
          finished_at TEXT
        );
      `)
    } else {
      this.migrateImageJobs()
    }

    if (!this.tableExists('image_examples')) {
      this.db.run(`
        CREATE TABLE image_examples (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          prompt TEXT NOT NULL,
          image_data_url TEXT NOT NULL,
          size TEXT NOT NULL DEFAULT 'auto',
          quality TEXT NOT NULL DEFAULT 'auto',
          output_format TEXT NOT NULL DEFAULT 'png',
          output_compression INTEGER,
          moderation TEXT NOT NULL DEFAULT 'auto',
          n INTEGER NOT NULL DEFAULT 1,
          enabled INTEGER NOT NULL DEFAULT 1,
          click_count INTEGER NOT NULL DEFAULT 0,
          display_order INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `)
      this.seedDefaultImageExamples()
    } else {
      this.migrateImageExamples()
    }
  }

  migrateUpstreamChannels() {
    if (!this.hasColumn('upstream_channels', 'last_used_at')) {
      this.db.run('ALTER TABLE upstream_channels ADD COLUMN last_used_at TEXT')
    }
    if (!this.hasColumn('upstream_channels', 'weight')) {
      this.db.run('ALTER TABLE upstream_channels ADD COLUMN weight INTEGER NOT NULL DEFAULT 5')
    }
  }

  migrateManagedKeys() {
    if (!this.hasColumn('managed_keys', 'channel_id')) {
      this.db.run('ALTER TABLE managed_keys ADD COLUMN channel_id TEXT')
    }
    if (!this.hasColumn('managed_keys', 'encrypted_secret')) {
      this.db.run('ALTER TABLE managed_keys ADD COLUMN encrypted_secret TEXT')
    }
    if (!this.hasColumn('managed_keys', 'api_mode')) {
      this.db.run("ALTER TABLE managed_keys ADD COLUMN api_mode TEXT CHECK (api_mode IN ('images', 'responses'))")
    }
    if (!this.hasColumn('managed_keys', 'codex_cli')) {
      this.db.run('ALTER TABLE managed_keys ADD COLUMN codex_cli INTEGER')
    }
    if (!this.hasColumn('managed_keys', 'routing_mode')) {
      this.db.run("ALTER TABLE managed_keys ADD COLUMN routing_mode TEXT CHECK (routing_mode IN ('single_channel', 'all_enabled_channels'))")
    }

    const legacyColumns = ['upstream_api_url', 'upstream_api_key', 'api_mode', 'codex_cli']
    const hasLegacyUpstreamColumns = legacyColumns.every((column) => this.hasColumn('managed_keys', column))
    const rows = this.selectAll(`
      SELECT
        k.id,
        k.name,
        k.key_prefix,
        k.channel_id,
        k.model,
        k.api_mode AS key_api_mode,
        k.codex_cli AS key_codex_cli,
        k.routing_mode,
        ${hasLegacyUpstreamColumns ? `
        k.upstream_api_url,
        k.upstream_api_key,
        k.api_mode AS legacy_api_mode,
        k.codex_cli AS legacy_codex_cli,
        ` : `
        NULL AS upstream_api_url,
        NULL AS upstream_api_key,
        NULL AS legacy_api_mode,
        NULL AS legacy_codex_cli,
        `}
        c.api_mode AS channel_api_mode,
        c.codex_cli AS channel_codex_cli
      FROM managed_keys k
      LEFT JOIN upstream_channels c ON c.id = k.channel_id
    `)

    for (const row of rows) {
      const updates = []
      const values = []
      let nextChannelId = String(row.channel_id || '').trim() || null

      if (!nextChannelId && hasLegacyUpstreamColumns) {
        nextChannelId = this.findOrCreateMigratedChannel(row)
        if (nextChannelId) {
          updates.push('channel_id = ?')
          values.push(nextChannelId)
        }
      }

      const nextApiMode =
        normalizeApiMode(row.key_api_mode) ||
        normalizeApiMode(row.legacy_api_mode) ||
        normalizeApiMode(row.channel_api_mode) ||
        'images'
      const nextCodexCli = row.key_codex_cli == null
        ? (row.legacy_codex_cli == null
          ? (row.channel_codex_cli == null ? 1 : normalizeBoolean(row.channel_codex_cli))
          : normalizeBoolean(row.legacy_codex_cli))
        : normalizeBoolean(row.key_codex_cli)
      const nextRoutingMode = normalizeRoutingMode(row.routing_mode) ?? 'all_enabled_channels'

      if (row.key_api_mode !== nextApiMode) {
        updates.push('api_mode = ?')
        values.push(nextApiMode)
      }
      if (row.key_codex_cli == null || Number(row.key_codex_cli) !== nextCodexCli) {
        updates.push('codex_cli = ?')
        values.push(nextCodexCli)
      }
      if (row.routing_mode !== nextRoutingMode) {
        updates.push('routing_mode = ?')
        values.push(nextRoutingMode)
      }

      if (updates.length) {
        updates.push('updated_at = ?')
        values.push(nowIso(), row.id)
        this.db.run(`UPDATE managed_keys SET ${updates.join(', ')} WHERE id = ?`, values)
      }
    }
  }

  migrateRequestLogs() {
    if (!this.hasColumn('managed_request_logs', 'upstream_channel_id')) {
      this.db.run('ALTER TABLE managed_request_logs ADD COLUMN upstream_channel_id TEXT')
    }
    if (!this.hasColumn('managed_request_logs', 'upstream_channel_name')) {
      this.db.run('ALTER TABLE managed_request_logs ADD COLUMN upstream_channel_name TEXT')
    }
  }

  migrateImageJobs() {
    if (!this.hasColumn('image_jobs', 'result_path')) {
      this.db.run('ALTER TABLE image_jobs ADD COLUMN result_path TEXT')
    }
    if (!this.hasColumn('image_jobs', 'error_message')) {
      this.db.run('ALTER TABLE image_jobs ADD COLUMN error_message TEXT')
    }
    if (!this.hasColumn('image_jobs', 'started_at')) {
      this.db.run('ALTER TABLE image_jobs ADD COLUMN started_at TEXT')
    }
    if (!this.hasColumn('image_jobs', 'finished_at')) {
      this.db.run('ALTER TABLE image_jobs ADD COLUMN finished_at TEXT')
    }
  }

  migrateImageExamples() {
    if (!this.hasColumn('image_examples', 'display_order')) {
      this.db.run('ALTER TABLE image_examples ADD COLUMN display_order INTEGER NOT NULL DEFAULT 0')
    }
    if (!this.hasColumn('image_examples', 'click_count')) {
      this.db.run('ALTER TABLE image_examples ADD COLUMN click_count INTEGER NOT NULL DEFAULT 0')
    }
    if (!this.hasColumn('image_examples', 'enabled')) {
      this.db.run('ALTER TABLE image_examples ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1')
    }
  }

  seedDefaultImageExamples() {
    const now = nowIso()
    DEFAULT_IMAGE_EXAMPLES.forEach((example, index) => {
      const params = normalizeExampleParams(example.params)
      this.db.run(
        `INSERT INTO image_examples (
          id, title, prompt, image_data_url, size, quality, output_format,
          output_compression, moderation, n, enabled, click_count, display_order,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?)`,
        [
          example.id,
          example.title,
          example.prompt,
          example.imageDataUrl,
          params.size,
          params.quality,
          params.output_format,
          params.output_compression,
          params.moderation,
          params.n,
          index + 1,
          now,
          now,
        ],
      )
    })
  }

  findOrCreateMigratedChannel(row) {
    const upstreamApiUrl = String(row.upstream_api_url || '').trim()
    const upstreamApiKey = String(row.upstream_api_key || '').trim()
    const apiMode = normalizeApiMode(row.api_mode ?? row.legacy_api_mode)
    if (!upstreamApiUrl || !upstreamApiKey || !apiMode) return null

    const codexCli = normalizeBoolean(row.codex_cli ?? row.legacy_codex_cli)
    const existing = this.selectOne(
      `SELECT * FROM upstream_channels
       WHERE upstream_api_url = ? AND upstream_api_key = ? AND api_mode = ? AND codex_cli = ?
       LIMIT 1`,
      [upstreamApiUrl, upstreamApiKey, apiMode, codexCli],
    )
    if (existing) return existing.id

    const id = randomId('uch_')
    const now = nowIso()
    const name = String(row.name || row.key_prefix || row.model || '迁移渠道').trim()
    this.db.run(
      `INSERT INTO upstream_channels (
        id, name, upstream_api_url, upstream_api_key, api_mode, codex_cli,
        default_model, enabled, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      [id, `迁移渠道 ${name}`, upstreamApiUrl, upstreamApiKey, apiMode, codexCli, row.model ?? null, now, now],
    )
    return id
  }

  tableExists(tableName) {
    return Boolean(this.selectOne(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
      [tableName],
    ))
  }

  tableColumns(tableName) {
    return new Set(this.selectAll(`PRAGMA table_info(${tableName})`).map((row) => row.name))
  }

  hasColumn(tableName, columnName) {
    return this.tableColumns(tableName).has(columnName)
  }

  save() {
    if (!this.dbPath || this.dbPath === ':memory:') return
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true })
    fs.writeFileSync(this.dbPath, Buffer.from(this.db.export()), { mode: 0o600 })
    fs.chmodSync(this.dbPath, 0o600)
  }

  close() {
    this.db.close()
  }

  selectOne(sql, params = []) {
    const stmt = this.db.prepare(sql)
    try {
      stmt.bind(params)
      return stmt.step() ? stmt.getAsObject() : null
    } finally {
      stmt.free()
    }
  }

  selectAll(sql, params = []) {
    const stmt = this.db.prepare(sql)
    const rows = []
    try {
      stmt.bind(params)
      while (stmt.step()) rows.push(stmt.getAsObject())
      return rows
    } finally {
      stmt.free()
    }
  }

  transaction(fn) {
    this.db.run('BEGIN IMMEDIATE TRANSACTION')
    try {
      const result = fn()
      this.db.run('COMMIT')
      return result
    } catch (error) {
      this.db.run('ROLLBACK')
      throw error
    }
  }

  getUpstreamChannelInternal(id) {
    const channelId = String(id || '').trim()
    if (!channelId) return null
    return this.selectOne('SELECT * FROM upstream_channels WHERE id = ?', [channelId])
  }

  getManagedKeyInternal(id) {
    return this.selectOne(
      `SELECT ${managedKeySelectClause()}
       FROM managed_keys k
       LEFT JOIN upstream_channels c ON c.id = k.channel_id
       WHERE k.id = ?`,
      [id],
    )
  }

  getManagedKeyByHashInternal(keyHash) {
    return this.selectOne(
      `SELECT ${managedKeySelectClause()}
       FROM managed_keys k
       LEFT JOIN upstream_channels c ON c.id = k.channel_id
       WHERE k.key_hash = ?`,
      [keyHash],
    )
  }

  createUpstreamChannel(input) {
    input = requireObjectInput(input)
    const name = normalizeRequiredString(input.name, '请填写渠道名称')
    const upstreamApiUrl = normalizeRequiredString(input.upstreamApiUrl, '请填写上游 API URL')
    const upstreamApiKey = normalizeRequiredString(input.upstreamApiKey, '请填写上游 API Key')
    const apiMode = normalizeApiMode(input.apiMode)
    if (!apiMode) throw new ApiError('invalid_request', '请选择有效的接口模式', 400)

    const id = randomId('uch_')
    const now = nowIso()
    this.db.run(
      `INSERT INTO upstream_channels (
        id, name, upstream_api_url, upstream_api_key, api_mode, codex_cli,
        default_model, weight, enabled, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        name,
        upstreamApiUrl,
        upstreamApiKey,
        apiMode,
        normalizeBoolean(input.codexCli ?? true),
        normalizeOptionalString(input.defaultModel),
        normalizeChannelWeight(input.weight, 5),
        normalizeBoolean(input.enabled ?? true),
        now,
        now,
      ],
    )
    this.save()
    return publicUpstreamChannel(this.getUpstreamChannelInternal(id))
  }

  listUpstreamChannels() {
    return this.selectAll('SELECT * FROM upstream_channels ORDER BY weight DESC, created_at DESC')
      .map(publicUpstreamChannel)
  }

  updateUpstreamChannel(id, patch) {
    patch = requireObjectInput(patch)
    const current = this.getUpstreamChannelInternal(id)
    if (!current) throw new ApiError('not_found', '上游渠道不存在', 404)

    const allowed = []
    const values = []
    const setIfPresent = (prop, column, transform = (value) => value) => {
      if (Object.prototype.hasOwnProperty.call(patch, prop)) {
        const value = transform(patch[prop])
        if (value !== undefined) {
          allowed.push(`${column} = ?`)
          values.push(value)
        }
      }
    }

    setIfPresent('name', 'name', (value) => normalizeRequiredString(value, '请填写渠道名称'))
    setIfPresent('upstreamApiUrl', 'upstream_api_url', (value) => normalizeRequiredString(value, '请填写上游 API URL'))
    setIfPresent('upstreamApiKey', 'upstream_api_key', (value) => normalizeRequiredString(value, '请填写上游 API Key'))
    setIfPresent('apiMode', 'api_mode', (value) => {
      const apiMode = normalizeApiMode(value)
      if (!apiMode) throw new ApiError('invalid_request', '请选择有效的接口模式', 400)
      return apiMode
    })
    setIfPresent('codexCli', 'codex_cli', normalizeBoolean)
    setIfPresent('defaultModel', 'default_model', normalizeOptionalString)
    setIfPresent('weight', 'weight', (value) => normalizeChannelWeight(value, current.weight ?? 5))
    setIfPresent('enabled', 'enabled', normalizeBoolean)

    if (!allowed.length) return publicUpstreamChannel(current)

    allowed.push('updated_at = ?')
    values.push(nowIso(), id)
    this.db.run(`UPDATE upstream_channels SET ${allowed.join(', ')} WHERE id = ?`, values)
    this.save()
    return publicUpstreamChannel(this.getUpstreamChannelInternal(id))
  }

  disableUpstreamChannel(id) {
    return this.updateUpstreamChannel(id, { enabled: false })
  }

  deleteUpstreamChannel(id) {
    const current = this.getUpstreamChannelInternal(id)
    if (!current) throw new ApiError('not_found', '上游渠道不存在', 404)

    const linked = this.selectOne(
      `SELECT COUNT(*) AS count
       FROM managed_keys
       WHERE channel_id = ?
         AND COALESCE(routing_mode, 'all_enabled_channels') = 'single_channel'`,
      [String(id || '').trim()],
    )
    const linkedCount = Number(linked?.count || 0)
    if (linkedCount > 0) {
      throw new ApiError(
        'channel_in_use',
        `该上游渠道仍有 ${linkedCount} 个托管 Key 关联，请先修改或删除这些托管 Key 后再删除`,
        409,
      )
    }

    this.db.run('DELETE FROM upstream_channels WHERE id = ?', [String(id || '').trim()])
    this.save()
    return {
      id: current.id,
      name: current.name ?? '',
      deleted: true,
    }
  }

  createManagedKey(input) {
    input = requireObjectInput(input)
    assertNoManagedKeyUpstreamConfig(input)
    const quotaTotal = toPositiveInt(input.quotaTotal, 1)
    const routingMode = 'all_enabled_channels'
    const channelHint = Object.prototype.hasOwnProperty.call(input, 'channelId')
      ? this.getRequiredUpstreamChannel(input.channelId)
      : null
    const anchorChannel = this.resolveManagedKeyAnchorChannel({
      routingMode,
      channelId: channelHint?.id ?? null,
    })

    const model = String(input.model || channelHint?.default_model || anchorChannel?.defaultModel || '').trim()
    if (!model) throw new ApiError('invalid_request', '请填写模型 ID', 400)

    const id = randomId()
    const managedKey = createManagedKeySecret()
    const keyHash = hashManagedKey(managedKey)
    const keyPrefix = getKeyPrefix(managedKey)
    const now = nowIso()

    const columns = [
      'id',
      'name',
      'key_hash',
      'key_prefix',
      'encrypted_secret',
      'channel_id',
      'model',
      'api_mode',
      'codex_cli',
      'routing_mode',
      'quota_total',
      'quota_remaining',
      'enabled',
      'created_at',
      'updated_at',
    ]
    const values = [
      id,
      String(input.name || '').trim(),
      keyHash,
      keyPrefix,
      encryptManagedKeySecret(managedKey, this.encryptionSecret),
      anchorChannel?.id || '',
      model,
      anchorChannel?.apiMode || 'images',
      normalizeBoolean(anchorChannel?.codexCli ?? true),
      routingMode,
      quotaTotal,
      quotaTotal,
      1,
      now,
      now,
    ]

    // 兼容旧表：旧 managed_keys 上的上游字段仍有 NOT NULL 约束时，仅用于填充历史列，运行时以 channel_id 为准。
    const legacyColumnValues = {
      upstream_api_url: anchorChannel?.upstreamApiUrl || '',
      upstream_api_key: anchorChannel?.upstreamApiKey || '',
    }
    for (const [column, value] of Object.entries(legacyColumnValues)) {
      if (this.hasColumn('managed_keys', column)) {
        columns.push(column)
        values.push(value)
      }
    }

    const placeholders = columns.map(() => '?').join(', ')
    this.db.run(
      `INSERT INTO managed_keys (${columns.join(', ')}) VALUES (${placeholders})`,
      values,
    )
    this.save()

    return {
      ...this.toPublicManagedKey(this.getManagedKeyInternal(id)),
      managedKey,
    }
  }

  listManagedKeys() {
    const enabledChannels = this.selectAll('SELECT * FROM upstream_channels WHERE enabled = 1')
    return this.selectAll(
      `SELECT ${managedKeySelectClause()}
       FROM managed_keys k
       LEFT JOIN upstream_channels c ON c.id = k.channel_id
       ORDER BY k.created_at DESC`,
    ).map((row) => this.toPublicManagedKey(row, enabledChannels))
  }

  updateManagedKey(id, patch) {
    patch = requireObjectInput(patch)
    assertNoManagedKeyUpstreamConfig(patch)
    const current = this.getManagedKeyInternal(id)
    if (!current) throw new ApiError('not_found', '托管 Key 不存在', 404)

    const currentKey = rowToManagedKey(current)
    const nextChannelHint = Object.prototype.hasOwnProperty.call(patch, 'channelId')
      ? this.getRequiredUpstreamChannel(patch.channelId)
      : null
    const configChanged = Object.prototype.hasOwnProperty.call(patch, 'channelId')
    const anchorChannel = configChanged
      ? this.resolveManagedKeyAnchorChannel({
        routingMode: currentKey.routingMode,
        channelId: nextChannelHint?.id ?? null,
        preferredChannelId: currentKey.channelId,
      })
      : null

    const allowed = []
    const values = []
    const setIfPresent = (prop, column, transform = (value) => value) => {
      if (Object.prototype.hasOwnProperty.call(patch, prop)) {
        const value = transform(patch[prop])
        if (value !== undefined) {
          allowed.push(`${column} = ?`)
          values.push(value)
        }
      }
    }

    setIfPresent('name', 'name', (value) => String(value || '').trim())
    setIfPresent('model', 'model', (value) => String(value || '').trim() || undefined)
    if (configChanged) {
      allowed.push('channel_id = ?', 'api_mode = ?', 'codex_cli = ?', 'routing_mode = ?')
      values.push(
        anchorChannel?.id || '',
        anchorChannel?.apiMode || 'images',
        normalizeBoolean(anchorChannel?.codexCli ?? true),
        'all_enabled_channels',
      )
    }
    setIfPresent('quotaTotal', 'quota_total', toNonNegativeIntOrUndefined)
    setIfPresent('quotaRemaining', 'quota_remaining', toNonNegativeIntOrUndefined)
    setIfPresent('enabled', 'enabled', normalizeBoolean)

    if (configChanged) {
      const legacyColumnValues = {
        upstream_api_url: anchorChannel?.upstreamApiUrl || '',
        upstream_api_key: anchorChannel?.upstreamApiKey || '',
      }
      for (const [column, value] of Object.entries(legacyColumnValues)) {
        if (this.hasColumn('managed_keys', column)) {
          allowed.push(`${column} = ?`)
          values.push(value)
        }
      }
    }

    if (!allowed.length) return this.toPublicManagedKey(current)

    allowed.push('updated_at = ?')
    values.push(nowIso(), id)
    this.db.run(`UPDATE managed_keys SET ${allowed.join(', ')} WHERE id = ?`, values)
    if (
      Object.prototype.hasOwnProperty.call(patch, 'quotaTotal') ||
      Object.prototype.hasOwnProperty.call(patch, 'quotaRemaining')
    ) {
      this.db.run(
        'UPDATE managed_keys SET quota_remaining = MIN(quota_remaining, quota_total) WHERE id = ?',
        [id],
      )
    }
    this.save()
    return this.toPublicManagedKey(this.getManagedKeyInternal(id))
  }

  disableManagedKey(id) {
    return this.updateManagedKey(id, { enabled: false })
  }

  deleteManagedKey(id) {
    const current = this.getManagedKeyInternal(id)
    if (!current) throw new ApiError('not_found', '托管 Key 不存在', 404)

    const key = rowToManagedKey(current)
    this.db.run('DELETE FROM managed_keys WHERE id = ?', [String(id || '').trim()])
    this.save()
    return {
      id: key.id,
      name: key.name,
      keyPrefix: key.keyPrefix,
      deleted: true,
    }
  }

  getManagedKeyQuota(managedKey) {
    const row = this.getManagedKeyByHashInternal(hashManagedKey(managedKey))
    if (!row) throw new ApiError('invalid_managed_key', '托管 Key 无效', 401)
    return this.toPublicManagedKeyQuota(row)
  }

  getManagedKeySecret(id) {
    const row = this.getManagedKeyInternal(id)
    if (!row) throw new ApiError('not_found', '托管 Key 不存在', 404)
    const key = rowToManagedKey(row)
    if (!key?.encryptedSecret) {
      throw new ApiError('managed_key_secret_unavailable', '该托管 Key 创建于旧版本，未保存可复制明文，请重新创建', 409)
    }

    try {
      const managedKey = decryptManagedKeySecret(key.encryptedSecret, this.encryptionSecret)
      if (!managedKey) {
        throw new ApiError('managed_key_secret_unavailable', '当前环境未配置可用于恢复托管 Key 明文的密钥', 409)
      }
      return {
        id: key.id,
        name: key.name,
        keyPrefix: key.keyPrefix,
        managedKey,
      }
    } catch (error) {
      if (error instanceof ApiError) throw error
      throw new ApiError('managed_key_secret_unavailable', '托管 Key 明文恢复失败，请检查服务端密钥配置', 409)
    }
  }

  consumeQuota(managedKey, cost) {
    const keyHash = hashManagedKey(managedKey)
    const quotaCost = toPositiveInt(cost, 1)
    const consumed = this.transaction(() => {
      const row = this.getManagedKeyByHashInternal(keyHash)
      if (!row) throw new ApiError('invalid_managed_key', '托管 Key 无效', 401)
      const managedKeyRecord = rowToManagedKey(row)
      if (!row.enabled) {
        const error = new ApiError('managed_key_disabled', '托管 Key 已停用', 403)
        error.managedKey = managedKeyRecord
        throw error
      }
      if (!this.listManagedKeyCandidateChannels(managedKeyRecord).length) {
        const error = new ApiError('upstream_channel_disabled', '当前没有可用的匹配上游渠道', 403)
        error.managedKey = managedKeyRecord
        throw error
      }
      if (Number(row.quota_remaining) < quotaCost) {
        const error = new ApiError('quota_exceeded', '托管 Key 剩余次数不足', 402)
        error.managedKey = managedKeyRecord
        throw error
      }

      const now = nowIso()
      this.db.run(
        'UPDATE managed_keys SET quota_remaining = quota_remaining - ?, last_used_at = ?, updated_at = ? WHERE id = ?',
        [quotaCost, now, now, row.id],
      )
      return rowToManagedKey(this.getManagedKeyInternal(row.id))
    })
    this.save()
    return consumed
  }

  getRequiredUpstreamChannel(id) {
    const channel = this.getUpstreamChannelInternal(id)
    if (!channel) throw new ApiError('invalid_request', '请选择有效的上游渠道', 400)
    return channel
  }

  resolveManagedKeyAnchorChannel({ routingMode, channelId = null, preferredChannelId = null }) {
    const normalizedRoutingMode = normalizeRoutingMode(routingMode) || 'all_enabled_channels'

    if (normalizedRoutingMode === 'single_channel') {
      const channel = this.getRequiredUpstreamChannel(channelId || preferredChannelId)
      return rowToUpstreamChannel(channel)
    }

    const preferredIds = [channelId, preferredChannelId]
      .map((value) => String(value || '').trim())
      .filter(Boolean)
    for (const preferredId of preferredIds) {
      const preferred = this.getUpstreamChannelInternal(preferredId)
      if (preferred) return rowToUpstreamChannel(preferred)
    }

    const enabledAnchor = this.selectOne(
      `SELECT *
       FROM upstream_channels
       WHERE enabled = 1
       ORDER BY weight DESC, CASE WHEN last_used_at IS NULL THEN 0 ELSE 1 END ASC, last_used_at ASC, created_at ASC
       LIMIT 1`,
    )
    if (enabledAnchor) return rowToUpstreamChannel(enabledAnchor)

    const anyAnchor = this.selectOne(
      `SELECT *
       FROM upstream_channels
       ORDER BY weight DESC, created_at ASC
       LIMIT 1`,
    )
    return anyAnchor ? rowToUpstreamChannel(anyAnchor) : null
  }

  selectMatchingUpstreamChannels(apiMode, codexCli) {
    return this.selectAll(
      `SELECT *
       FROM upstream_channels
       WHERE enabled = 1 AND api_mode = ? AND codex_cli = ?
       ORDER BY weight DESC, CASE WHEN last_used_at IS NULL THEN 0 ELSE 1 END ASC, last_used_at ASC, created_at ASC`,
      [normalizeApiMode(apiMode) || 'images', normalizeBoolean(codexCli)],
    ).map(rowToUpstreamChannel)
  }

  listManagedKeyCandidateChannels(keyRecord) {
    const key = keyRecord?.id ? keyRecord : rowToManagedKey(keyRecord)
    if (!key) return []

    if (key.routingMode === 'single_channel') {
      const channelId = String(key.channelId || '').trim()
      if (!channelId) return []
      const channel = this.selectOne(
        `SELECT *
         FROM upstream_channels
         WHERE id = ? AND enabled = 1 AND api_mode = ? AND codex_cli = ?`,
        [channelId, key.apiMode, normalizeBoolean(key.codexCli)],
      )
      return channel ? [rowToUpstreamChannel(channel)] : []
    }

    return this.selectAll(
      `SELECT *
       FROM upstream_channels
       WHERE enabled = 1
       ORDER BY weight DESC, CASE WHEN last_used_at IS NULL THEN 0 ELSE 1 END ASC, last_used_at ASC, created_at ASC`,
    ).map(rowToUpstreamChannel)
  }

  touchUpstreamChannelUsage(id) {
    const channelId = String(id || '').trim()
    if (!channelId) return null
    this.db.run('UPDATE upstream_channels SET last_used_at = ? WHERE id = ?', [nowIso(), channelId])
    this.save()
    return publicUpstreamChannel(this.getUpstreamChannelInternal(channelId))
  }

  describeManagedKeyRouting(key, candidateChannels = this.listManagedKeyCandidateChannels(key)) {
    const availableChannelCount = candidateChannels.length
    if (key.routingMode === 'all_enabled_channels') {
      return {
        routingMode: key.routingMode,
        availableChannelCount,
        channelName: `全部启用渠道轮询（${availableChannelCount} 个）`,
        channelEnabled: availableChannelCount > 0,
      }
    }

    return {
      routingMode: key.routingMode,
      availableChannelCount,
      channelName: key.channelName || key.channelId || '',
      channelEnabled: availableChannelCount > 0,
    }
  }

  filterManagedKeyCandidateChannelsFromRows(key, rows) {
    const matchingRows = rows.filter((row) => Boolean(row.enabled))

    if (key.routingMode === 'single_channel') {
      return matchingRows.filter((row) => row.id === key.channelId).map(rowToUpstreamChannel)
    }

    return matchingRows
      .slice()
      .sort((left, right) => {
        const leftUsedAt = left.last_used_at || ''
        const rightUsedAt = right.last_used_at || ''
        if (!leftUsedAt && rightUsedAt) return -1
        if (leftUsedAt && !rightUsedAt) return 1
        if (leftUsedAt !== rightUsedAt) return leftUsedAt.localeCompare(rightUsedAt)
        return String(left.created_at || '').localeCompare(String(right.created_at || ''))
      })
      .map(rowToUpstreamChannel)
  }

  toPublicManagedKey(row, enabledChannels = null) {
    const key = rowToManagedKey(row)
    if (!key) return null

    const candidateChannels = enabledChannels == null
      ? this.listManagedKeyCandidateChannels(key)
      : this.filterManagedKeyCandidateChannelsFromRows(key, enabledChannels)
    const routing = this.describeManagedKeyRouting(key, candidateChannels)
    const { upstreamApiKey, upstreamApiUrl, upstreamApiKeyMasked, encryptedSecret, routingMode, ...safeKey } = key
    return {
      ...safeKey,
      channelName: routing.channelName,
      channelEnabled: routing.channelEnabled,
      availableChannelCount: routing.availableChannelCount,
      secretAvailable: Boolean(encryptedSecret),
    }
  }

  toPublicManagedKeyQuota(row) {
    const key = rowToManagedKey(row)
    if (!key) return null
    const routing = this.describeManagedKeyRouting(key)
    return {
      name: key.name,
      keyPrefix: key.keyPrefix,
      channelName: routing.channelName,
      model: key.model,
      apiMode: key.apiMode,
      availableChannelCount: routing.availableChannelCount,
      quotaTotal: key.quotaTotal,
      quotaRemaining: key.quotaRemaining,
      enabled: key.enabled,
      channelEnabled: routing.channelEnabled,
      lastUsedAt: key.lastUsedAt,
    }
  }

  refundQuota(id, amount) {
    const refund = Math.max(0, Math.floor(Number(amount) || 0))
    if (!refund) return this.getQuotaRemaining(id)
    this.db.run(
      'UPDATE managed_keys SET quota_remaining = MIN(quota_total, quota_remaining + ?), updated_at = ? WHERE id = ?',
      [refund, nowIso(), id],
    )
    this.save()
    return this.getQuotaRemaining(id)
  }

  getQuotaRemaining(id) {
    const row = this.selectOne('SELECT quota_remaining FROM managed_keys WHERE id = ?', [id])
    return row ? Number(row.quota_remaining) : 0
  }

  createRequestLog(input) {
    const errorMessage = input.errorMessage == null
      ? null
      : sanitizeErrorMessage(input.errorMessage, input.secrets || [])

    this.db.run(
      `INSERT INTO managed_request_logs (
        id, managed_key_id, key_prefix, status, image_count_requested, image_count_returned,
        quota_cost, quota_refunded, upstream_channel_id, upstream_channel_name,
        api_mode, model, error_code, error_message, duration_ms, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        randomId(),
        input.managedKeyId ?? null,
        input.keyPrefix || 'unknown...',
        input.status,
        Math.max(0, Math.floor(Number(input.imageCountRequested) || 0)),
        Math.max(0, Math.floor(Number(input.imageCountReturned) || 0)),
        Math.max(0, Math.floor(Number(input.quotaCost) || 0)),
        Math.max(0, Math.floor(Number(input.quotaRefunded) || 0)),
        input.upstreamChannelId ?? null,
        input.upstreamChannelName ?? null,
        input.apiMode ?? null,
        input.model ?? null,
        input.errorCode ?? null,
        errorMessage,
        input.durationMs == null ? null : Math.max(0, Math.floor(Number(input.durationMs) || 0)),
        nowIso(),
      ],
    )
    this.save()
  }

  listRequestLogs(limit = 100) {
    const safeLimit = Math.min(500, Math.max(1, Math.floor(Number(limit) || 100)))
    return this.selectAll(
      `SELECT l.*, k.name AS managed_key_name, k.channel_id AS key_channel_id, c.name AS key_channel_name
       FROM managed_request_logs l
       LEFT JOIN managed_keys k ON k.id = l.managed_key_id
       LEFT JOIN upstream_channels c ON c.id = k.channel_id
       ORDER BY l.created_at DESC
       LIMIT ?`,
      [safeLimit],
    ).map(rowToLog)
  }

  listRequestLogsPage(options = {}) {
    const pageSize = Math.min(200, Math.max(1, Math.floor(Number(options.pageSize ?? options.limit) || 20)))
    const requestedPage = Math.max(1, Math.floor(Number(options.page) || 1))
    const managedKeyId = String(options.managedKeyId || '').trim()
    const upstreamChannelId = String(options.upstreamChannelId || '').trim()

    const where = []
    const params = []
    if (managedKeyId) {
      where.push('l.managed_key_id = ?')
      params.push(managedKeyId)
    }
    if (upstreamChannelId) {
      where.push('l.upstream_channel_id = ?')
      params.push(upstreamChannelId)
    }

    const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : ''
    const totalRow = this.selectOne(
      `SELECT COUNT(*) AS count
       FROM managed_request_logs l
       ${whereClause}`,
      params,
    )
    const total = Number(totalRow?.count || 0)
    const totalPages = Math.max(1, Math.ceil(total / pageSize))
    const page = Math.min(requestedPage, totalPages)
    const offset = (page - 1) * pageSize

    const items = this.selectAll(
      `SELECT l.*, k.name AS managed_key_name, k.channel_id AS key_channel_id, c.name AS key_channel_name
       FROM managed_request_logs l
       LEFT JOIN managed_keys k ON k.id = l.managed_key_id
       LEFT JOIN upstream_channels c ON c.id = k.channel_id
       ${whereClause}
       ORDER BY l.created_at DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset],
    ).map(rowToLog)

    return {
      items,
      page,
      pageSize,
      total,
      totalPages,
      managedKeyId,
      upstreamChannelId,
    }
  }

  getAdminStats(options = {}) {
    const now = options.now instanceof Date ? new Date(options.now) : new Date()
    const rawOffset = Number(options.timezoneOffsetMinutes)
    const timezoneOffsetMinutes = Number.isFinite(rawOffset) && rawOffset >= -840 && rawOffset <= 840 ? rawOffset : now.getTimezoneOffset()
    const shiftedNow = new Date(now.getTime() - timezoneOffsetMinutes * 60000)
    const shiftedStartMs = Date.UTC(
      shiftedNow.getUTCFullYear(),
      shiftedNow.getUTCMonth(),
      shiftedNow.getUTCDate(),
    )
    const start = new Date(shiftedStartMs + timezoneOffsetMinutes * 60000)
    const end = new Date(start.getTime() + 24 * 60 * 60 * 1000)

    const todayRow = this.selectOne(
      `SELECT
        COUNT(*) AS total_requests,
        COALESCE(SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END), 0) AS success_requests,
        COALESCE(SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END), 0) AS error_requests,
        COALESCE(SUM(CASE WHEN status = 'success' THEN image_count_returned ELSE 0 END), 0) AS images_returned,
        AVG(CASE WHEN duration_ms IS NOT NULL THEN duration_ms ELSE NULL END) AS avg_duration_ms
       FROM managed_request_logs
       WHERE created_at >= ? AND created_at < ?`,
      [start.toISOString(), end.toISOString()],
    )
    const inventoryRow = this.selectOne(
      `SELECT
        (SELECT COUNT(*) FROM upstream_channels WHERE enabled = 1) AS enabled_channels,
        (SELECT COUNT(*) FROM managed_keys WHERE enabled = 1) AS enabled_managed_keys`,
    )

    const totalRequests = Number(todayRow?.total_requests || 0)
    const successRequests = Number(todayRow?.success_requests || 0)
    const avgDurationMs = todayRow?.avg_duration_ms == null ? null : Math.round(Number(todayRow.avg_duration_ms))

    return {
      today: {
        startAt: start.toISOString(),
        endAt: end.toISOString(),
        timezoneOffsetMinutes,
        totalRequests,
        successRequests,
        errorRequests: Number(todayRow?.error_requests || 0),
        imagesReturned: Number(todayRow?.images_returned || 0),
        successRate: totalRequests > 0 ? successRequests / totalRequests : null,
        avgDurationMs: Number.isFinite(avgDurationMs) ? avgDurationMs : null,
      },
      inventory: {
        enabledChannels: Number(inventoryRow?.enabled_channels || 0),
        enabledManagedKeys: Number(inventoryRow?.enabled_managed_keys || 0),
      },
    }
  }

  getImageExampleInternal(id) {
    const exampleId = String(id || '').trim()
    if (!exampleId) return null
    return this.selectOne('SELECT * FROM image_examples WHERE id = ?', [exampleId])
  }

  listPublicImageExamples() {
    return this.selectAll(
      `SELECT *
       FROM image_examples
       WHERE enabled = 1
       ORDER BY click_count DESC, display_order ASC, created_at ASC`,
    ).map(publicImageExample)
  }

  listAdminImageExamples() {
    return this.selectAll(
      `SELECT *
       FROM image_examples
       ORDER BY click_count DESC, display_order ASC, created_at ASC`,
    ).map(rowToImageExample)
  }

  createImageExample(input) {
    input = requireObjectInput(input)
    const title = normalizeExampleText(input.title, '请填写示例标题', 120)
    const prompt = normalizeExampleText(input.prompt, '请填写示例提示词', 4000)
    const imageDataUrl = normalizeExampleImageDataUrl(input.imageDataUrl, true)
    const params = normalizeExampleParams(input.params)
    const now = nowIso()
    const id = randomId('ex_')
    const maxOrderRow = this.selectOne('SELECT COALESCE(MAX(display_order), 0) AS max_order FROM image_examples')
    const displayOrder = toNonNegativeIntOrUndefined(input.displayOrder) ?? (Number(maxOrderRow?.max_order || 0) + 1)

    this.db.run(
      `INSERT INTO image_examples (
        id, title, prompt, image_data_url, size, quality, output_format,
        output_compression, moderation, n, enabled, click_count, display_order,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
      [
        id,
        title,
        prompt,
        imageDataUrl,
        params.size,
        params.quality,
        params.output_format,
        params.output_compression,
        params.moderation,
        params.n,
        normalizeBoolean(input.enabled ?? true),
        displayOrder,
        now,
        now,
      ],
    )
    this.save()
    return rowToImageExample(this.getImageExampleInternal(id))
  }

  updateImageExample(id, patch) {
    patch = requireObjectInput(patch)
    const current = this.getImageExampleInternal(id)
    if (!current) throw new ApiError('not_found', '示例不存在', 404)

    const allowed = []
    const values = []
    const setIfPresent = (prop, column, transform = (value) => value) => {
      if (Object.prototype.hasOwnProperty.call(patch, prop)) {
        const value = transform(patch[prop])
        if (value !== undefined) {
          allowed.push(`${column} = ?`)
          values.push(value)
        }
      }
    }

    setIfPresent('title', 'title', (value) => normalizeExampleText(value, '请填写示例标题', 120))
    setIfPresent('prompt', 'prompt', (value) => normalizeExampleText(value, '请填写示例提示词', 4000))
    setIfPresent('imageDataUrl', 'image_data_url', (value) => normalizeExampleImageDataUrl(value, false))
    setIfPresent('enabled', 'enabled', normalizeBoolean)
    setIfPresent('clickCount', 'click_count', toNonNegativeIntOrUndefined)
    setIfPresent('displayOrder', 'display_order', toNonNegativeIntOrUndefined)

    if (Object.prototype.hasOwnProperty.call(patch, 'params')) {
      const params = normalizeExampleParams(patch.params)
      allowed.push(
        'size = ?',
        'quality = ?',
        'output_format = ?',
        'output_compression = ?',
        'moderation = ?',
        'n = ?',
      )
      values.push(
        params.size,
        params.quality,
        params.output_format,
        params.output_compression,
        params.moderation,
        params.n,
      )
    }

    if (!allowed.length) return rowToImageExample(current)

    allowed.push('updated_at = ?')
    values.push(nowIso(), String(id || '').trim())
    this.db.run(`UPDATE image_examples SET ${allowed.join(', ')} WHERE id = ?`, values)
    this.save()
    return rowToImageExample(this.getImageExampleInternal(id))
  }

  deleteImageExample(id) {
    const current = this.getImageExampleInternal(id)
    if (!current) throw new ApiError('not_found', '示例不存在', 404)
    const example = rowToImageExample(current)
    this.db.run('DELETE FROM image_examples WHERE id = ?', [String(id || '').trim()])
    this.save()
    return {
      id: example.id,
      title: example.title,
      deleted: true,
    }
  }

  incrementImageExampleClick(id) {
    const current = this.getImageExampleInternal(id)
    if (!current || !Number(current.enabled)) {
      throw new ApiError('not_found', '示例不存在', 404)
    }
    this.db.run(
      'UPDATE image_examples SET click_count = click_count + 1 WHERE id = ?',
      [String(id || '').trim()],
    )
    this.save()
    const next = rowToImageExample(this.getImageExampleInternal(id))
    return {
      id: next.id,
      clickCount: next.clickCount,
    }
  }

  createImageJob(input) {
    this.db.run(
      `INSERT INTO image_jobs (
        id, secret_hash, generation_mode, status, result_path, error_message,
        created_at, started_at, finished_at
      ) VALUES (?, ?, ?, ?, NULL, NULL, ?, NULL, NULL)`,
      [
        String(input.id || '').trim(),
        String(input.secretHash || '').trim(),
        input.generationMode === 'managed' ? 'managed' : 'custom',
        input.status === 'running' ? 'running' : 'queued',
        nowIso(),
      ],
    )
    this.save()
    return this.getImageJob(input.id)
  }

  getImageJob(id) {
    return rowToImageJob(this.selectOne(
      'SELECT * FROM image_jobs WHERE id = ?',
      [String(id || '').trim()],
    ))
  }

  getImageJobBySecret(id, secret) {
    const normalizedId = String(id || '').trim()
    const normalizedSecret = String(secret || '').trim()
    const secretHash = normalizedSecret.length === 64 && /^[a-f0-9]+$/i.test(normalizedSecret)
      ? normalizedSecret
      : hashSecretToken(normalizedSecret)
    return rowToImageJob(this.selectOne(
      'SELECT * FROM image_jobs WHERE id = ? AND secret_hash = ?',
      [normalizedId, secretHash],
    ))
  }

  updateImageJob(id, patch) {
    const current = this.getImageJob(id)
    if (!current) throw new ApiError('not_found', '任务不存在', 404)

    const allowed = []
    const values = []
    const setIfPresent = (prop, column, transform = (value) => value) => {
      if (Object.prototype.hasOwnProperty.call(patch, prop)) {
        const value = transform(patch[prop])
        if (value !== undefined) {
          allowed.push(`${column} = ?`)
          values.push(value)
        }
      }
    }

    setIfPresent('status', 'status', (value) => (
      value === 'queued' || value === 'running' || value === 'done' || value === 'error'
        ? value
        : undefined
    ))
    setIfPresent('resultPath', 'result_path', (value) => value == null ? null : String(value).trim() || null)
    setIfPresent('errorMessage', 'error_message', (value) => value == null ? null : sanitizeErrorMessage(String(value)))
    setIfPresent('startedAt', 'started_at', (value) => value == null ? null : String(value).trim() || null)
    setIfPresent('finishedAt', 'finished_at', (value) => value == null ? null : String(value).trim() || null)

    if (!allowed.length) return current

    values.push(String(id || '').trim())
    this.db.run(`UPDATE image_jobs SET ${allowed.join(', ')} WHERE id = ?`, values)
    this.save()
    return this.getImageJob(id)
  }

  failUnfinishedImageJobs(errorMessage) {
    const message = sanitizeErrorMessage(String(errorMessage || '任务已中止'))
    const finishedAt = nowIso()
    this.db.run(
      `UPDATE image_jobs
       SET status = 'error', error_message = ?, finished_at = ?
       WHERE status IN ('queued', 'running')`,
      [message, finishedAt],
    )
    this.save()
  }

  deleteExpiredImageJobs(finishedBeforeIso) {
    const threshold = String(finishedBeforeIso || '').trim()
    const expiredJobs = this.selectAll(
      'SELECT * FROM image_jobs WHERE finished_at IS NOT NULL AND finished_at <= ?',
      [threshold],
    ).map(rowToImageJob)
    if (!expiredJobs.length) return []

    this.db.run(
      'DELETE FROM image_jobs WHERE finished_at IS NOT NULL AND finished_at <= ?',
      [threshold],
    )
    this.save()
    return expiredJobs
  }
}

export async function openManagedDatabase(options = {}) {
  const dataDir = options.dataDir || process.env.DATA_DIR || '/data'
  const dbPath = options.dbPath || path.join(dataDir, 'app.db')
  const encryptionSecret =
    options.encryptionSecret ||
    process.env.MANAGED_KEY_ENCRYPTION_SECRET ||
    process.env.ADMIN_TOKEN ||
    ''
  return ManagedDatabase.open({ dbPath, encryptionSecret })
}
