import { useState, useEffect, useCallback, useRef } from 'react'
import { Save, Download, X, Loader2 } from 'lucide-react'
import { markdownToHtml, htmlToMarkdownNative } from '@mediasync/core'
import { createLogger } from '../lib/logger'
import { MarkdownSplitEditor } from '@/components/MarkdownSplitEditor'
import { serializeMarkdownWithTitle } from '@/lib/article-meta'

const logger = createLogger('Editor')

/** 顶层标签（非 content-script iframe） */
const isTopLevel = typeof window !== 'undefined' && window.parent === window

interface EditorArticle {
  title: string
  content: string
  markdown?: string
  cover?: string
  summary?: string
  url?: string
  extractor?: string
  html?: string
}

type EditorMode = 'edit' | 'preview'

/** 把文章内容统一成 markdown 源码（供分屏编辑） */
function toMarkdownSource(article: EditorArticle): string {
  if (article.markdown) return article.markdown
  const content = article.content || article.html || ''
  if (/<[a-z][\s\S]*>/i.test(content)) return htmlToMarkdownNative(content)
  return content
}

function buildPayload(title: string, mdText: string, cover?: string, summary?: string) {
  const html = markdownToHtml(mdText)
  return {
    title,
    markdown: mdText,
    content: html,
    html,
    cover,
    summary,
  }
}

function applyArticleData(
  art: EditorArticle,
  mode: EditorMode | undefined,
  setters: {
    setArticle: (a: EditorArticle) => void
    setTitle: (t: string) => void
    setMdText: (m: string) => void
    setMode: (m: EditorMode) => void
    lastPushedRef: { current: string | null }
    skipLiveRef: { current: boolean }
  },
) {
  const md = toMarkdownSource(art)
  const t = art.title || ''
  setters.setArticle(art)
  setters.setTitle(t)
  setters.setMdText(md)
  setters.lastPushedRef.current = `${t}\0${md}`
  setters.skipLiveRef.current = true
  setters.setMode(mode === 'preview' ? 'preview' : 'edit')
}

async function pushToSidepanel(article: ReturnType<typeof buildPayload>) {
  await chrome.storage.local.set({ pendingEditedArticle: article }).catch(() => {})
  chrome.runtime.sendMessage({
    type: 'EDITOR_ARTICLE_SAVED',
    article,
  }).catch(() => {})
}

async function closeTopLevelTab() {
  window.close()
  try {
    const tab = await chrome.tabs.getCurrent()
    if (tab?.id != null) {
      await chrome.tabs.remove(tab.id)
    }
  } catch {
    // ignore
  }
}

/**
 * 整页编辑/预览：iframe overlay 或独立扩展标签；改动防抖回写侧栏。
 */
