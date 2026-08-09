/**
 * 适配器系统初始化
 */
import {
  adapterRegistry,
  type AuthMode,
  type PlatformAdapter,
  type PlatformMeta,
  type Article,
  type SyncResult,
} from '@mediasync/core'
import { getTabAuthAutoDetectIds } from '../lib/tab-auth-auto-detect'
import {
  getTabAuthPlatformIds as listTabAuthPlatformIds,
  isTabAuthPlatform,
} from '../lib/tab-auth-platforms'
import { createExtensionRuntime } from '../runtime/extension'
import { createLogger } from '../lib/logger'
import { getSyncPlatformConcurrency } from '../lib/sync-concurrency'
import {
  trackSyncStart,
  trackPlatformSync,
  trackSyncComplete,
  inferErrorType,
  trackPlatformCombination,
  trackUsageTime,
  updateCumulativeStats,
  trackMilestone,
  trackAuthCheck,
} from '../lib/analytics'

// 导入代码适配器 - 从 core 包
import {
  DoubanAdapter,
  XueqiuAdapter,
  SohuAdapter,
  WoshipmAdapter,
  ZhihuAdapter,
  JuejinAdapter,
  CSDNAdapter,
  WeiboAdapter,
  BilibiliAdapter,
  BaijiahaoAdapter,
  YuqueAdapter,
  WeixinAdapter,
  Cto51Adapter,
  ImoocAdapter,
  OschinaAdapter,
  SegmentfaultAdapter,
  CnblogsAdapter,
  EastmoneyAdapter,
  DaYuAdapter,
  NeteaseAdapter,
  JianshuAdapter,
  YidianAdapter,
  HupuAdapter,
  MeipianAdapter,
  QiehaoAdapter,
  InfoqAdapter,
  XiaohongshuAdapter,
  RedditAdapter,
  VolcengineAdapter,
  TencentCloudAdapter,
  QianfanAdapter,
  ModelscopeAdapter,
  AliyunDeveloperAdapter,
  BaiduDeveloperAdapter,
  V2exAdapter,
} from '@mediasync/core'

// 私有适配器 - private/ 目录通过 git submodule 管理
const privateModules = import.meta.glob<Record<string, unknown>>(
  '@mediasync/core/adapters/platforms/private/*.ts',
  { eager: true }
)

// 适配器构造函数类型
type AdapterConstructor = new (...args: unknown[]) => PlatformAdapter

// 从 glob 结果中提取适配器类
function getPrivateAdapters(): AdapterConstructor[] {
  const adapters: AdapterConstructor[] = []
  for (const mod of Object.values(privateModules)) {
    for (const [name, exported] of Object.entries(mod as Record<string, unknown>)) {
      // 检查是否是类（函数）且名称以 Adapter 结尾
      if (typeof exported === 'function' && name.endsWith('Adapter')) {
        try {
          // 尝试实例化检查是否有 meta 属性
          const instance = new (exported as AdapterConstructor)()
          if (instance && (instance as unknown as { meta?: unknown }).meta) {
            adapters.push(exported as AdapterConstructor)
          }
        } catch {
          // 实例化失败，跳过（文件可能不存在或格式不对）
        }
      }
    }
  }
  return adapters
}

// 所有适配器类列表
const ADAPTER_CLASSES: AdapterConstructor[] = [
  ZhihuAdapter,
  JuejinAdapter,
  WeiboAdapter,
  BilibiliAdapter,
  BaijiahaoAdapter,
  CSDNAdapter,
  YuqueAdapter,
  DoubanAdapter,
  SohuAdapter,
  XueqiuAdapter,
  WeixinAdapter,
  WoshipmAdapter,
  Cto51Adapter,
  ImoocAdapter,
  OschinaAdapter,
  SegmentfaultAdapter,
  CnblogsAdapter,
  EastmoneyAdapter,
  DaYuAdapter,
  NeteaseAdapter,
  JianshuAdapter,
  YidianAdapter,
  HupuAdapter,
  MeipianAdapter,
  QiehaoAdapter,
  InfoqAdapter,
  XiaohongshuAdapter,
  RedditAdapter,
  VolcengineAdapter,
  TencentCloudAdapter,
  QianfanAdapter,
  ModelscopeAdapter,
  AliyunDeveloperAdapter,
  BaiduDeveloperAdapter,
  V2exAdapter,
  ...getPrivateAdapters(),
]

