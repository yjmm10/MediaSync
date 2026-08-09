/**
 * 整页编辑器打开辅助：可注入页走 content-script overlay，否则开扩展编辑器标签。
 */

/** 当前标签是否可注入 content script（仅 http/https） */
export function isContentScriptInjectable(url: string): boolean {
  return /^https?:/i.test(url || '')
}

/** 扩展编辑器页面 URL */
export function getEditorPageUrl(): string {
  return chrome.runtime.getURL('src/editor/index.html')
}

/**
 * 在新标签打开扩展编辑器（调用方需已写好 pendingEditorOpen）。
 * 若已有同 URL 标签则聚焦复用。
 */
export async function openEditorAsExtensionTab(): Promise<void> {
  const editorUrl = getEditorPageUrl()
  const existing = await chrome.tabs.query({ url: editorUrl })
  const tab = existing[0]
  if (tab?.id != null) {
    await chrome.tabs.update(tab.id, { active: true })
    if (tab.windowId != null) {
      await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {})
    }
    // 重新加载以消费最新 pendingEditorOpen
    await chrome.tabs.reload(tab.id)
    return
  }
  await chrome.tabs.create({ url: editorUrl, active: true })
}
