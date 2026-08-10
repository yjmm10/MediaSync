import type { ReactNode } from 'react'
import { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plug, PlugZap, ChevronDown, GripVertical } from 'lucide-react'
import { cn } from '@/lib/utils'
import { SubPageHeader } from '../components/SubPageHeader'
import { UserPlatformGroupsSection } from '../components/UserPlatformGroupsSection'
import { trackFeatureDiscovery } from '../../lib/analytics'
import { getAllPlatformMetas, getTabAuthPlatformIds, initAdapters } from '../../adapters'
import {
  DEFAULT_LOCAL_MD_CACHE_LIMIT,
  MAX_LOCAL_MD_CACHE_LIMIT,
  MIN_LOCAL_MD_CACHE_LIMIT,
  clearLocalMdCache,
  formatCacheBytes,
  getLocalMdCacheBytes,
  getLocalMdCacheLimit,
  setLocalMdCacheLimit,
} from '../../lib/local-md-cache'
import {
  DEFAULT_LOCAL_MD_TITLE_ORDER,
  type LocalMdTitleKey,
  getLocalMdTitleOrder,
  setLocalMdTitleOrder,
} from '../../lib/local-markdown'
import {
  DEFAULT_SYNC_MESSAGE_SIZE_THRESHOLD_MB,
  MAX_SYNC_MESSAGE_SIZE_THRESHOLD_MB,
  MIN_SYNC_MESSAGE_SIZE_THRESHOLD_MB,
  getSyncMessageSizeThresholdMb,
  setSyncMessageSizeThresholdMb,
} from '../../lib/sync-message-threshold'
import {
  DEFAULT_SYNC_PLATFORM_CONCURRENCY,
  MAX_SYNC_PLATFORM_CONCURRENCY,
  MIN_SYNC_PLATFORM_CONCURRENCY,
  getSyncPlatformConcurrency,
  setSyncPlatformConcurrency,
} from '../../lib/sync-concurrency'
import {
  getTabAuthAutoDetectIds,
  setTabAuthAutoDetectIds,
} from '../../lib/tab-auth-auto-detect'

interface McpStatus {
  enabled: boolean
  connected: boolean
  token?: string
  serverUrl?: string
}

type SettingsTab = 'general' | 'platform' | 'advanced'

const SETTINGS_TABS: Array<{ id: SettingsTab; label: string }> = [
  { id: 'general', label: '通用' },
  { id: 'platform', label: '平台' },
  { id: 'advanced', label: '高级' },
]

const TITLE_SOURCE_LABELS: Record<LocalMdTitleKey, string> = {
  h1: '一级标题',
  frontmatter: 'front matter',
  filename: '文件名',
}

/** 统一开关滑块：避免圆点错位 */
function Toggle({
  on,
  onClick,
  disabled,
}: {
  on: boolean
  onClick: () => void
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'relative h-6 w-11 flex-shrink-0 rounded-full transition-colors',
        on ? 'bg-primary' : 'bg-muted-foreground/30',
        disabled && 'opacity-50',
      )}
    >
      <span
        className={cn(
          'absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform',
          on ? 'translate-x-5' : 'translate-x-0',
        )}
      />
    </button>
  )
}