/** 会开标签鉴权的平台 → 注册时的 authMode */
const TAB_AUTH_MODE_BY_ID: Record<string, AuthMode> = {
  meipian: 'page-context',
  xiaohongshu: 'page-context',
  qiehao: 'page-context',
  volcengine: 'hybrid',
  'baidu-developer': 'hybrid',
  'aliyun-developer': 'hybrid',
  v2ex: 'hybrid',
}

// 适配器注册条目 (类型安全)
interface AdapterEntry {
  meta: PlatformMeta
  factory: () => PlatformAdapter
  preprocessConfig?: Record<string, unknown>
  authMode?: AuthMode
}

// 生成适配器注册条目（包含 preprocessConfig / authMode）
const adapterEntries: AdapterEntry[] = ADAPTER_CLASSES.map(AdapterClass => {
  const instance = new AdapterClass()
  const id = instance.meta.id
  const pi = instance as unknown as {
    preprocessConfig?: Record<string, unknown>
  }
  return {
    meta: instance.meta,
    factory: () => new AdapterClass(),
    preprocessConfig: pi.preprocessConfig,
    authMode: TAB_AUTH_MODE_BY_ID[id],
  }
})

const logger = createLogger('MediaSync')

// 运行时实例
const runtime = createExtensionRuntime()

// 是否已初始化
let initialized = false

/**
 * 初始化适配器系统
 */
export async function initAdapters(): Promise<void> {
  if (initialized) return

  // 设置运行时
  adapterRegistry.setRuntime(runtime)

  // 注册所有适配器
  for (const entry of adapterEntries) {
    try {
      adapterRegistry.register(entry)
    } catch (error) {
      logger.error('Failed to register adapter:', error)
    }
  }

  initialized = true
}

/**
 * 获取适配器
 */
export async function getAdapter(platformId: string): Promise<PlatformAdapter | null> {
  await initAdapters()
  return adapterRegistry.get(platformId)
}

/**
 * 获取所有平台元信息
 */
export function getAllPlatformMetas() {
  return adapterRegistry.getAllMeta()
}

/**
 * 获取平台档案（meta / category / preprocessConfig / authMode）
 */
export function getPlatformProfile(platformId: string) {
  return adapterRegistry.getProfile(platformId)
}

/**
 * 获取平台的预处理配置
 */
export function getPlatformPreprocessConfig(platformId: string) {
  return adapterRegistry.getPreprocessConfig(platformId)
}

/**
 * 获取多个平台的预处理配置
 */
export function getPlatformPreprocessConfigs(platformIds: string[]) {
  return adapterRegistry.getPreprocessConfigs(platformIds)
}

// 缓存配置
const AUTH_CACHE_KEY = 'authCache'
const AUTH_CACHE_TTL_AUTHENTICATED = 5 * 60 * 1000 // 已登录：5 分钟缓存
const AUTH_CACHE_TTL_UNAUTHENTICATED = 30 * 1000 // 未登录：30 秒缓存（用户可能随时登录）
const AUTH_CHECK_CONCURRENCY = 5 // 并行检查数量
const AUTH_CHECK_TIMEOUT = 20 * 1000 // 单个平台认证检查超时：20 秒（含页面探测/开标签）
const PUBLISH_TIMEOUT = 10 * 60 * 1000 // 单个平台发布超时：10 分钟（包含图片上传）

/**
 * 依赖打开标签进行鉴权的平台 id 列表（调度与设置 UI 共用）
 */
export function getTabAuthPlatformIds(): string[] {
  return listTabAuthPlatformIds()
}

/**
 * 依赖打开标签进行鉴权的平台：默认不自动真检；设置中勾选的平台可在全量/TTL 时真检。
 * 仅单平台手动 CHECK_AUTH（checkPlatformAuth）时始终允许真检。
 * ID 列表见 lib/tab-auth-platforms.ts（与 UI「重检」入口共用）。
 */

/**
 * 带超时的 Promise 包装
 */
function withTimeout<T>(promise: Promise<T>, ms: number, errorMessage: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(errorMessage))
    }, ms)

    promise
      .then(result => {
        clearTimeout(timer)
        resolve(result)
      })
      .catch(error => {
        clearTimeout(timer)
        reject(error)
      })
  })
}

