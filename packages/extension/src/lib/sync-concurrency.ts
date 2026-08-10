/**
 * 多平台同步并发数：同时处理的平台数量。
 * 与 prepare 批大小共用，保证同一次同步内外一致。
 */

import { createLogger } from './logger'

const logger = createLogger('SyncConcurrency')

export const SYNC_PLATFORM_CONCURRENCY_KEY = 'syncPlatformConcurrency'

export const DEFAULT_SYNC_PLATFORM_CONCURRENCY = 3
export const MIN_SYNC_PLATFORM_CONCURRENCY = 1
export const MAX_SYNC_PLATFORM_CONCURRENCY = 10

export function clampSyncPlatformConcurrency(n: number): number {
  if (!Number.isFinite(n)) return DEFAULT_SYNC_PLATFORM_CONCURRENCY
  return Math.min(
    MAX_SYNC_PLATFORM_CONCURRENCY,
    Math.max(MIN_SYNC_PLATFORM_CONCURRENCY, Math.round(n)),
  )
}

export async function getSyncPlatformConcurrency(): Promise<number> {
  try {
    const result = await chrome.storage.local.get(SYNC_PLATFORM_CONCURRENCY_KEY)
    const raw = result[SYNC_PLATFORM_CONCURRENCY_KEY]
    if (typeof raw === 'number') return clampSyncPlatformConcurrency(raw)
    return DEFAULT_SYNC_PLATFORM_CONCURRENCY
  } catch (e) {
    logger.warn('getSyncPlatformConcurrency failed:', e)
    return DEFAULT_SYNC_PLATFORM_CONCURRENCY
  }
}

export async function setSyncPlatformConcurrency(n: number): Promise<number> {
  const limit = clampSyncPlatformConcurrency(n)
  await chrome.storage.local.set({ [SYNC_PLATFORM_CONCURRENCY_KEY]: limit })
  return limit
}