function SettingRow({
  title,
  desc,
  children,
}: {
  title: string
  desc?: string
  children: ReactNode
}) {
  return (
    <div className="card-soft flex items-start justify-between gap-3 p-3">
      <div className="min-w-0">
        <p className="text-sm font-medium">{title}</p>
        {desc && <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">{desc}</p>}
      </div>
      <div className="flex-shrink-0 pt-0.5">{children}</div>
    </div>
  )
}

/**
 * 设置页（路由 /settings）：顶部分类切换，降低纵向堆叠噪音。
 */
export function SettingsPage() {
  const navigate = useNavigate()
  const [tab, setTab] = useState<SettingsTab>('general')
  const [groupsOpen, setGroupsOpen] = useState(true)
  const [mcpStatus, setMcpStatus] = useState<McpStatus>({ enabled: false, connected: false })
  const [loading, setLoading] = useState(false)
  const [floatingButtonEnabled, setFloatingButtonEnabled] = useState(false)
  const [openChangelogOnUpdate, setOpenChangelogOnUpdate] = useState(true)
  /** null = 尚未从 storage 读回，避免默认 true 造成「开→关」闪烁 */
  const [realtimeDetect, setRealtimeDetect] = useState<boolean | null>(null)
  const [tabAuthAutoIds, setTabAuthAutoIdsState] = useState<string[]>([])
  const [tabAuthOptions, setTabAuthOptions] = useState<Array<{ id: string; name: string }>>([])
  const [localMdCacheLimit, setLocalMdCacheLimitState] = useState(DEFAULT_LOCAL_MD_CACHE_LIMIT)
  const [localMdCacheBytes, setLocalMdCacheBytes] = useState(0)
  const [cacheClearHint, setCacheClearHint] = useState<string | null>(null)
  const [localMdTitleOrder, setLocalMdTitleOrderState] = useState<LocalMdTitleKey[]>([
    ...DEFAULT_LOCAL_MD_TITLE_ORDER,
  ])
  const titleDragFrom = useRef<number | null>(null)
  const [titleDragOver, setTitleDragOver] = useState<number | null>(null)
  const [syncMsgThresholdMb, setSyncMsgThresholdMbState] = useState(
    DEFAULT_SYNC_MESSAGE_SIZE_THRESHOLD_MB,
  )
  const [syncConcurrency, setSyncConcurrency] = useState(DEFAULT_SYNC_PLATFORM_CONCURRENCY)
  const [serverUrlInput, setServerUrlInput] = useState('')
  const serverUrlTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cacheLimitTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const syncThresholdTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const syncConcurrencyTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const refreshLocalMdCacheBytes = () => {
    getLocalMdCacheBytes().then(setLocalMdCacheBytes)
  }

  useEffect(() => {
    chrome.runtime.sendMessage({ type: 'MCP_STATUS' }, (response) => {
      if (response && !response.error) {
        setMcpStatus({
          enabled: response.enabled ?? false,
          connected: response.connected ?? false,
          token: response.token,
          serverUrl: response.serverUrl,
        })
        setServerUrlInput(response.serverUrl || '')
      }
    })

    chrome.storage.local.get('floatingButtonEnabled', (result) => {
      setFloatingButtonEnabled(result.floatingButtonEnabled ?? false)
    })

    chrome.storage.local.get('openChangelogOnUpdate', (result) => {
      setOpenChangelogOnUpdate(result.openChangelogOnUpdate !== false)
    })

    chrome.storage.local.get('realtimeDetect', (result) => {
      setRealtimeDetect(result.realtimeDetect ?? true)
    })

    getTabAuthAutoDetectIds().then(setTabAuthAutoIdsState)

    initAdapters().then(() => {
      const idSet = new Set(getTabAuthPlatformIds())
      const options = getAllPlatformMetas()
        .filter(m => idSet.has(m.id))
        .map(m => ({ id: m.id, name: m.name }))
      // 保持与 TAB_AUTH 列表顺序一致
      const order = getTabAuthPlatformIds()
      options.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
      setTabAuthOptions(options)
    })

    getLocalMdCacheLimit().then(setLocalMdCacheLimitState)
    getLocalMdTitleOrder().then(setLocalMdTitleOrderState)
    getSyncMessageSizeThresholdMb().then(setSyncMsgThresholdMbState)
    getSyncPlatformConcurrency().then(setSyncConcurrency)
    refreshLocalMdCacheBytes()
  }, [])

  useEffect(() => {
    if (!mcpStatus.enabled) return

    chrome.runtime.sendMessage({ type: 'MCP_WATCH_START' })

    const interval = setInterval(() => {
      chrome.runtime.sendMessage({ type: 'MCP_STATUS' }, (response) => {
        if (response && !response.error) {
          setMcpStatus(prev => ({ ...prev, connected: response.connected ?? false }))
        }
      })
    }, 3000)

    return () => {
      clearInterval(interval)
      chrome.runtime.sendMessage({ type: 'MCP_WATCH_STOP' })
    }
  }, [mcpStatus.enabled])

  const toggleMcp = async () => {
    setLoading(true)
    const action = mcpStatus.enabled ? 'MCP_DISABLE' : 'MCP_ENABLE'

    if (!mcpStatus.enabled) {
      trackFeatureDiscovery('mcp', 'settings').catch(() => {})
    }

    chrome.runtime.sendMessage({ type: action }, (response) => {
      setLoading(false)
      if (response?.success) {
        setMcpStatus(prev => ({
          ...prev,
          enabled: !prev.enabled,
          connected: false,
          token: response.token,
        }))
      }
    })
  }

  const handleServerUrlChange = (value: string) => {
    setServerUrlInput(value)
    if (serverUrlTimer.current) {
      clearTimeout(serverUrlTimer.current)
    }
    serverUrlTimer.current = setTimeout(() => {
      chrome.runtime.sendMessage({
        type: 'MCP_SET_SERVER_URL',
        payload: { url: value.trim() },
      })
      setMcpStatus(prev => ({ ...prev, serverUrl: value.trim() }))
    }, 800)
  }

  const toggleFloatingButton = () => {
    const next = !floatingButtonEnabled
    setFloatingButtonEnabled(next)
    chrome.storage.local.set({ floatingButtonEnabled: next })
  }

  const toggleOpenChangelogOnUpdate = () => {
    const next = !openChangelogOnUpdate
    setOpenChangelogOnUpdate(next)
    chrome.storage.local.set({ openChangelogOnUpdate: next })
  }

  const toggleRealtimeDetect = () => {
    if (realtimeDetect === null) return
    const next = !realtimeDetect
    setRealtimeDetect(next)
    chrome.storage.local.set({ realtimeDetect: next })
  }

  const toggleTabAuthAutoId = (platformId: string) => {
    const set = new Set(tabAuthAutoIds)
    if (set.has(platformId)) set.delete(platformId)
    else set.add(platformId)
    const next = getTabAuthPlatformIds().filter(id => set.has(id))
    setTabAuthAutoIdsState(next)
    setTabAuthAutoDetectIds(next).catch(() => {})
  }

  const handleCacheLimitChange = (value: string) => {
    const parsed = Number(value)
    if (!Number.isFinite(parsed)) return
    const next = Math.min(
      MAX_LOCAL_MD_CACHE_LIMIT,
      Math.max(MIN_LOCAL_MD_CACHE_LIMIT, Math.round(parsed))
    )
    setLocalMdCacheLimitState(next)
    if (cacheLimitTimer.current) clearTimeout(cacheLimitTimer.current)
    cacheLimitTimer.current = setTimeout(() => {
      setLocalMdCacheLimit(next).then((limit) => {
        setLocalMdCacheLimitState(limit)
        refreshLocalMdCacheBytes()
      })
    }, 400)
  }

  const handleClearLocalMdCache = async () => {
    await clearLocalMdCache()
    setLocalMdCacheBytes(0)
    setCacheClearHint('已清空本地 Markdown 缓存')
    setTimeout(() => setCacheClearHint(null), 2000)
  }

  const persistTitleOrder = (next: LocalMdTitleKey[]) => {
    setLocalMdTitleOrderState(next)
    setLocalMdTitleOrder(next).then(setLocalMdTitleOrderState)
  }

  const handleTitleReorder = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0) return
    const next = [...localMdTitleOrder]
    const [item] = next.splice(from, 1)
    next.splice(to, 0, item)
    persistTitleOrder(next)
  }

  const handleTitleOrderReset = () => {
    persistTitleOrder([...DEFAULT_LOCAL_MD_TITLE_ORDER])
  }

  const handleSyncThresholdChange = (value: string) => {
    const parsed = Number(value)
    if (!Number.isFinite(parsed)) return
    const next = Math.min(
      MAX_SYNC_MESSAGE_SIZE_THRESHOLD_MB,
      Math.max(MIN_SYNC_MESSAGE_SIZE_THRESHOLD_MB, Math.round(parsed)),
    )
    setSyncMsgThresholdMbState(next)
    if (syncThresholdTimer.current) clearTimeout(syncThresholdTimer.current)
    syncThresholdTimer.current = setTimeout(() => {
      setSyncMessageSizeThresholdMb(next).then(setSyncMsgThresholdMbState)
    }, 400)
  }

  const handleSyncConcurrencyChange = (value: string) => {
    const parsed = Number(value)
    if (!Number.isFinite(parsed)) return
    const next = Math.min(
      MAX_SYNC_PLATFORM_CONCURRENCY,
      Math.max(MIN_SYNC_PLATFORM_CONCURRENCY, Math.round(parsed)),
    )
    setSyncConcurrency(next)
    if (syncConcurrencyTimer.current) clearTimeout(syncConcurrencyTimer.current)
    syncConcurrencyTimer.current = setTimeout(() => {
      setSyncPlatformConcurrency(next).then(setSyncConcurrency)
    }, 400)
  }

  return (
    <div className="page-root flex flex-col h-[500px]">
      <SubPageHeader title="设置" onBack={() => navigate('/')} />

      <div className="px-4 pt-2 pb-1">
        <div className="flex gap-1 p-0.5 rounded-lg bg-muted/70">
          {SETTINGS_TABS.map(t => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={cn(
                'flex-1 py-1.5 rounded-md text-xs font-medium transition-colors',
                tab === t.id
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 pt-2 space-y-3">
        {tab === 'general' && (
          <>
            <SettingRow
              title="悬浮同步按钮"
              desc="网页右下角快捷同步"
            >
              <Toggle on={floatingButtonEnabled} onClick={toggleFloatingButton} />
            </SettingRow>

            <SettingRow
              title="更新后打开更新说明"
              desc="扩展更新或开发者重载时自动打开更新日志页；可关闭以免打扰"
            >
              <Toggle on={openChangelogOnUpdate} onClick={toggleOpenChangelogOnUpdate} />
            </SettingRow>

            <SettingRow
              title="实时检测文章"
              desc="关闭后首页不会随切页自动检测；开启后可由顶栏雷达控制"
            >
              <Toggle
                on={realtimeDetect === true}
                onClick={toggleRealtimeDetect}
                disabled={realtimeDetect === null}
              />
            </SettingRow>

            <div className="card-soft p-3 space-y-2">
              <div className="min-w-0">
                <p className="text-sm font-medium">开标签平台登录态自动检测</p>
                <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                  仅列出仍需开标签做登录检测的平台（已改 SW 检测的不会出现）。勾选后全量/TTL 刷新可能新建检测标签；未勾选则 TTL 内沿用上次登录态，过期需手动重检。默认勾选火山引擎便于验证。与上方「实时检测文章」无关。
                </p>
              </div>
              {tabAuthOptions.length === 0 ? (
                <p className="text-xs text-muted-foreground">暂无需要开标签鉴权的平台</p>
              ) : (
                <ul className="space-y-1.5 pt-0.5">
                  {tabAuthOptions.map(opt => {
                    const checked = tabAuthAutoIds.includes(opt.id)
                    return (
                      <li key={opt.id}>
                        <label className="flex items-center gap-2 text-sm cursor-pointer select-none rounded-md px-1 py-0.5 hover:bg-muted/60">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleTabAuthAutoId(opt.id)}
                            className="h-3.5 w-3.5 rounded border-border text-primary focus:ring-primary/40"
                          />
                          <span className="truncate">{opt.name}</span>
                        </label>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>

            <div className="card-soft p-3 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium">同步消息体积阈值（MB）</p>
                  <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                    超过后正文经本地存储传递，避免消息体积上限。默认{' '}
                    {DEFAULT_SYNC_MESSAGE_SIZE_THRESHOLD_MB}。
                  </p>
                </div>
                <input
                  type="number"
                  min={MIN_SYNC_MESSAGE_SIZE_THRESHOLD_MB}
                  max={MAX_SYNC_MESSAGE_SIZE_THRESHOLD_MB}
                  value={syncMsgThresholdMb}
                  onChange={(e) => handleSyncThresholdChange(e.target.value)}
                  className="input-soft w-16 text-center font-mono tabular-nums"
                />
              </div>
            </div>
          </>
        )}

        {tab === 'platform' && (
          <>
            <div className="card-soft p-3 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium">同步并发数</p>
                  <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                    同时处理的平台数量。范围 {MIN_SYNC_PLATFORM_CONCURRENCY}–
                    {MAX_SYNC_PLATFORM_CONCURRENCY}，默认 {DEFAULT_SYNC_PLATFORM_CONCURRENCY}。
                  </p>
                </div>
                <input
                  type="number"
                  min={MIN_SYNC_PLATFORM_CONCURRENCY}
                  max={MAX_SYNC_PLATFORM_CONCURRENCY}
                  value={syncConcurrency}
                  onChange={(e) => handleSyncConcurrencyChange(e.target.value)}
                  className="input-soft w-16 text-center font-mono tabular-nums"
                />
              </div>
            </div>

            <section className="space-y-2">
              <button
                type="button"
                onClick={() => setGroupsOpen(o => !o)}
                className="flex w-full items-center gap-1.5 px-0.5 text-left"
              >
                <h3 className="text-xs font-semibold text-muted-foreground flex-1">自定义分组</h3>
                <ChevronDown
                  className={cn(
                    'w-3.5 h-3.5 text-muted-foreground transition-transform',
                    groupsOpen && 'rotate-180',
                  )}
                />
              </button>
              {groupsOpen && <UserPlatformGroupsSection />}
            </section>
          </>
        )}

        {tab === 'advanced' && (
          <>
            <section className="space-y-2">
              <h3 className="text-xs font-semibold text-muted-foreground px-0.5">同步桥接</h3>

              <div className="card-soft flex items-center justify-between gap-3 p-3">
                <div className="flex items-center gap-2 min-w-0">
                  {mcpStatus.connected ? (
                    <PlugZap className="w-5 h-5 text-primary flex-shrink-0" />
                  ) : (
                    <Plug className="w-5 h-5 text-muted-foreground flex-shrink-0" />
                  )}
                  <div className="min-w-0">
                    <p className="text-sm font-medium">CLI / MCP 连接</p>
                    <p className="text-xs text-muted-foreground">
                      {mcpStatus.enabled
                        ? mcpStatus.connected
                          ? '已连接'
                          : '等待连接...'
                        : '未启用'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 flex-shrink-0">
                  {mcpStatus.enabled && (
                    <span
                      className={cn(
                        'text-[10px] font-medium px-1.5 py-0.5 rounded-full',
                        mcpStatus.connected
                          ? 'bg-primary/15 text-primary'
                          : 'bg-muted text-muted-foreground',
                      )}
                    >
                      {mcpStatus.connected ? '在线' : '离线'}
                    </span>
                  )}
                  <Toggle on={mcpStatus.enabled} onClick={toggleMcp} disabled={loading} />
                </div>
              </div>

              {mcpStatus.enabled && (
                <div className="card-soft p-3 space-y-2">
                  <p className="text-xs text-muted-foreground">
                    供 CLI 和 MCP Server 通过 WebSocket 桥接同步文章
                  </p>
                  {mcpStatus.token && (
                    <div>
                      <p className="text-[11px] text-muted-foreground mb-1">Token</p>
                      <code className="block bg-muted/50 p-1.5 rounded-md text-[11px] break-all select-all border border-border/60">
                        {mcpStatus.token}
                      </code>
                    </div>
                  )}
                  <div>
                    <p className="text-[11px] text-muted-foreground mb-1">服务器地址（留空使用本地默认）</p>
                    <input
                      type="text"
                      value={serverUrlInput}
                      onChange={(e) => handleServerUrlChange(e.target.value)}
                      placeholder="ws://localhost:9527"
                      className="input-soft font-mono"
                    />
                  </div>
                </div>
              )}
            </section>

            <section className="space-y-2">
              <h3 className="text-xs font-semibold text-muted-foreground px-0.5">本地导入</h3>

              <div className="card-soft p-3 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">标题来源</p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      拖拽调整顺序，从上到下优先
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleTitleOrderReset}
                    className="flex-shrink-0 text-xs text-primary hover:underline"
                  >
                    恢复默认
                  </button>
                </div>
                <ul className="space-y-1">
                  {localMdTitleOrder.map((key, index) => (
                    <li
                      key={key}
                      draggable
                      onDragStart={() => {
                        titleDragFrom.current = index
                        setTitleDragOver(null)
                      }}
                      onDragEnter={() => setTitleDragOver(index)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        const from = titleDragFrom.current
                        if (from != null) handleTitleReorder(from, index)
                        titleDragFrom.current = null
                        setTitleDragOver(null)
                      }}
                      onDragEnd={() => {
                        titleDragFrom.current = null
                        setTitleDragOver(null)
                      }}
                      className={cn(
                        'flex items-center gap-2 rounded-md border border-border/60 bg-background px-2 py-1.5 text-sm cursor-grab active:cursor-grabbing',
                        titleDragOver === index && 'border-primary/50 bg-primary/5',
                      )}
                    >
                      <GripVertical className="w-3.5 h-3.5 text-muted-foreground/50 flex-shrink-0" />
                      <span className="text-xs text-muted-foreground tabular-nums w-4">
                        {index + 1}
                      </span>
                      <span className="min-w-0 truncate">{TITLE_SOURCE_LABELS[key]}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="card-soft p-3 space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">Markdown 缓存条数</p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      默认 {DEFAULT_LOCAL_MD_CACHE_LIMIT}；当前占用{' '}
                      <span className="tabular-nums">{formatCacheBytes(localMdCacheBytes)}</span>
                    </p>
                  </div>
                  <input
                    type="number"
                    min={MIN_LOCAL_MD_CACHE_LIMIT}
                    max={MAX_LOCAL_MD_CACHE_LIMIT}
                    value={localMdCacheLimit}
                    onChange={(e) => handleCacheLimitChange(e.target.value)}
                    className="input-soft w-16 text-center font-mono tabular-nums"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleClearLocalMdCache}
                  className="text-xs text-muted-foreground hover:text-destructive transition-colors"
                >
                  清空本地 Markdown 缓存
                </button>
                {cacheClearHint && (
                  <p className="text-[11px] text-primary">{cacheClearHint}</p>
                )}
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  )
}
