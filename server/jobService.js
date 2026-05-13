import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { ApiError } from './errors.js'
import { generateManagedImage } from './managedService.js'
import { callUpstreamImageApi } from './upstream.js'
import { hashSecretToken } from './utils.js'

const DEFAULT_UPSTREAM_TIMEOUT_SECONDS = 300
const DEFAULT_JOB_TTL_MS = 30 * 60 * 1000
const DEFAULT_JOB_CONCURRENCY = 2

function createJobId() {
  return `job_${Date.now().toString(36)}${randomBytes(6).toString('hex')}`
}

function createJobSecret() {
  return randomBytes(18).toString('base64url')
}

function toPositiveInt(value, fallback) {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback
}

function normalizeCustomApiUrl(value) {
  const input = String(value || '').trim()
  if (!input) return 'https://api.openai.com/v1'

  const withProtocol = /^[a-zA-Z][a-zA-Z\d+.-]*:\/\//.test(input)
    ? input
    : `https://${input}`

  try {
    const url = new URL(withProtocol)
    if (!['http:', 'https:'].includes(url.protocol)) return 'https://api.openai.com/v1'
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
    return 'https://api.openai.com/v1'
  }
}

function requireObject(request) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) {
    throw new ApiError('invalid_request', '请求体必须是 JSON 对象', 400)
  }
  return request
}

function resolveTimeoutSeconds(request, env) {
  return toPositiveInt(
    request.timeoutSeconds,
    toPositiveInt(env.UPSTREAM_TIMEOUT_SECONDS, DEFAULT_UPSTREAM_TIMEOUT_SECONDS),
  )
}

function buildCustomKey(request) {
  const apiKey = typeof request.apiKey === 'string' ? request.apiKey.trim() : ''
  if (!apiKey) throw new ApiError('invalid_request', '请先填写 API Key', 400)

  const model = typeof request.model === 'string' && request.model.trim()
    ? request.model.trim()
    : 'gpt-image-2'

  return {
    upstreamApiKey: apiKey,
    upstreamApiUrl: normalizeCustomApiUrl(request.baseUrl),
    model,
    apiMode: request.apiMode === 'responses' ? 'responses' : 'images',
    codexCli: request.codexCli !== false,
  }
}

async function runImageJob(db, request, env) {
  const generationMode = request.generationMode === 'managed' ? 'managed' : 'custom'
  const timeoutSeconds = resolveTimeoutSeconds(request, env)

  if (generationMode === 'managed') {
    return generateManagedImage(db, request, { timeoutSeconds })
  }

  return callUpstreamImageApi({
    key: buildCustomKey(request),
    prompt: typeof request.prompt === 'string' ? request.prompt : '',
    params: request.params && typeof request.params === 'object' ? request.params : {},
    inputImageDataUrls: Array.isArray(request.inputImageDataUrls) ? request.inputImageDataUrls : [],
    maskDataUrl: typeof request.maskDataUrl === 'string' ? request.maskDataUrl : undefined,
    timeoutSeconds,
  })
}

function toPublicJob(job) {
  return {
    id: job.id,
    status: job.status,
    createdAt: job.createdAt ? Date.parse(job.createdAt) : Date.now(),
    startedAt: job.startedAt ? Date.parse(job.startedAt) : null,
    finishedAt: job.finishedAt ? Date.parse(job.finishedAt) : null,
    error: job.status === 'error' ? job.errorMessage || null : null,
  }
}