/**
 * 检查平台登录状态（强制实时检测，并更新认证缓存）
 */
function logAuthDetect(
  platformId: string,
  opts: {
    detectMethod?: string
    isAuthenticated: boolean
    source: 'live' | 'cache' | 'skipped'
    error?: string
  },
) {
  const method = opts.detectMethod || (opts.source === 'cache' ? 'cache' : 'unspecified')
  logger.info(
    `[auth-detect] ${platformId} method=${method} source=${opts.source} ok=${opts.isAuthenticated}` +
      (opts.error ? ` error=${opts.error}` : ''),
  )
}

export async function checkPlatformAuth(platformId: string) {
  const adapter = await getAdapter(platformId)
  if (!adapter) {
    return { isAuthenticated: false, error: 'Platform not found' }
  }
  try {
    const auth = await withTimeout(
      adapter.checkAuth(),
      AUTH_CHECK_TIMEOUT,
      `认证检查超时（${AUTH_CHECK_TIMEOUT / 1000}秒）`
    )
    logAuthDetect(platformId, {
      detectMethod: auth.detectMethod,
      isAuthenticated: auth.isAuthenticated,
      source: 'live',
      error: auth.error,
    })
    const cache = await getCachedAuth()
    cache[platformId] = {
      isAuthenticated: auth.isAuthenticated,
      username: auth.username,
      error: auth.error,
      timestamp: Date.now(),
    }
    await setCachedAuth(cache)
    trackAuthCheck(platformId, auth.isAuthenticated).catch(() => {})
    return auth
  } catch (error) {
    const message = (error as Error).message
    logAuthDetect(platformId, {
      detectMethod: 'error',
      isAuthenticated: false,
      source: 'live',
      error: message,
    })
    const cache = await getCachedAuth()
    cache[platformId] = {
      isAuthenticated: false,
      error: message,
      timestamp: Date.now(),
    }
    await setCachedAuth(cache)
    return { isAuthenticated: false, error: message }
  }
}

interface AuthCacheItem {
  isAuthenticated: boolean
  username?: string
  error?: string
  timestamp: number
}

interface AuthCache {
  [platformId: string]: AuthCacheItem
}

/**
 * 获取缓存的认证状态
 */
async function getCachedAuth(): Promise<AuthCache> {
  try {
    const storage = await chrome.storage.local.get(AUTH_CACHE_KEY)
    return storage[AUTH_CACHE_KEY] || {}
  } catch {
    return {}
  }
}

/**
 * 保存认证状态到缓存
 */
async function setCachedAuth(cache: AuthCache): Promise<void> {
  await chrome.storage.local.set({ [AUTH_CACHE_KEY]: cache })
}

/**
 * 清除认证缓存
 */
export async function clearAuthCache(): Promise<void> {
  await chrome.storage.local.remove(AUTH_CACHE_KEY)
}

/**
 * 检查所有平台登录状态（带缓存，并行检查）
 */
