import { createLogger } from './logger'

const logger = createLogger('EnsureExtractScripts')

/**
 * 向已打开标签注入文章提取所需 content script（不刷新页面）。
 * 典型场景：扩展更新/重载后，或标签长时间未导航，manifest 注入的脚本缺失/失效。
 */
export async function ensureExtractScripts(tabId: number): Promise<void> {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['reader.js', 'Readability.js'],
  })

  const manifest = chrome.runtime.getManifest()
  const extractorScript = manifest.content_scripts
    ?.flatMap((cs) => cs.js || [])
    .find((js) => js.includes('extractor'))

  if (!extractorScript) {
    logger.warn('manifest 中未找到 extractor content script，跳过注入')
    return
  }

  await chrome.scripting.executeScript({
    target: { tabId },
    files: [extractorScript],
  })
}
