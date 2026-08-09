/**
 * 依赖打开标签做登录检测的平台（后台 SW 无法可靠真检）。
 * 仅这些平台在 UI 上提供「重检」；其余走 SW 批量鉴权。
 */
export const TAB_AUTH_PLATFORM_ID_LIST = [
  'meipian',
  'xiaohongshu',
  'qiehao',
  'volcengine',
  'baidu-developer',
  // qianfan：与 9a908c6 一致，不在开标签列表（SW + 已开标签）
  // tencentcloud / modelscope：SW 鉴权可用，不在此列表
  'aliyun-developer',
  'v2ex',
] as const

const TAB_AUTH_PLATFORM_ID_SET = new Set<string>(TAB_AUTH_PLATFORM_ID_LIST)

export function isTabAuthPlatform(platformId: string): boolean {
  return TAB_AUTH_PLATFORM_ID_SET.has(platformId)
}

export function getTabAuthPlatformIds(): string[] {
  return [...TAB_AUTH_PLATFORM_ID_LIST]
}
