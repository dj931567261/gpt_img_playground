import fs from 'node:fs'
import path from 'node:path'
import { createServer } from 'node:http'
import { pipeline } from 'node:stream/promises'
import { ApiError, errorBody, toApiError } from './errors.js'
import { createImageJobService } from './jobService.js'
import { generateManagedImage, inspectManagedKeyQuota } from './managedService.js'
import { renderAdminContent, renderAdminPage } from './adminPage.js'

const DEFAULT_BODY_LIMIT = 600 * 1024 * 1024

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
}

function normalizePort(value) {
  const port = Number(value)
  return Number.isFinite(port) && port > 0 ? port : 80
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, headers)
  res.end(body)
}

function sendJson(res, status, body) {
  send(res, status, JSON.stringify(body), {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
}

async function readBody(req, limit = DEFAULT_BODY_LIMIT) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new ApiError('invalid_request', '请求体过大', 413)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function readJson(req) {
  const body = await readBody(req)
  if (!body.length) return null
  try {
    return JSON.parse(body.toString('utf8'))
  } catch {
    throw new ApiError('invalid_request', '请求体不是有效 JSON', 400)
  }
}

function getBearerToken(req) {
  const header = req.headers.authorization || ''
  const match = String(header).match(/^Bearer\s+(.+)$/i)
  return match ? match[1] : ''
}

function requireAdmin(req, adminToken) {
  if (!adminToken || getBearerToken(req) !== adminToken) {
    throw new ApiError('admin_unauthorized', '管理员 Token 无效', 401)
  }
}

function safeStaticPath(distDir, pathname) {
  let decodedPath
  try {
    decodedPath = decodeURIComponent(pathname)
  } catch {
    throw new ApiError('invalid_request', '请求路径不是有效编码', 400)
  }
  const relative = decodedPath === '/' ? '/index.html' : decodedPath
  const fullPath = path.resolve(distDir, `.${relative}`)
  const root = path.resolve(distDir)
  return fullPath === root || fullPath.startsWith(`${root}${path.sep}`) ? fullPath : null
}

async function serveStatic(req, res, distDir, pathname) {
  let filePath = safeStaticPath(distDir, pathname)
  if (!filePath) return send(res, 403, 'Forbidden')

  try {
    const stat = fs.existsSync(filePath) ? fs.statSync(filePath) : null
    if (!stat?.isFile()) {
      filePath = path.join(distDir, 'index.html')
    }
    const ext = path.extname(filePath)
    const headers = {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    }
    res.writeHead(200, headers)
    await pipeline(fs.createReadStream(filePath), res)
  } catch (error) {
    const code = error?.code === 'ENOENT' ? 404 : 500
    send(res, code, code === 404 ? 'Not Found' : 'Internal Server Error')
  }
}

function isAllowedProxyPath(pathname) {
  const proxyPath = pathname.replace(/^\/api-proxy\/?/, '')
  return /^((v1\/)?(images\/generations|images\/edits|responses))$/.test(proxyPath)
}

function buildProxyTarget(apiUrl, pathname) {
  const base = String(apiUrl || 'https://api.openai.com/v1').replace(/\/+$/, '')
  let proxyPath = pathname.replace(/^\/api-proxy\/?/, '')
  if (base.endsWith('/v1') && proxyPath.startsWith('v1/')) {
    proxyPath = proxyPath.slice('v1/'.length)
  }
  return `${base}/${proxyPath}`
}

function normalizeProxyApiUrl(value, fallback) {
  const raw = String(value || '').trim()
  const fallbackUrl = String(fallback || 'https://api.openai.com/v1').trim()
  const input = raw || fallbackUrl
  if (!input) return 'https://api.openai.com/v1'

  const withProtocol = /^[a-zA-Z][a-zA-Z\d+.-]*:\/\//.test(input)
    ? input
    : `https://${input}`

  try {
    const url = new URL(withProtocol)
    if (!['http:', 'https:'].includes(url.protocol)) return fallbackUrl || 'https://api.openai.com/v1'
    const pathSegments = url.pathname.split('/').filter(Boolean)
    const v1Index = pathSegments.indexOf('v1')
    const normalizedSegments = v1Index >= 0
      ? pathSegments.slice(0, v1Index + 1)
      : pathSegments.length
        ? [...pathSegments, 'v1']
        : ['v1']
    url.pathname = `/${normalizedSegments.join('/')}`
    url.search = ''
    url.hash = ''
    return url.toString().replace(/\/+$/, '')
  } catch {
    return fallbackUrl || 'https://api.openai.com/v1'
  }
}

async function handleApiProxy(req, res, url, env) {
  if (env.ENABLE_API_PROXY !== 'true') return sendJson(res, 404, { error: { code: 'not_found', message: 'API proxy is disabled' } })

  if (req.method === 'OPTIONS') {
    return send(res, 204, '', {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, Cache-Control, Pragma',
    })
  }

  if (req.method !== 'POST') throw new ApiError('invalid_request', 'API proxy only allows POST', 405)
  if (!isAllowedProxyPath(url.pathname)) throw new ApiError('invalid_request', 'API Proxy path restricted', 403)

  const body = await readBody(req)
  const targetApiUrl = normalizeProxyApiUrl(req.headers['x-api-base-url'], env.API_URL)
  const headers = {}
  for (const [name, value] of Object.entries(req.headers)) {
    const lower = name.toLowerCase()
    if ([
      'host',
      'connection',
      'content-length',
      'origin',
      'referer',
      'x-api-base-url',
      'sec-fetch-dest',
      'sec-fetch-mode',
      'sec-fetch-site',
      'sec-ch-ua',
      'sec-ch-ua-mobile',
      'sec-ch-ua-platform',
    ].includes(lower)) continue
    if (value != null) headers[name] = value
  }

  const upstream = await fetch(buildProxyTarget(targetApiUrl, url.pathname), {
    method: 'POST',
    headers,
    body,
    cache: 'no-store',
  })

  const responseHeaders = {}
  for (const [name, value] of upstream.headers) {
    if (['content-encoding', 'transfer-encoding', 'connection'].includes(name.toLowerCase())) continue
    responseHeaders[name] = value
  }
  res.writeHead(upstream.status, responseHeaders)
  res.end(Buffer.from(await upstream.arrayBuffer()))
}

async function handleAdminApi(req, res, url, db, adminToken) {
  requireAdmin(req, adminToken)

  if (url.pathname === '/api/admin/verify' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true })
  }

  if (url.pathname === '/api/admin/ui' && req.method === 'GET') {
    return send(res, 200, renderAdminContent(), {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    })
  }

  if (url.pathname === '/api/admin/upstream-channels' && req.method === 'GET') {
    return sendJson(res, 200, db.listUpstreamChannels())
  }

  if (url.pathname === '/api/admin/upstream-channels' && req.method === 'POST') {
    return sendJson(res, 201, db.createUpstreamChannel(await readJson(req)))
  }

  const channelMatch = url.pathname.match(/^\/api\/admin\/upstream-channels\/([^/]+)$/)
  if (channelMatch && req.method === 'PATCH') {
    return sendJson(res, 200, db.updateUpstreamChannel(channelMatch[1], await readJson(req)))
  }

  if (channelMatch && req.method === 'DELETE') {
    return sendJson(res, 200, db.deleteUpstreamChannel(channelMatch[1]))
  }

  if (url.pathname === '/api/admin/managed-keys' && req.method === 'GET') {
    return sendJson(res, 200, db.listManagedKeys())
  }

  if (url.pathname === '/api/admin/managed-keys' && req.method === 'POST') {
    return sendJson(res, 201, db.createManagedKey(await readJson(req)))
  }

  if (url.pathname === '/api/admin/stats' && req.method === 'GET') {
    return sendJson(res, 200, db.getAdminStats({
      timezoneOffsetMinutes: url.searchParams.get('timezoneOffsetMinutes'),
    }))
  }

  if (url.pathname === '/api/admin/examples' && req.method === 'GET') {
    return sendJson(res, 200, db.listAdminImageExamples())
  }

  if (url.pathname === '/api/admin/examples' && req.method === 'POST') {
    return sendJson(res, 201, db.createImageExample(await readJson(req)))
  }

  const exampleMatch = url.pathname.match(/^\/api\/admin\/examples\/([^/]+)$/)
  if (exampleMatch && req.method === 'PATCH') {
    return sendJson(res, 200, db.updateImageExample(exampleMatch[1], await readJson(req)))
  }

  if (exampleMatch && req.method === 'DELETE') {
    return sendJson(res, 200, db.deleteImageExample(exampleMatch[1]))
  }

  const keyMatch = url.pathname.match(/^\/api\/admin\/managed-keys\/([^/]+)$/)
  const keySecretMatch = url.pathname.match(/^\/api\/admin\/managed-keys\/([^/]+)\/secret$/)
  if (keySecretMatch && req.method === 'GET') {
    return sendJson(res, 200, db.getManagedKeySecret(keySecretMatch[1]))
  }
  if (keyMatch && req.method === 'PATCH') {
    return sendJson(res, 200, db.updateManagedKey(keyMatch[1], await readJson(req)))
  }

  if (keyMatch && req.method === 'DELETE') {
    return sendJson(res, 200, db.deleteManagedKey(keyMatch[1]))
  }

  if (url.pathname === '/api/admin/request-logs' && req.method === 'GET') {
    return sendJson(res, 200, db.listRequestLogsPage({
      page: url.searchParams.get('page') || 1,
      pageSize: url.searchParams.get('pageSize') || url.searchParams.get('limit') || 20,
      managedKeyId: url.searchParams.get('managedKeyId') || '',
      upstreamChannelId: url.searchParams.get('upstreamChannelId') || '',
    }))
  }

  throw new ApiError('not_found', '接口不存在', 404)
}