export async function checkAllPlatformsAuth(forceRefresh = false) {
  await initAdapters()

  const metas = adapterRegistry.getAllMeta()
  const cache = await getCachedAuth()
  const now = Date.now()
  const results: Array<PlatformMeta & { isAuthenticated: boolean; username?: string; error?: string }> = []
  const needsCheck: PlatformMeta[] = [] // 需要实际检查的平台
  const tabAuthAutoIds = new Set(await getTabAuthAutoDetectIds())

  logger.debug(
    ' Checking auth for platforms:',
    metas.map(m => m.id),
    forceRefresh ? '(force refresh)' : '',
    tabAuthAutoIds.size > 0 ? `(tab-auth auto: ${[...tabAuthAutoIds].join(',')})` : '(tab-auth auto: none)',
  )

  // 第一步：分离缓存命中和需要检查的平台
  for (const meta of metas) {
    const cached = cache[meta.id]

    // 会开标签鉴权且未勾选自动检测：不真检；TTL 内沿用缓存（忽略 forceRefresh），过期需手动重检
    if (isTabAuthPlatform(meta.id) && !tabAuthAutoIds.has(meta.id)) {
      const cacheTTL = cached?.isAuthenticated
        ? AUTH_CACHE_TTL_AUTHENTICATED
        : AUTH_CACHE_TTL_UNAUTHENTICATED
      const cacheValid = !!cached && now - cached.timestamp < cacheTTL
      if (cacheValid && cached) {
        logAuthDetect(meta.id, {
          detectMethod: 'cache',
          isAuthenticated: cached.isAuthenticated,
          source: 'cache',
        })
        results.push({
          ...meta,
          isAuthenticated: cached.isAuthenticated,
          username: cached.username,
          error: cached.error,
        })
      } else {
        logAuthDetect(meta.id, {
          detectMethod: 'manual-required',
          isAuthenticated: false,
          source: 'skipped',
          error: '请手动重新检测登录状态',
        })
        // 过期则改写缓存为未登录，避免 platformListCache / 下次首屏继续假绿
        cache[meta.id] = {
          isAuthenticated: false,
          error: '请手动重新检测登录状态',
          timestamp: now,
        }
        results.push({
          ...meta,
          isAuthenticated: false,
          error: '请手动重新检测登录状态',
        })
      }
      continue
    }

    const cacheTTL = cached?.isAuthenticated ? AUTH_CACHE_TTL_AUTHENTICATED : AUTH_CACHE_TTL_UNAUTHENTICATED
    // forceRefresh：未登录仍强制重检（用户可能刚登录）；已登录且未过期则沿用缓存，避免 SW 偶发失败冲掉绿勾
    const cacheValid =
      !!cached &&
      now - cached.timestamp < cacheTTL &&
      (!forceRefresh || !!cached.isAuthenticated)

    if (cacheValid) {
      logAuthDetect(meta.id, {
        detectMethod: 'cache',
        isAuthenticated: !!cached!.isAuthenticated,
        source: 'cache',
      })
      results.push({
        ...meta,
        isAuthenticated: cached!.isAuthenticated,
        username: cached!.username,
        error: cached!.error,
      })
    } else {
      needsCheck.push(meta)
    }
  }

  // 第二步：并行检查需要刷新的平台（分批，每批 AUTH_CHECK_CONCURRENCY 个）
  if (needsCheck.length > 0) {
    logger.debug(` Need to check ${needsCheck.length} platforms in parallel`)

    for (let i = 0; i < needsCheck.length; i += AUTH_CHECK_CONCURRENCY) {
      const batch = needsCheck.slice(i, i + AUTH_CHECK_CONCURRENCY)
      const batchResults = await Promise.all(batch.map(async (meta) => {
        try {
          const adapter = await adapterRegistry.get(meta.id)
          if (adapter) {
            logger.debug(` Checking auth for ${meta.id}...`)
            const auth = await withTimeout(
              adapter.checkAuth(),
              AUTH_CHECK_TIMEOUT,
              `认证检查超时（${AUTH_CHECK_TIMEOUT / 1000}秒）`
            )
            const prev = cache[meta.id]
            const keepPrevAuth =
              !auth.isAuthenticated &&
              !!prev?.isAuthenticated &&
              now - prev.timestamp < AUTH_CACHE_TTL_AUTHENTICATED

            if (keepPrevAuth && prev) {
              logAuthDetect(meta.id, {
                detectMethod: 'cache-keep',
                isAuthenticated: true,
                source: 'cache',
                error: auth.error || 'live check failed; keep previous auth',
              })
              return {
                ...meta,
                isAuthenticated: true,
                username: prev.username,
                error: prev.error,
              }
            }

            logAuthDetect(meta.id, {
              detectMethod: auth.detectMethod,
              isAuthenticated: auth.isAuthenticated,
              source: 'live',
              error: auth.error,
            })

            // 追踪认证检查
            trackAuthCheck(meta.id, auth.isAuthenticated).catch(() => {})

            // 更新缓存
            cache[meta.id] = {
              isAuthenticated: auth.isAuthenticated,
              username: auth.username,
              error: auth.error,
              timestamp: now,
            }

            return {
              ...meta,
              isAuthenticated: auth.isAuthenticated,
              username: auth.username,
              error: auth.error,
            }
          }
          return { ...meta, isAuthenticated: false, error: 'Adapter not found' }
        } catch (error) {
          logger.error(`${meta.id} auth error:`, error)
          const prev = cache[meta.id]
          if (prev?.isAuthenticated && now - prev.timestamp < AUTH_CACHE_TTL_AUTHENTICATED) {
            logAuthDetect(meta.id, {
              detectMethod: 'cache-keep',
              isAuthenticated: true,
              source: 'cache',
              error: (error as Error).message,
            })
            return {
              ...meta,
              isAuthenticated: true,
              username: prev.username,
              error: prev.error,
            }
          }

          logAuthDetect(meta.id, {
            detectMethod: 'error',
            isAuthenticated: false,
            source: 'live',
            error: (error as Error).message,
          })

          // 缓存错误状态
          cache[meta.id] = {
            isAuthenticated: false,
            error: (error as Error).message,
            timestamp: now,
          }

          return {
            ...meta,
            isAuthenticated: false,
            error: (error as Error).message,
          }
        }
      }))
      results.push(...batchResults)
    }
  }

  // 保存更新后的缓存
  await setCachedAuth(cache)

  // 追踪首次平台登录里程碑
  const hasLoggedIn = results.some(r => r.isAuthenticated)
  if (hasLoggedIn) {
    trackMilestone('first_platform_login').catch(() => {})
  }

  return results
}