export function EditorApp() {
  const [article, setArticle] = useState<EditorArticle | null>(null)
  const [mode, setMode] = useState<EditorMode>('edit')
  const [mdText, setMdText] = useState('')
  const [title, setTitle] = useState('')
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'empty'>('loading')
  const lastPushedRef = useRef<string | null>(null)
  const skipLiveRef = useRef(true)

  useEffect(() => {
    if (isTopLevel) {
      let cancelled = false
      chrome.storage.local.get('pendingEditorOpen').then(async (r) => {
        if (cancelled) return
        const payload = r.pendingEditorOpen as {
          article?: EditorArticle
          mode?: EditorMode
        } | undefined
        await chrome.storage.local.remove('pendingEditorOpen').catch(() => {})
        if (!payload?.article) {
          setLoadState('empty')
          return
        }
        const art = payload.article
        // storage 里可能是 html 字段为主
        const normalized: EditorArticle = {
          ...art,
          content: art.content || art.html || art.markdown || '',
        }
        applyArticleData(normalized, payload.mode, {
          setArticle,
          setTitle,
          setMdText,
          setMode,
          lastPushedRef,
          skipLiveRef,
        })
        setLoadState('ready')
      }).catch((e) => {
        logger.error('Failed to load pendingEditorOpen:', e)
        if (!cancelled) setLoadState('empty')
      })
      return () => { cancelled = true }
    }

    const handleMessage = (event: MessageEvent) => {
      try {
        const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data
        if (data.type === 'ARTICLE_DATA') {
          const art = data.article as EditorArticle
          applyArticleData(art, data.mode, {
            setArticle,
            setTitle,
            setMdText,
            setMode,
            lastPushedRef,
            skipLiveRef,
          })
          setLoadState('ready')
        }
      } catch (e) {
        logger.error('Failed to parse message:', e)
      }
    }

    window.addEventListener('message', handleMessage)
    window.parent.postMessage(JSON.stringify({ type: 'EDITOR_READY' }), '*')
    return () => window.removeEventListener('message', handleMessage)
  }, [])

  // 编辑过程防抖回写侧栏
  useEffect(() => {
    if (!article) return
    const key = `${title}\0${mdText}`
    if (key === lastPushedRef.current) return
    if (skipLiveRef.current) {
      skipLiveRef.current = false
      lastPushedRef.current = key
      return
    }
    const timer = window.setTimeout(() => {
      lastPushedRef.current = key
      const payload = buildPayload(title, mdText, article.cover, article.summary)
      if (isTopLevel) {
        pushToSidepanel(payload).catch(() => {})
      } else {
        window.parent.postMessage(JSON.stringify({
          type: 'EDITOR_CONTENT_LIVE',
          article: payload,
        }), '*')
      }
    }, 350)
    return () => window.clearTimeout(timer)
  }, [article, title, mdText])

  const handleSave = useCallback(() => {
    if (!article) return
    lastPushedRef.current = `${title}\0${mdText}`
    const payload = buildPayload(title, mdText, article.cover, article.summary)
    if (isTopLevel) {
      pushToSidepanel(payload).catch(() => {})
    } else {
      window.parent.postMessage(JSON.stringify({
        type: 'EDITOR_CONTENT_LIVE',
        article: payload,
      }), '*')
    }
  }, [article, title, mdText])

  const handleClose = useCallback(() => {
    const payload = buildPayload(title, mdText, article?.cover, article?.summary)
    if (isTopLevel) {
      pushToSidepanel(payload)
        .catch(() => {})
        .finally(() => { closeTopLevelTab().catch(() => {}) })
      return
    }
    window.parent.postMessage(JSON.stringify({
      type: 'CLOSE_EDITOR',
      article: payload,
    }), '*')
  }, [article, title, mdText])

  const handleSaveLocal = useCallback(async () => {
    const safe = (title.trim() || 'untitled')
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .slice(0, 80)
    const filename = `${safe}.md`
    const fileBody = serializeMarkdownWithTitle(mdText, title)
    const blob = new Blob([fileBody], { type: 'text/markdown;charset=utf-8' })
    try {
      const url = URL.createObjectURL(blob)
      try {
        await chrome.downloads.download({ url, filename, saveAs: true })
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 60_000)
      }
    } catch (e) {
      logger.error('Failed to save markdown locally:', e)
      try {
        const buffer = await blob.arrayBuffer()
        const base64 = btoa(
          new Uint8Array(buffer).reduce((data, byte) => data + String.fromCharCode(byte), '')
        )
        await chrome.downloads.download({
          url: `data:text/markdown;base64,${base64}`,
          filename,
          saveAs: true,
        })
      } catch (e2) {
        logger.error('Fallback data URL download failed:', e2)
      }
    }
  }, [title, mdText])

  if (loadState === 'empty') {
    return (
      <div className="h-screen flex items-center justify-center bg-gray-50">
        <div className="text-center space-y-3">
          <p className="text-gray-500">没有可编辑内容</p>
          <button
            type="button"
            onClick={() => { closeTopLevelTab().catch(() => {}) }}
            className="px-3 py-1.5 text-sm rounded-md bg-gray-200 hover:bg-gray-300 text-gray-700"
          >
            关闭
          </button>
        </div>
      </div>
    )
  }

  if (!article) {
    return (
      <div className="h-screen flex items-center justify-center bg-gray-50">
        <div className="text-center">
          <Loader2 className="w-8 h-8 animate-spin text-gray-400 mx-auto" />
          <p className="mt-2 text-gray-500">加载中...</p>
        </div>
      </div>
    )
  }

  return (
    <div className="h-screen flex flex-col bg-gray-50">
      <header className="flex-shrink-0 bg-white border-b shadow-sm z-50">
        <div className="px-4 py-2.5 flex items-center justify-between">
          <div className="flex items-center gap-2 min-w-0">
            <img src={chrome.runtime.getURL('assets/icon-48.png')} alt="Logo" className="w-5 h-5" />
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="font-medium text-gray-800 bg-transparent outline-none border-b border-transparent focus:border-blue-300 min-w-0 flex-1"
              placeholder="文章标题"
            />
            <span className="text-xs text-gray-400 flex-shrink-0">
              {mode === 'preview' ? '预览（可编辑，自动同步到侧栏）' : '编辑（自动同步到侧栏）'}
            </span>
          </div>
          <div className="flex items-center gap-0.5 flex-shrink-0">
            <button
              onClick={() => { handleSaveLocal().catch(() => {}) }}
              className="p-1.5 rounded-lg hover:bg-gray-100 transition-colors"
              title="下载到本地"
            >
              <Download className="w-5 h-5 text-gray-500" />
            </button>
            <button
              onClick={handleSave}
              className="p-1.5 rounded-lg hover:bg-gray-100 transition-colors"
              title="保存到侧栏"
            >
              <Save className="w-5 h-5 text-gray-500" />
            </button>
            <button
              onClick={handleClose}
              className="p-1.5 rounded-lg hover:bg-gray-100 transition-colors"
              title="关闭"
            >
              <X className="w-5 h-5 text-gray-500" />
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 min-h-0">
        <MarkdownSplitEditor
          value={mdText}
          onChange={setMdText}
          className="h-full"
        />
      </main>

      <style>{`
        .preview-article { font-size: 14px; line-height: 1.75; color: #333; word-break: break-word; max-width: 760px; margin: 0 auto; }
        .preview-article p { margin: 1em 0; }
        .preview-article h1,.preview-article h2,.preview-article h3,.preview-article h4 { margin: 1.2em 0 0.6em; font-weight: 600; line-height: 1.3; }
        .preview-article h1 { font-size: 1.6em; }
        .preview-article h2 { font-size: 1.4em; border-bottom: 1px solid #eee; padding-bottom: .3em; }
        .preview-article h3 { font-size: 1.2em; }
        .preview-article img { max-width: 100%; height: auto; margin: 1.2em 0; border-radius: 4px; display: block; }
        .preview-article pre { background: #f5f5f5; padding: 1em; border-radius: 6px; overflow-x: auto; font-size: 12px; margin: 1em 0; }
        .preview-article code { background: #f0f0f0; padding: 2px 6px; border-radius: 3px; font-size: .9em; }
        .preview-article pre code { background: none; padding: 0; }
        .preview-article blockquote { border-left: 4px solid #ddd; padding-left: 1em; color: #666; margin: 1em 0; }
        .preview-article ul,.preview-article ol { padding-left: 1.8em; margin: 1em 0; }
        .preview-article li { margin: .4em 0; }
        .preview-article a { color: #2563eb; text-decoration: underline; }
        .preview-article table { border-collapse: collapse; width: 100%; margin: 1em 0; }
        .preview-article th,.preview-article td { border: 1px solid #ddd; padding: 8px 12px; text-align: left; }
        .preview-article th { background: #f5f5f5; font-weight: 600; }
        .preview-article hr { border: none; border-top: 1px solid #ddd; margin: 2em 0; }
        .preview-article .mermaid-preview,.preview-article .mermaid { margin: 1.2em 0; overflow-x: auto; text-align: center; }
        .preview-article .katex-display { margin: 1em 0; overflow-x: auto; overflow-y: hidden; }
        .preview-article .katex { font-size: 1.05em; }
      `}</style>
    </div>
  )
}
