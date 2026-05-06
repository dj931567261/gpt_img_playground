import crypto from 'node:crypto'

export function nowIso() {
  return new Date().toISOString()
}

export function randomId(prefix = '') {
  const id = typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : crypto.randomBytes(16).toString('hex')
  return `${prefix}${id}`
}

export function createManagedKeySecret() {
  return `mgk_${crypto.randomBytes(24).toString('base64url')}`
}

function deriveManagedKeyCipherKey(secret) {
  return crypto.createHash('sha256').update(String(secret || ''), 'utf8').digest()
}

export function encryptManagedKeySecret(value, secret) {
  const encryptionSecret = String(secret || '')
  if (!encryptionSecret) return null

  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveManagedKeyCipherKey(encryptionSecret), iv)
  const encrypted = Buffer.concat([cipher.update(String(value || ''), 'utf8'), cipher.final()])
  const authTag = cipher.getAuthTag()
  return [iv, encrypted, authTag].map((part) => part.toString('base64url')).join('.')
}

export function decryptManagedKeySecret(payload, secret) {
  const encryptionSecret = String(secret || '')
  const text = String(payload || '')
  if (!encryptionSecret || !text) return null

  const parts = text.split('.')
  if (parts.length !== 3) throw new Error('密文格式无效')
  const [ivPart, encryptedPart, tagPart] = parts
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    deriveManagedKeyCipherKey(encryptionSecret),
    Buffer.from(ivPart, 'base64url'),
  )
  decipher.setAuthTag(Buffer.from(tagPart, 'base64url'))
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(encryptedPart, 'base64url')),
    decipher.final(),
  ])
  return decrypted.toString('utf8')
}

export function hashManagedKey(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex')
}

export function hashSecretToken(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex')
}

export function getKeyPrefix(value) {
  const text = String(value || '')
  if (!text) return 'unknown...'
  if (text.length <= 12) return `short_${hashManagedKey(text).slice(0, 8)}...`
  return `${text.slice(0, 12)}...`
}

export function maskSecret(value) {
  const text = String(value || '')
  if (!text) return ''
  if (text.length <= 8) return `${text.slice(0, 2)}***`
  return `${text.slice(0, Math.min(3, text.length - 4))}-***${text.slice(-4)}`.replace('--', '-')
}

export function truncateText(value, maxLength = 500) {
  const text = String(value || '')
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text
}

export function sanitizeErrorMessage(message, secrets = []) {
  let text = truncateText(String(message || '未知错误'))
  for (const secret of secrets) {
    if (!secret) continue
    text = text.split(String(secret)).join('[redacted]')
  }
  text = text.replace(/Bearer\s+[A-Za-z0-9._~+\-/]+=*/gi, 'Bearer [redacted]')
  text = text.replace(/sk-[A-Za-z0-9._~+\-/]{8,}/gi, 'sk-[redacted]')
  text = text.replace(/mgk_[A-Za-z0-9._~+\-/]*/gi, 'mgk_[redacted]')
  text = text.replace(/data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=\r\n]+/gi, 'data:image/[redacted]')
  return text
}

export function toPositiveInt(value, fallback = 1) {
  const num = Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.max(1, Math.floor(num))
}