/**
 * 图片进度回调类型
 */
export type ImageProgressCallback = (platform: string, current: number, total: number) => void

/**
 * 同步阶段类型
 */
export type SyncStage = 'starting' | 'uploading_images' | 'saving' | 'completed' | 'failed'

/**
 * 详细同步进度类型
 */
export interface SyncDetailProgress {
  platform: string
  platformName: string
  stage: SyncStage
  // 图片上传进度（uploading_images 阶段）
  imageProgress?: { current: number; total: number }
  // 同步结果（completed/failed 阶段）
  result?: SyncResult
  // 错误信息（failed 阶段）
  error?: string
}

/**
 * 同步进度回调类型
 */
export interface SyncCallbacks {
  onResult?: (result: SyncResult) => void
  onImageProgress?: ImageProgressCallback
  // 新增：详细进度回调
  onDetailProgress?: (progress: SyncDetailProgress) => void
}

/**
 * 同步文章到平台
 */
export async function syncToPlatform(
  platformId: string,
  article: Article,
  options?: { draftOnly?: boolean },
  onImageProgress?: ImageProgressCallback
): Promise<SyncResult> {
  const adapter = await getAdapter(platformId)
  if (!adapter) {
    return {
      platform: platformId,
      success: false,
      error: 'Platform not found',
      timestamp: Date.now(),
    }
  }

  try {
    // 使用平台特定的预处理内容（如果有）
    let platformArticle = article
    const platformContents = (article as any).platformContents as Record<string, { html: string; markdown: string }> | undefined
    if (platformContents?.[platformId]) {
      const content = platformContents[platformId]
      platformArticle = {
        ...article,
        html: content.html,
        markdown: content.markdown,
      }
    }

    const supportsDraft = adapter.meta.capabilities.includes('draft')
    const draftOnly = options?.draftOnly ?? supportsDraft

    return await withTimeout(
      adapter.publish(platformArticle, {
        draftOnly,
        params: supportsDraft ? { mode: 'draft' as const } : { mode: 'publish' as const },
        onImageProgress: onImageProgress
          ? (current: number, total: number) => onImageProgress(platformId, current, total)
          : undefined,
      }),
      PUBLISH_TIMEOUT,
      `发布超时（${PUBLISH_TIMEOUT / 60000}分钟）`
    )
  } catch (error) {
    return {
      platform: platformId,
      success: false,
      error: (error as Error).message,
      timestamp: Date.now(),
    }
  }
}

// 同步取消控制
let syncAbortController: AbortController | null = null

/**
 * 取消正在进行的同步
 */
export function cancelSync(): boolean {
  if (syncAbortController) {
    syncAbortController.abort()
    syncAbortController = null
    return true
  }
  return false
}

/**
 * 检查同步是否正在进行
 */
export function isSyncing(): boolean {
  return syncAbortController !== null
}

/**
 * 同步文章到多个平台（并行，并发数来自设置，默认 2，支持取消）
 */
