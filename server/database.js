import fs from 'node:fs'
import path from 'node:path'
import initSqlJs from 'sql.js'
import { ApiError } from './errors.js'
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

function toNonNegativeIntOrUndefined(value) {
  const num = Number(value)
  if (!Number.isFinite(num)) return undefined
  return Math.max(0, Math.floor(num))
}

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
    enabled: Boolean(row.enabled),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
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
    upstreamApiUrl: row.upstream_api_url ?? '',
    upstreamApiKey: row.upstream_api_key ?? '',
    upstreamApiKeyMasked: maskSecret(row.upstream_api_key),
    model: row.model,
    apiMode: row.api_mode ?? 'images',
    codexCli: Boolean(row.codex_cli ?? 1),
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
  ].filter((field) => Object.prototype.hasOwnProperty.call(input, field))

  if (forbiddenFields.length) {
    throw new ApiError(
      'invalid_request',
      `托管 Key 只能选择上游渠道和模型，不能提交上游配置字段：${forbiddenFields.join(', ')}`,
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

function managedKeySelectClause() {
  return `
    k.id,
    k.name,
    k.key_hash,
    k.key_prefix,
    k.encrypted_secret,
    k.channel_id,
    k.model,
    k.quota_total,
    k.quota_remaining,
    k.enabled,
    k.created_at,
    k.updated_at,
    k.last_used_at,
    c.name AS channel_name,
    c.upstream_api_url,
    c.upstream_api_key,
    c.api_mode,
    c.codex_cli,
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
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `)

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
  }

  migrateManagedKeys() {
    if (!this.hasColumn('managed_keys', 'channel_id')) {
      this.db.run('ALTER TABLE managed_keys ADD COLUMN channel_id TEXT')
    }
    if (!this.hasColumn('managed_keys', 'encrypted_secret')) {
      this.db.run('ALTER TABLE managed_keys ADD COLUMN encrypted_secret TEXT')
    }

    const legacyColumns = ['upstream_api_url', 'upstream_api_key', 'api_mode', 'codex_cli']
    const hasLegacyUpstreamColumns = legacyColumns.every((column) => this.hasColumn('managed_keys', column))
    if (!hasLegacyUpstreamColumns) return

    const rows = this.selectAll(`
      SELECT id, name, key_prefix, upstream_api_url, upstream_api_key, api_mode, codex_cli, model
      FROM managed_keys
      WHERE channel_id IS NULL OR channel_id = ''
    `)

    for (const row of rows) {
      const channelId = this.findOrCreateMigratedChannel(row)
      if (channelId) {
        this.db.run('UPDATE managed_keys SET channel_id = ?, updated_at = ? WHERE id = ?', [channelId, nowIso(), row.id])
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

  findOrCreateMigratedChannel(row) {
    const upstreamApiUrl = String(row.upstream_api_url || '').trim()
    const upstreamApiKey = String(row.upstream_api_key || '').trim()
    const apiMode = normalizeApiMode(row.api_mode)
    if (!upstreamApiUrl || !upstreamApiKey || !apiMode) return null

    const codexCli = normalizeBoolean(row.codex_cli)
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
        default_model, enabled, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        name,
        upstreamApiUrl,
        upstreamApiKey,
        apiMode,
        normalizeBoolean(input.codexCli ?? true),
        normalizeOptionalString(input.defaultModel),
        normalizeBoolean(input.enabled ?? true),
        now,
        now,
      ],
    )
    this.save()
    return publicUpstreamChannel(this.getUpstreamChannelInternal(id))
  }

  listUpstreamChannels() {
    return this.selectAll('SELECT * FROM upstream_channels ORDER BY created_at DESC')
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

  createManagedKey(input) {
    input = requireObjectInput(input)
    assertNoManagedKeyUpstreamConfig(input)
    const quotaTotal = toPositiveInt(input.quotaTotal, 1)
    const channel = this.getUpstreamChannelInternal(input.channelId)
    if (!channel) throw new ApiError('invalid_request', '请选择有效的上游渠道', 400)

    const model = String(input.model || channel.default_model || '').trim()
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
      channel.id,
      model,
      quotaTotal,
      quotaTotal,
      1,
      now,
      now,
    ]

    // 兼容旧表：旧 managed_keys 上的上游字段仍有 NOT NULL 约束时，仅用于填充历史列，运行时以 channel_id 为准。
    const legacyColumnValues = {
      upstream_api_url: channel.upstream_api_url,
      upstream_api_key: channel.upstream_api_key,
      api_mode: channel.api_mode,
      codex_cli: channel.codex_cli,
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
      ...publicManagedKey(this.getManagedKeyInternal(id)),
      managedKey,
    }
  }

  listManagedKeys() {
    return this.selectAll(
      `SELECT ${managedKeySelectClause()}
       FROM managed_keys k
       LEFT JOIN upstream_channels c ON c.id = k.channel_id
       ORDER BY k.created_at DESC`,
    ).map(publicManagedKey)
  }

  updateManagedKey(id, patch) {
    patch = requireObjectInput(patch)
    assertNoManagedKeyUpstreamConfig(patch)
    const current = this.getManagedKeyInternal(id)
    if (!current) throw new ApiError('not_found', '托管 Key 不存在', 404)

    const allowed = []
    const values = []
    let nextChannel = null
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
    setIfPresent('channelId', 'channel_id', (value) => {
      const channel = this.getUpstreamChannelInternal(value)
      if (!channel) throw new ApiError('invalid_request', '请选择有效的上游渠道', 400)
      nextChannel = channel
      return channel.id
    })
    setIfPresent('model', 'model', (value) => String(value || '').trim() || undefined)
    setIfPresent('quotaTotal', 'quota_total', toNonNegativeIntOrUndefined)
    setIfPresent('quotaRemaining', 'quota_remaining', toNonNegativeIntOrUndefined)
    setIfPresent('enabled', 'enabled', normalizeBoolean)

    if (nextChannel) {
      const legacyColumnValues = {
        upstream_api_url: nextChannel.upstream_api_url,
        upstream_api_key: nextChannel.upstream_api_key,
        api_mode: nextChannel.api_mode,
        codex_cli: nextChannel.codex_cli,
      }
      for (const [column, value] of Object.entries(legacyColumnValues)) {
        if (this.hasColumn('managed_keys', column)) {
          allowed.push(`${column} = ?`)
          values.push(value)
        }
      }
    }

    if (!allowed.length) return publicManagedKey(current)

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
    return publicManagedKey(this.getManagedKeyInternal(id))
  }

  disableManagedKey(id) {
    return this.updateManagedKey(id, { enabled: false })
  }

  getManagedKeyQuota(managedKey) {
    const row = this.getManagedKeyByHashInternal(hashManagedKey(managedKey))
    if (!row) throw new ApiError('invalid_managed_key', '托管 Key 无效', 401)
    return publicManagedKeyQuota(row)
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
      if (!row.channel_id || !row.upstream_api_key || !row.upstream_api_url) {
        const error = new ApiError('upstream_channel_disabled', '托管 Key 未关联有效上游渠道', 403)
        error.managedKey = managedKeyRecord
        throw error
      }
      if (!row.channel_enabled) {
        const error = new ApiError('upstream_channel_disabled', '上游渠道已停用', 403)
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