async function handleExamplesApi(req, res, url, db) {
  if (url.pathname === '/api/examples' && req.method === 'GET') {
    return sendJson(res, 200, db.listPublicImageExamples())
  }

  const clickMatch = url.pathname.match(/^\/api\/examples\/([^/]+)\/click$/)
  if (clickMatch && req.method === 'POST') {
    return sendJson(res, 200, db.incrementImageExampleClick(clickMatch[1]))
  }

  throw new ApiError('not_found', '接口不存在', 404)
}

function getJobSecret(url) {
  const secret = url.searchParams.get('secret')
  return typeof secret === 'string' ? secret.trim() : ''
}

async function handleJobApi(req, res, url, jobService) {
  if (url.pathname === '/api/jobs/image' && req.method === 'POST') {
    return sendJson(res, 202, jobService.createJob(await readJson(req)))
  }

  const resultMatch = url.pathname.match(/^\/api\/jobs\/([^/]+)\/result$/)
  if (resultMatch && req.method === 'GET') {
    return sendJson(res, 200, jobService.getJobResult(resultMatch[1], getJobSecret(url)))
  }

  const jobMatch = url.pathname.match(/^\/api\/jobs\/([^/]+)$/)
  if (jobMatch && req.method === 'GET') {
    return sendJson(res, 200, jobService.getJob(jobMatch[1], getJobSecret(url)))
  }

  throw new ApiError('not_found', '接口不存在', 404)
}

