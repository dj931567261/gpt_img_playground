import { describe, expect, it } from 'vitest'
import { createTaskTimeoutMessage, formatElapsedMs, getTaskElapsedMs, getTaskRemainingMs, getTaskTimeoutSeconds, hasTaskTimedOut, normalizeTaskTimeoutSeconds } from './taskTiming'

describe('task timing helpers', () => {
  it('normalizes timeout values with a positive fallback', () => {
    expect(normalizeTaskTimeoutSeconds(300)).toBe(300)
    expect(normalizeTaskTimeoutSeconds('12.8')).toBe(12)
    expect(normalizeTaskTimeoutSeconds(0, 45)).toBe(45)
    expect(normalizeTaskTimeoutSeconds(undefined, 45)).toBe(45)
  })

  it('caps running task elapsed time at the configured timeout', () => {
    const task = {
      status: 'running' as const,
      createdAt: 1_000,
      elapsed: null,
      timeoutSeconds: 300,
    }

    expect(getTaskTimeoutSeconds(task)).toBe(300)
    expect(getTaskElapsedMs(task, 61_000)).toBe(60_000)
    expect(getTaskElapsedMs(task, 400_000)).toBe(300_000)
    expect(formatElapsedMs(getTaskElapsedMs(task, 400_000))).toBe('05:00')
  })

  it('detects timeout deadlines for running tasks', () => {
    const task = {
      status: 'running' as const,
      createdAt: 5_000,
      timeoutSeconds: 120,
    }

    expect(getTaskRemainingMs(task, 64_000)).toBe(61_000)
    expect(hasTaskTimedOut(task, 124_999)).toBe(false)
    expect(hasTaskTimedOut(task, 125_000)).toBe(true)
    expect(createTaskTimeoutMessage(120)).toContain('120 秒')
  })
})
