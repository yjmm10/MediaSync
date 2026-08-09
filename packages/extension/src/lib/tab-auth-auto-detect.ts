/**
 * 会开标签鉴权的平台：哪些 ID 允许在全量/TTL 刷新时自动 checkAuth（可能新建标签）。
 * 默认勾选火山引擎，便于验证开标签自动检测；其余默认关。手动「重新检测」始终真检。
 */

import { getTabAuthPlatformIds } from './tab-auth-platforms'

export const TAB_AUTH_AUTO_DETECT_KEY = 'tabAuthAutoDetect'

/** 一次性把火山加入自动检测勾选（已有 [] 配置的用户也能验证） */
const VOLC_AUTO_SEED_KEY = 'tabAuthAutoDetectSeededVolc'

/** 默认：勾选火山引擎 */
export const DEFAULT_TAB_AUTH_AUTO_DETECT_IDS: string[] = ['volcengine']

function filterValidIds(ids: string[]): string[] {
  const allowed = new Set(getTabAuthPlatformIds())
  const out: string[] = []
  const seen = new Set<string>()
  for (const id of ids) {
    if (!allowed.has(id) || seen.has(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out
}

/**
 * 读取允许自动开标签真检的平台 ID。
 * 兼容旧布尔：true → 全部开标签平台；false → []。
 * 首次读到合法数组且尚未 seed 过时，确保包含 volcengine（便于验证）。
 */
export async function getTabAuthAutoDetectIds(): Promise<string[]> {
  try {
    const storage = await chrome.storage.local.get([
      TAB_AUTH_AUTO_DETECT_KEY,
      VOLC_AUTO_SEED_KEY,
    ])
    const v = storage[TAB_AUTH_AUTO_DETECT_KEY]
    const alreadySeeded = storage[VOLC_AUTO_SEED_KEY] === true

    if (typeof v === 'boolean') {
      const migrated = v ? filterValidIds(getTabAuthPlatformIds()) : filterValidIds(['volcengine'])
      await chrome.storage.local.set({
        [TAB_AUTH_AUTO_DETECT_KEY]: migrated,
        [VOLC_AUTO_SEED_KEY]: true,
      })
      return migrated
    }

    if (Array.isArray(v)) {
      let filtered = filterValidIds(v.filter((x): x is string => typeof x === 'string'))
      if (!alreadySeeded && !filtered.includes('volcengine')) {
        filtered = filterValidIds([...filtered, 'volcengine'])
        await chrome.storage.local.set({
          [TAB_AUTH_AUTO_DETECT_KEY]: filtered,
          [VOLC_AUTO_SEED_KEY]: true,
        })
        return filtered
      }
      if (!alreadySeeded) {
        await chrome.storage.local.set({ [VOLC_AUTO_SEED_KEY]: true })
      }
      if (filtered.length !== v.length) {
        await chrome.storage.local.set({ [TAB_AUTH_AUTO_DETECT_KEY]: filtered })
      }
      return filtered
    }

    const defaults = filterValidIds(DEFAULT_TAB_AUTH_AUTO_DETECT_IDS)
    await chrome.storage.local.set({
      [TAB_AUTH_AUTO_DETECT_KEY]: defaults,
      [VOLC_AUTO_SEED_KEY]: true,
    })
    return defaults
  } catch {
    return filterValidIds(DEFAULT_TAB_AUTH_AUTO_DETECT_IDS)
  }
}

export async function setTabAuthAutoDetectIds(ids: string[]): Promise<string[]> {
  const next = filterValidIds(ids)
  await chrome.storage.local.set({
    [TAB_AUTH_AUTO_DETECT_KEY]: next,
    [VOLC_AUTO_SEED_KEY]: true,
  })
  return next
}