async function handleRequest(req, res, { db, distDir, adminToken, env, jobService }) {
  const url = new URL(req.url || '/', 'http://localhost')

  try {
    if (url.pathname === '/api/health') {
      return sendJson(res, 200, { ok: true })
    }

    if (url.pathname === '/api/managed/generate' && req.method === 'POST') {
      const result = await generateManagedImage(db, await readJson(req))
      return sendJson(res, 200, result)
    }

    if (url.pathname === '/api/managed/quota' && req.method === 'POST') {
      const result = inspectManagedKeyQuota(db, await readJson(req))
      return sendJson(res, 200, result)
    }

    if (url.pathname === '/api/examples' || url.pathname.startsWith('/api/examples/')) {
      return await handleExamplesApi(req, res, url, db)
    }

    if (url.pathname.startsWith('/api/jobs/')) {
      return await handleJobApi(req, res, url, jobService)
    }

    if (url.pathname.startsWith('/api/admin/')) {
      return await handleAdminApi(req, res, url, db, adminToken)
    }

    if (url.pathname.startsWith('/api-proxy/')) {
      return await handleApiProxy(req, res, url, env)
    }

    if (url.pathname === '/admin' || url.pathname === '/admin/') {
      return send(res, 200, renderAdminPage(), {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      })
    }

    if (url.pathname.startsWith('/api/')) {
      throw new ApiError('not_found', '接口不存在', 404)
    }

    return await serveStatic(req, res, distDir, url.pathname)
  } catch (error) {
    const apiError = toApiError(error)
    return sendJson(res, apiError.status, errorBody(apiError))
  }
}

function replaceInFile(filePath, replacements) {
  let content = fs.readFileSync(filePath, 'utf8')
  let nextContent = content
  for (const [from, to] of replacements) {
    nextContent = nextContent.split(from).join(to)
  }
  if (nextContent !== content) fs.writeFileSync(filePath, nextContent)
}

function walkFiles(dir, callback) {
  if (!fs.existsSync(dir)) return
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const entryPath = path.join(dir, entry.name)
    if (entry.isDirectory()) walkFiles(entryPath, callback)
    if (entry.isFile()) callback(entryPath)
  }
}

export function injectRuntimeConfig(distDir, env = process.env) {
  const assetsDir = path.join(distDir, 'assets')
  const apiUrl = env.API_URL || 'https://api.openai.com/v1'
  const proxyAvailable = env.ENABLE_API_PROXY === 'true' ? 'true' : 'false'
  walkFiles(assetsDir, (filePath) => {
    if (path.extname(filePath) !== '.js') return
    replaceInFile(filePath, [
      ['__VITE_DEFAULT_API_URL_PLACEHOLDER__', apiUrl],
      ['__VITE_API_PROXY_AVAILABLE_PLACEHOLDER__', proxyAvailable],
    ])
  })
}

export function createApp(options) {
  const runtimeOptions = {
    ...options,
    jobService: options.jobService || createImageJobService({ db: options.db, env: options.env }),
  }
  return (req, res) => {
    void handleRequest(req, res, runtimeOptions).catch((error) => {
      if (res.headersSent || res.writableEnded) return
      const apiError = toApiError(error)
      sendJson(res, apiError.status, errorBody(apiError))
    })
  }
}

export function createHttpServer(options) {
  return createServer(createApp(options))
}

export function listen(server, env = process.env) {
  const host = env.HOST || '0.0.0.0'
  const port = normalizePort(env.PORT)
  server.listen(port, host, () => {
    console.log(`gpt-image-playground backend listening on http://${host}:${port}`)
  })
}
