/**
 * 会开标签鉴权的平台：哪些 ID 允许在全量/TTL 刷新时自动 checkAuth（可能新建标签）。
 * 默认全部关闭。手动「重新检测」始终真检。
 */

import { getTabAuthPlatformIds } from './tab-auth-platforms'

export const TAB_AUTH_AUTO_DETECT_KEY = 'tabAuthAutoDetect'

/** 默认：全部不勾选 */
export const DEFAULT_TAB_AUTH_AUTO_DETECT_IDS: string[] = []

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
 * 首次无配置时返回 []（不写入已有用户的其它勾选）。
 */
export async function getTabAuthAutoDetectIds(): Promise<string[]> {
  try {
    const storage = await chrome.storage.local.get(TAB_AUTH_AUTO_DETECT_KEY)
    const v = storage[TAB_AUTH_AUTO_DETECT_KEY]

    if (typeof v === 'boolean') {
      const migrated = v ? filterValidIds(getTabAuthPlatformIds()) : []
      await chrome.storage.local.set({ [TAB_AUTH_AUTO_DETECT_KEY]: migrated })
      return migrated
    }

    if (Array.isArray(v)) {
      const filtered = filterValidIds(v.filter((x): x is string => typeof x === 'string'))
      if (filtered.length !== v.length) {
        await chrome.storage.local.set({ [TAB_AUTH_AUTO_DETECT_KEY]: filtered })
      }
      return filtered
    }

    const defaults = filterValidIds(DEFAULT_TAB_AUTH_AUTO_DETECT_IDS)
    await chrome.storage.local.set({ [TAB_AUTH_AUTO_DETECT_KEY]: defaults })
    return defaults
  } catch {
    return filterValidIds(DEFAULT_TAB_AUTH_AUTO_DETECT_IDS)
  }
}

export async function setTabAuthAutoDetectIds(ids: string[]): Promise<string[]> {
  const next = filterValidIds(ids)
  await chrome.storage.local.set({ [TAB_AUTH_AUTO_DETECT_KEY]: next })
  return next
}
