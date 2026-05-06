import { DEFAULT_SETTINGS } from '../types'
import type { TaskRecord } from '../types'

function normalizePositiveInt(value: unknown, fallback: number): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) return Math.max(1, Math.floor(fallback))
  return Math.max(1, Math.floor(parsed))
}

export function normalizeTaskTimeoutSeconds(value: unknown, fallback = DEFAULT_SETTINGS.timeout): number {
  return normalizePositiveInt(value, normalizePositiveInt(fallback, DEFAULT_SETTINGS.timeout))
}

export function getTaskTimeoutSeconds(
  task: Pick<TaskRecord, 'timeoutSeconds'>,
  fallback = DEFAULT_SETTINGS.timeout,
): number {
  return normalizeTaskTimeoutSeconds(task.timeoutSeconds, fallback)
}

export function getTaskTimeoutMs(
  task: Pick<TaskRecord, 'timeoutSeconds'>,
  fallback = DEFAULT_SETTINGS.timeout,
): number {
  return getTaskTimeoutSeconds(task, fallback) * 1000
}

export function getTaskElapsedMs(
  task: Pick<TaskRecord, 'status' | 'createdAt' | 'elapsed' | 'timeoutSeconds'>,
  now = Date.now(),
  fallback = DEFAULT_SETTINGS.timeout,
): number | null {
  if (task.status === 'running') {
    return Math.min(Math.max(0, now - task.createdAt), getTaskTimeoutMs(task, fallback))
  }

  if (task.elapsed == null) return null
  return Math.max(0, task.elapsed)
}

export function getTaskRemainingMs(
  task: Pick<TaskRecord, 'createdAt' | 'timeoutSeconds'>,
  now = Date.now(),
  fallback = DEFAULT_SETTINGS.timeout,
): number {
  return Math.max(0, getTaskTimeoutMs(task, fallback) - Math.max(0, now - task.createdAt))
}

export function hasTaskTimedOut(
  task: Pick<TaskRecord, 'status' | 'createdAt' | 'timeoutSeconds'>,
  now = Date.now(),
  fallback = DEFAULT_SETTINGS.timeout,
): boolean {
  return task.status === 'running' && getTaskRemainingMs(task, now, fallback) <= 0
}

export function createTaskTimeoutMessage(timeoutSeconds: number): string {
  return `任务超时：已达到设置的 ${timeoutSeconds} 秒上限`
}

export function formatElapsedMs(elapsedMs: number | null): string | null {
  if (elapsedMs == null) return null
  const seconds = Math.max(0, Math.floor(elapsedMs / 1000))
  const mm = String(Math.floor(seconds / 60)).padStart(2, '0')
  const ss = String(seconds % 60).padStart(2, '0')
  return `${mm}:${ss}`
}