export function createImageJobService({ db, env = process.env, now = () => Date.now() } = {}) {
  const queue = []
  const ttlMs = toPositiveInt(env.IMAGE_JOB_TTL_MS, DEFAULT_JOB_TTL_MS)
  const concurrency = toPositiveInt(env.IMAGE_JOB_CONCURRENCY, DEFAULT_JOB_CONCURRENCY)
  const dataDir = String(env.DATA_DIR || path.dirname(db?.dbPath || '/data/app.db') || '/data').trim() || '/data'
  const jobsDir = path.join(dataDir, 'jobs')
  let activeJobs = 0

  fs.mkdirSync(jobsDir, { recursive: true, mode: 0o700 })
  db.failUnfinishedImageJobs('服务已重启，未完成任务已中止，请重新提交')

  function getResultPath(jobId) {
    return path.join(jobsDir, `${jobId}.json`)
  }

  function writeJobResult(jobId, result) {
    const resultPath = getResultPath(jobId)
    const tempPath = `${resultPath}.tmp`
    fs.writeFileSync(tempPath, JSON.stringify(result), { encoding: 'utf8', mode: 0o600 })
    fs.renameSync(tempPath, resultPath)
    fs.chmodSync(resultPath, 0o600)
    return resultPath
  }

  function readJobResult(resultPath) {
    return JSON.parse(fs.readFileSync(resultPath, 'utf8'))
  }

  function pruneExpiredJobs() {
    const finishedBeforeIso = new Date(now() - ttlMs).toISOString()
    const expiredJobs = db.deleteExpiredImageJobs(finishedBeforeIso)
    for (const job of expiredJobs) {
      if (!job?.resultPath) continue
      try {
        fs.rmSync(job.resultPath, { force: true })
      } catch {
        /* 忽略已不存在的过期结果文件 */
      }
    }
  }

  function getJobOrThrow(id, secret) {
    pruneExpiredJobs()
    const job = db.getImageJobBySecret(id, hashSecretToken(secret))
    if (!job) {
      throw new ApiError('job_not_found', '任务不存在、已过期或访问凭证无效', 404)
    }
    return job
  }

  async function executeJob(job) {
    db.updateImageJob(job.id, {
      status: 'running',
      errorMessage: null,
      resultPath: null,
      startedAt: new Date(now()).toISOString(),
      finishedAt: null,
    })

    try {
      const result = await runImageJob(db, job.request, env)
      const resultPath = writeJobResult(job.id, result)
      db.updateImageJob(job.id, {
        status: 'done',
        errorMessage: null,
        resultPath,
        finishedAt: new Date(now()).toISOString(),
      })
    } catch (error) {
      const apiError = error instanceof ApiError
        ? error
        : new ApiError('internal_error', error instanceof Error ? error.message : String(error), 500)
      db.updateImageJob(job.id, {
        status: 'error',
        errorMessage: apiError.publicMessage || apiError.message,
        resultPath: null,
        finishedAt: new Date(now()).toISOString(),
      })
    } finally {
      activeJobs = Math.max(0, activeJobs - 1)
      void startQueuedJobs()
    }
  }

  async function startQueuedJobs() {
    pruneExpiredJobs()
    while (activeJobs < concurrency && queue.length > 0) {
      const job = queue.shift()
      if (!job) continue
      activeJobs += 1
      void executeJob(job)
    }
  }

  return {
    createJob(request) {
      const normalizedRequest = requireObject(request)
      pruneExpiredJobs()

      const jobId = createJobId()
      const jobSecret = createJobSecret()
      const createdAt = now()

      db.createImageJob({
        id: jobId,
        secretHash: hashSecretToken(jobSecret),
        generationMode: normalizedRequest.generationMode === 'managed' ? 'managed' : 'custom',
        status: 'queued',
      })
      queue.push({
        id: jobId,
        request: normalizedRequest,
      })
      void startQueuedJobs()

      return {
        jobId,
        jobSecret,
        status: db.getImageJob(jobId)?.status || 'queued',
        createdAt,
      }
    },

    getJob(id, secret) {
      return toPublicJob(getJobOrThrow(id, secret))
    },

    getJobResult(id, secret) {
      const job = getJobOrThrow(id, secret)
      if (job.status === 'done' && job.resultPath) {
        try {
          return readJobResult(job.resultPath)
        } catch {
          db.updateImageJob(job.id, {
            status: 'error',
            errorMessage: '任务结果读取失败，请重新提交',
            resultPath: null,
            finishedAt: new Date(now()).toISOString(),
          })
          throw new ApiError('job_failed', '任务结果读取失败，请重新提交', 409)
        }
      }
      if (job.status === 'error') {
        throw new ApiError('job_failed', job.errorMessage || '任务执行失败', 409)
      }
      throw new ApiError('job_not_ready', '任务仍在执行中，请稍后重试', 409)
    },
  }
}