export async function syncToMultiplePlatforms(
  platformIds: string[],
  article: Article,
  callbacks?: SyncCallbacks,
  source = 'popup', // 来源：popup, weixin, weixin-editor, mcp 等
  concurrency?: number,
): Promise<SyncResult[]> {
  // 创建新的取消控制器
  syncAbortController = new AbortController()
  const signal = syncAbortController.signal

  const limit = Math.max(1, concurrency ?? await getSyncPlatformConcurrency())
  const results: SyncResult[] = []
  const startTime = Date.now()

  // 追踪同步开始
  trackSyncStart(source, platformIds).catch(() => {})

  // 追踪使用时段
  trackUsageTime().catch(() => {})

  // 追踪平台组合
  trackPlatformCombination(platformIds).catch(() => {})

  // 追踪首次同步尝试里程碑
  trackMilestone('first_sync_attempt').catch(() => {})

  // 获取平台名称的辅助函数
  const getPlatformName = (platformId: string): string => {
    const meta = getAllPlatformMetas().find(p => p.id === platformId)
    return meta?.name || platformId
  }

  // 同步单个平台并追踪
  const syncOne = async (platformId: string): Promise<SyncResult> => {
    const platformName = getPlatformName(platformId)

    // 检查是否已取消
    if (signal.aborted) {
      const cancelledResult: SyncResult = {
        platform: platformId,
        success: false,
        error: '已取消',
        timestamp: Date.now(),
      }
      callbacks?.onDetailProgress?.({
        platform: platformId,
        platformName,
        stage: 'failed',
        result: cancelledResult,
        error: '已取消',
      })
      return cancelledResult
    }

    // 通知开始同步
    callbacks?.onDetailProgress?.({
      platform: platformId,
      platformName,
      stage: 'starting',
    })

    const platformStartTime = Date.now()

    // 包装图片进度回调，同时触发 onDetailProgress
    const wrappedImageProgress: ImageProgressCallback | undefined = callbacks?.onImageProgress || callbacks?.onDetailProgress
      ? (platform, current, total) => {
          callbacks?.onImageProgress?.(platform, current, total)
          callbacks?.onDetailProgress?.({
            platform: platformId,
            platformName,
            stage: 'uploading_images',
            imageProgress: { current, total },
          })
          // 图片上传完成后，切换到 saving 阶段
          if (current === total && total > 0) {
            callbacks?.onDetailProgress?.({
              platform: platformId,
              platformName,
              stage: 'saving',
            })
          }
        }
      : undefined

    const result = await syncToPlatform(
      platformId,
      article,
      undefined,
      wrappedImageProgress
    )

    // 通知完成/失败
    callbacks?.onDetailProgress?.({
      platform: platformId,
      platformName,
      stage: result.success ? 'completed' : 'failed',
      result,
      error: result.error,
    })

    callbacks?.onResult?.(result)

    // 追踪单个平台同步结果
    const platformDuration = Date.now() - platformStartTime
    trackPlatformSync(source, platformId, result.success, {
      draftOnly: result.draftOnly,
      errorType: result.error ? inferErrorType(result.error) : undefined,
      duration: platformDuration,
    }).catch(() => {})

    return result
  }

  // 分批并行执行（每批最多 limit 个）
  for (let i = 0; i < platformIds.length; i += limit) {
    // 每批前检查是否取消
    if (signal.aborted) {
      // 剩余平台标记为已取消
      const remaining = platformIds.slice(i)
      for (const platformId of remaining) {
        const cancelledResult: SyncResult = {
          platform: platformId,
          success: false,
          error: '已取消',
          timestamp: Date.now(),
        }
        results.push(cancelledResult)
        callbacks?.onResult?.(cancelledResult)
      }
      break
    }

    const batch = platformIds.slice(i, i + limit)
    const batchResults = await Promise.all(batch.map(syncOne))
    results.push(...batchResults)
  }

  // 清除控制器
  syncAbortController = null

  // 追踪同步完成
  const successCount = results.filter(r => r.success).length
  const cancelledCount = results.filter(r => r.error === '已取消').length
  trackSyncComplete({
    source,
    total: results.length,
    success: successCount,
    failed: results.length - successCount - cancelledCount,
    platforms: platformIds,
    duration: Date.now() - startTime,
  }).catch(() => {})

  // 追踪首次同步成功里程碑
  if (successCount > 0) {
    trackMilestone('first_sync_success').catch(() => {})
  }

  // 更新累计统计（会自动触发里程碑检查）
  updateCumulativeStats(platformIds).catch(() => {})

  return results
}
