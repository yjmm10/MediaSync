/**
 * 腾讯云开发者社区适配器
 * https://cloud.tencent.com/developer/article/write-new
 *
 * - 登录检测：POST /developer/api/user/session（SW 优先）；失败再拉 creator HTML；不自动开页
 * - 草稿：POST /developer/api/article/addArticleDraft（Markdown 用 <!--markdown--> 包裹）
 * - 外链图：POST /developer/api/tools/save-http-image（本版本支持）
 * - 本地图（data URI / COS）：本版本暂不支持，正文中会剥离
 */
import { PipelineAdapter, type PublishContext } from '../pipeline'
import type { AuthResult, SyncResult, PlatformMeta, HeaderRule } from '../../types'
import type { ImageProcessOptions, ImageUploadResult } from '../code-adapter'
import { createLogger } from '../../lib/logger'

const logger = createLogger('TencentCloud')

const BASE = 'https://cloud.tencent.com'
const API = `${BASE}/developer/api`
const SESSION_URL = `${API}/user/session`
const WRITE_NEW_URL = `${BASE}/developer/article/write-new`
/** 任意云社区页均可复用（发布路径 / 已开标签） */
const PAGE_URL_PATTERN = '*://cloud.tencent.com/*'
/** 回退：创作中心页 HTML 判定登录 */
const CREATOR_URL = `${BASE}/developer/creator`
const AUTH_REFERER = `${BASE}/developer/`

/** SW fetch 常丢 SameSite Cookie，需从这些 domain 收集后经 DNR 注入 */
const COOKIE_DOMAINS = ['cloud.tencent.com', 'tencent.com']
const SESSION_COOKIE = 'qcommunity_session'
/** 仅注入与登录相关的 Cookie，避免 tencent.com 全量 Cookie 撑爆 DNR */
const COOKIE_NAME_ALLOW =
  /^(qcommunity_|qcloud_|qcmain|uin|skey|tinyid|loginType|refreshSession|ewpUid|intl|lastLoginIdentity|nick)/i

const SKIP_IMAGE_HOSTS = [
  'developer.qcloudimg.com',
  'ask.qcloudimg.com',
  'qcloudimg.com',
  // 覆盖 COS 直链（含私有桶签名 GET URL），避免二次转存
  'myqcloud.com',
]

/** plain 字段截断上限（全文再塞一遍易触发网关 1MB/413） */
const PLAIN_MAX = 4000
/** 草稿 JSON 建议上限（低于常见 1MB 网关） */
const PAYLOAD_MAX = 900_000

/** 去掉残留 data: 图，避免 base64 撑爆请求体 */
export function stripDataImages(markdown: string): string {
  return (markdown || '')
    .replace(/!\[[^\]]*\]\(data:[^)]+\)/gi, '')
    .replace(/<img\b[^>]*\bsrc=["']data:[^"']+["'][^>]*>/gi, '')
}

/** 去掉 Markdown 语法，生成 plain / summary */
export function buildPlainText(markdown: string): string {
  return (markdown || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]+`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/^[-*+]\s+/gm, '')
    .replace(/^\d+\.\s+/gm, '')
    .replace(/[*_~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Markdown 正文写入社区草稿时的包装格式 */
export function wrapMarkdownContent(markdown: string): string {
  return `<!--markdown-->\n${markdown}\n<!--/markdown-->`
}

/**
 * 解析腾讯云 ID 列表字段：仅保留有限正整数。
 * FM/UI 常传入名称字符串，Number(name)→NaN→JSON 成 null，接口报「参数错误」。
 */
export function parseNumericIds(values: Array<string | number> | undefined | null): number[] {
  if (!values?.length) return []
  const out: number[] = []
  for (const v of values) {
    if (typeof v === 'number') {
      if (Number.isFinite(v) && v > 0 && Number.isInteger(v)) out.push(v)
      continue
    }
    const s = String(v).trim()
    if (!/^\d+$/.test(s)) continue
    const n = Number(s)
    if (Number.isFinite(n) && n > 0) out.push(n)
  }
  return out
}

/**
 * 将 params.tags 拆成平台 tagIds（数字）与 longtailTag（文案）。
 * 已有 keywords 会与文案标签合并去重。
 */
export function splitTagParams(
  tags: string[] | undefined,
  existingKeywords?: string[] | null,
): { tagIds: number[]; longtailTag: string[] } {
  const tagIds: number[] = []
  const names: string[] = []
  for (const t of tags ?? []) {
    const s = String(t).trim()
    if (!s) continue
    if (/^\d+$/.test(s)) {
      const n = Number(s)
      if (n > 0) tagIds.push(n)
    } else {
      names.push(s)
    }
  }
  const seen = new Set<string>()
  const longtailTag: string[] = []
  for (const s of [...(existingKeywords ?? []), ...names]) {
    const key = s.trim()
    if (!key) continue
    const lower = key.toLowerCase()
    if (seen.has(lower)) continue
    seen.add(lower)
    longtailTag.push(key)
  }
  return { tagIds, longtailTag }
}

/**
 * 从 POST /developer/api/user/session 响应对齐登录态（字段放宽）。
 */
export function authFromSessionJson(raw: unknown): AuthResult | null {
  if (!raw || typeof raw !== 'object') return null
  const data = raw as Record<string, unknown>
  const code = data.code ?? data.retcode ?? data.retCode ?? data.status
  if (typeof code === 'number' && code !== 0) return null
  if (typeof code === 'string' && code !== '0' && code.toLowerCase() !== 'ok') return null

  const nested =
    (data.data && typeof data.data === 'object' ? (data.data as Record<string, unknown>) : null) ||
    (data.result && typeof data.result === 'object' ? (data.result as Record<string, unknown>) : null) ||
    (data.user && typeof data.user === 'object' ? (data.user as Record<string, unknown>) : null) ||
    data

  const isLogin = nested.isLogin ?? nested.login ?? nested.is_login ?? data.isLogin
  if (isLogin === false || isLogin === 0 || isLogin === 'false') return null

  const userId = String(
    nested.userId ??
      nested.user_id ??
      nested.uid ??
      nested.id ??
      nested.UserId ??
      '',
  ).trim()
  const username = String(
    nested.nickName ??
      nested.nickname ??
      nested.nick ??
      nested.userName ??
      nested.name ??
      nested.displayName ??
      '',
  ).trim()
  const avatar = String(nested.avatarUrl ?? nested.avatar ?? nested.headUrl ?? '').trim()

  // session 成功但字段极简：有登录 cookie 场景下 code=0 也算通过
  if (!userId && !username) {
    if (code === 0 || code === '0' || nested.session || nested.token) {
      return { isAuthenticated: true, username: '' }
    }
    return null
  }

  return {
    isAuthenticated: true,
    userId: userId || undefined,
    username: username || undefined,
    avatar: avatar || undefined,
  }
}

/**
 * 对齐 doocs/cose `detectTencentCloudUser`：
 * GET /developer/creator，用 HTML + 最终 URL 判定登录态。
 */
export function authFromCreatorHtml(
  html: string,
  finalUrl: string
): AuthResult | null {
  if (!finalUrl.includes('/creator')) return null
  if (
    html.includes('登录/注册') ||
    html.includes('"isLogin":false') ||
    html.includes('"login":false')
  ) {
    return null
  }

  const userInfoMatch =
    html.match(/"userInfo"\s*:\s*\{[^}]*"nickname"\s*:\s*"([^"]+)"[^}]*\}/) ||
    html.match(/"creatorInfo"\s*:\s*\{[^}]*"nickname"\s*:\s*"([^"]+)"[^}]*\}/) ||
    html.match(/"currentUser"\s*:\s*\{[^}]*"nickname"\s*:\s*"([^"]+)"[^}]*\}/)

  const creatorNicknameMatch =
    html.match(
      /class="creator-info[^"]*"[^>]*>[\s\S]*?<[^>]*class="[^"]*name[^"]*"[^>]*>([^<]+)</
    ) || html.match(/"isCreator"\s*:\s*true[\s\S]*?"nickname"\s*:\s*"([^"]+)"/)

  const nicknameMatch = userInfoMatch || creatorNicknameMatch
  const avatarMatch =
    html.match(/"userInfo"[\s\S]*?"avatarUrl"\s*:\s*"([^"]+)"/) ||
    html.match(/"avatar"\s*:\s*"(https?:\/\/[^"]+)"/)

  if (nicknameMatch?.[1]) {
    const uidMatch = html.match(/qct-uid="(\d+)"/)
    return {
      isAuthenticated: true,
      userId: uidMatch?.[1],
      username: nicknameMatch[1],
      avatar: avatarMatch?.[1] || undefined,
    }
  }

  if (html.includes('创作中心') || html.includes('我的文章')) {
    const uidMatch = html.match(/qct-uid="(\d+)"/)
    return {
      isAuthenticated: true,
      userId: uidMatch?.[1],
      username: uidMatch?.[1] ? `用户${uidMatch[1]}` : '',
    }
  }

  return null
}

export class TencentCloudAdapter extends PipelineAdapter {
  readonly meta: PlatformMeta = {
    id: 'tencentcloud',
    name: '腾讯云社区',
    icon: 'https://cloud.tencent.com/favicon.ico',
    homepage: `${BASE}/developer/article/write-new`,
    capabilities: ['article', 'draft'],
  }

  readonly preprocessConfig = {
    outputFormat: 'markdown' as const,
  }

  /** 收集社区相关 Cookie，供 DNR 注入（绕过 SW 丢 SameSite 会话） */
  private async collectCookieHeader(): Promise<string> {
    const map = new Map<string, string>()
    for (const domain of COOKIE_DOMAINS) {
      try {
        const list = await this.runtime.cookies.get(domain)
        for (const c of list) {
          if (!c.name || map.has(c.name)) continue
          if (!COOKIE_NAME_ALLOW.test(c.name)) continue
          map.set(c.name, c.value)
        }
      } catch (error) {
        logger.debug(`cookies.get(${domain}) failed:`, error)
      }
    }
    return [...map.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
  }

  /** 动态注入 Cookie/Origin/Referer，resourceTypes 含 other（SW fetch） */
  private async withCommunitySession<T>(
    fn: () => Promise<T>,
    referer: string = WRITE_NEW_URL,
  ): Promise<T> {
    const cookieHeader = await this.collectCookieHeader()
    const apiHeaders: Record<string, string> = {
      Origin: BASE,
      Referer: referer,
    }
    if (cookieHeader) {
      apiHeaders.Cookie = cookieHeader
    }

    const rules = [
      {
        // 覆盖创作中心页 + API
        urlFilter: '*://cloud.tencent.com/developer/*',
        headers: apiHeaders,
        resourceTypes: ['xmlhttprequest', 'other'],
      },
      {
        urlFilter: '*://*.myqcloud.com/*',
        headers: {
          Origin: BASE,
          Referer: WRITE_NEW_URL,
        },
        resourceTypes: ['xmlhttprequest', 'other'],
      },
    ]

    return this.withHeaderRules(rules, fn)
  }

  /** SW：POST /developer/api/user/session（对齐浏览器空 body） */
  private async detectAuthViaSession(): Promise<AuthResult | null> {
    return this.withCommunitySession(async () => {
      const res = await this.runtime.fetch(SESSION_URL, {
        method: 'POST',
        credentials: 'include',
        headers: {
          Accept: '*/*',
          'Content-Type': 'application/json',
        },
        body: '',
      })
      const text = await res.text()
      let json: unknown
      try {
        json = JSON.parse(text)
      } catch {
        logger.info('SW user/session non-JSON:', text.substring(0, 120))
        return null
      }
      const auth = authFromSessionJson(json)
      if (!auth) {
        logger.info('SW user/session no usable user:', text.substring(0, 160))
      }
      return auth
    }, AUTH_REFERER)
  }

  /** SW：带 Cookie 注入拉取创作中心 HTML（回退） */
  private async detectAuthViaCreatorPage(): Promise<AuthResult | null> {
    return this.withCommunitySession(async () => {
      const res = await this.runtime.fetch(CREATOR_URL, {
        method: 'GET',
        credentials: 'include',
        headers: {
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          Referer: AUTH_REFERER,
        },
        redirect: 'follow',
      })
      const html = await res.text()
      const finalUrl = res.url || CREATOR_URL
      return authFromCreatorHtml(html, finalUrl)
    }, AUTH_REFERER)
  }

  /** 仅复用已打开云社区标签拉 session / creator（不 create） */
  private async detectAuthViaExistingTab(): Promise<AuthResult | null> {
    if (!this.runtime.tabs?.query || !this.runtime.tabs.executeScript) return null
    const tabs = await this.runtime.tabs.query([
      '*://cloud.tencent.com/developer/*',
      '*://cloud.tencent.com/*',
    ])
    const tabId = tabs.find((t) => t.id !== undefined)?.id
    if (tabId === undefined) return null

    try {
      const pageResult = await this.runtime.tabs.executeScript(
        tabId,
        async (sessionUrl: string, creatorUrl: string) => {
          try {
            const res = await fetch(sessionUrl, {
              method: 'POST',
              credentials: 'include',
              headers: { Accept: '*/*', 'Content-Type': 'application/json' },
              body: '',
            })
            const text = await res.text()
            return { kind: 'session' as const, text }
          } catch {
            try {
              const res = await fetch(creatorUrl, { method: 'GET', credentials: 'include' })
              const html = await res.text()
              return { kind: 'creator' as const, text: html, finalUrl: res.url || creatorUrl }
            } catch (error) {
              return {
                kind: 'error' as const,
                text: '',
                error: (error as Error)?.message || String(error),
              }
            }
          }
        },
        [SESSION_URL, CREATOR_URL],
      )
      const result = pageResult as {
        kind?: string
        text?: string
        finalUrl?: string
        error?: string
      } | null
      if (result?.error || !result?.text) return null
      if (result.kind === 'session') {
        try {
          return authFromSessionJson(JSON.parse(result.text))
        } catch {
          return null
        }
      }
      if (result.kind === 'creator') {
        return authFromCreatorHtml(result.text, result.finalUrl || CREATOR_URL)
      }
      return null
    } catch (error) {
      logger.debug('existing-tab auth failed:', error)
      return null
    }
  }

  async checkAuth(): Promise<AuthResult> {
    try {
      const cookieHeader = await this.collectCookieHeader()

      try {
        const fromSession = await this.detectAuthViaSession()
        if (fromSession) {
          logger.info('checkAuth ok via sw-api session')
          return { ...fromSession, detectMethod: 'sw-api' }
        }
      } catch (error) {
        logger.info('SW user/session failed:', (error as Error).message)
      }

      try {
        const fromCreator = await this.detectAuthViaCreatorPage()
        if (fromCreator) {
          logger.info('checkAuth ok via sw-api creator-html')
          return { ...fromCreator, detectMethod: 'sw-api' }
        }
      } catch (error) {
        logger.info('SW creator HTML failed:', (error as Error).message)
      }

      try {
        const fromTab = await this.detectAuthViaExistingTab()
        if (fromTab) {
          logger.info('checkAuth ok via existing-tab')
          return { ...fromTab, detectMethod: 'existing-tab' }
        }
      } catch (error) {
        logger.debug('existing-tab login probe failed:', error)
      }

      if (cookieHeader.includes(`${SESSION_COOKIE}=`)) {
        return {
          isAuthenticated: false,
          detectMethod: 'none',
          error:
            '会话 Cookie 存在但未识别；可打开 https://cloud.tencent.com/developer/creator 后重新检测（不会自动开页）',
        }
      }
      return {
        isAuthenticated: false,
        detectMethod: 'none',
        error: '未登录腾讯云开发者社区，请先打开并登录 https://cloud.tencent.com/developer/creator',
      }
    } catch (error) {
      logger.debug('checkAuth failed:', error)
      return {
        isAuthenticated: false,
        detectMethod: 'none',
        error: (error as Error).message,
      }
    }
  }

  protected async uploadImageByUrl(src: string): Promise<ImageUploadResult> {
    if (SKIP_IMAGE_HOSTS.some((h) => src.includes(h))) {
      return { url: src }
    }

    // 本版本仅支持 http(s) 外链转存；本地 data URI / blob 不处理
    if (src.startsWith('data:') || src.startsWith('blob:')) {
      throw new Error('腾讯云社区本版本暂不支持本地图片，请改用外链或同步后手工补图')
    }

    if (/^https?:\/\//i.test(src)) {
      const data = await this.postApi<{ url?: string }>('/tools/save-http-image', { url: src })
      if (!data?.url) {
        throw new Error('外链图片转存失败')
      }
      return { url: data.url }
    }

    throw new Error(`不支持的图片地址: ${src.slice(0, 80)}`)
  }

  // ============ 管道钩子 ============

  /** 1. 鉴权：SW session / creator HTML（不开页） */
  protected async authorize(_ctx: PublishContext): Promise<void> {
    const authed =
      (await this.detectAuthViaSession().catch(() => null)) ||
      (await this.detectAuthViaCreatorPage().catch(() => null))
    if (!authed) {
      throw new Error(
        '请先登录腾讯云开发者社区（打开 https://cloud.tencent.com/developer/creator）'
      )
    }
  }

  /** 2. 内容规整：确保 markdown 非空 + 剥离本地 data URI + 末尾空行（修复结尾引用第一行不生效） */
  protected async normalizeContent(ctx: PublishContext): Promise<void> {
    await super.normalizeContent(ctx)
    const markdown = (ctx.content.markdown || '').trim()
    if (!markdown) {
      throw new Error('文章内容为空（未得到 Markdown），请重试同步')
    }
    ctx.content.markdown = stripDataImages(markdown)
    // 结尾单独引用块会导致第一行不生效：末尾补两个换行，避免紧贴 <!--/markdown-->
    if (/(^|\n)\s*>/.test(ctx.content.markdown)) {
      ctx.content.markdown = ctx.content.markdown.replace(/\s*$/, '\n\n')
    }
  }

  /** 3. 上传图片：withCommunitySession 保护下走 SharedImageCache 去重 + processImages */
  protected async uploadImages(ctx: PublishContext): Promise<void> {
    await this.withCommunitySession(async () => {
      const upload = async (src: string): Promise<ImageUploadResult> => {
        const hit = await ctx.imageCache.getUploadedUrl(this.meta.id, src)
        if (hit) return { url: hit }
        try {
          const result = await this.uploadImageByUrl(src)
          ctx.imageCache.setUploadedUrl(this.meta.id, src, result.url)
          return result
        } catch (error) {
          // 外链转存失败时保留原链，避免整篇失败
          logger.warn('外链转存失败，保留原 URL:', src.slice(0, 80), (error as Error).message)
          return { url: src }
        }
      }
      const opts: ImageProcessOptions = {
        skipPatterns: SKIP_IMAGE_HOSTS,
        onProgress: ctx.onImageProgress,
        concurrency: 3,
      }
      ctx.content.markdown = await this.processImages(ctx.content.markdown, upload, opts)
    })
  }

  /** 5. 构建 addArticleDraft 请求体（含 plain 截断与体积检查） */
  protected async buildPayload(ctx: PublishContext): Promise<void> {
    const { params } = ctx
    const plainFull = buildPlainText(ctx.content.markdown)
    let plain = plainFull.slice(0, PLAIN_MAX)
    const coverUrl =
      params.cover && params.cover !== 'auto' && params.cover !== 'none'
        ? params.cover
        : ''
    const keywords =
      Array.isArray(params.extra?.keywords)
        ? (params.extra.keywords as string[])
        : undefined
    const { tagIds, longtailTag } = splitTagParams(params.tags, keywords)
    // FM category/column 常为名称；无法解析为数字 ID 时不传，避免 NaN→null 触发「参数错误」
    const classifyIds = parseNumericIds(params.category ? [params.category] : [])
    const columnIds = parseNumericIds(
      params.column ? [params.column] : params.columns ?? [],
    )

    const body: Record<string, unknown> = {
      articleId: 0,
      title: ctx.article.title,
      content: wrapMarkdownContent(ctx.content.markdown),
      plain,
      sourceType: 0,
      classifyIds,
      tagIds,
      longtailTag,
      columnIds,
      openComment: params.commentsEnabled === false ? 0 : 1,
      closeTextLink: (params.extra?.closeTextLink as number) ?? 0,
      userSummary: params.summary ?? '',
      pic: coverUrl,
      sourceDetail: {},
      zoneName: '',
      summary: params.summary ?? plainFull.slice(0, 120),
    }

    let payloadLen = JSON.stringify(body).length
    if (payloadLen > PAYLOAD_MAX && plain.length > 120) {
      plain = plainFull.slice(0, 120)
      body.plain = plain
      payloadLen = JSON.stringify(body).length
    }
    if (payloadLen > PAYLOAD_MAX) {
      throw new Error(
        `草稿过大（约 ${Math.round(payloadLen / 1024)} KB），请减少正文或图片后重试`
      )
    }
    ctx.payload = body
  }

  /** 6. 提交：addArticleDraft（SW + withCommunitySession）失败再页面上下文 */
  protected async submit(ctx: PublishContext): Promise<SyncResult> {
    let res: { draftId?: number }
    try {
      res = await this.withCommunitySession(() =>
        this.postApi<{ draftId?: number }>('/article/addArticleDraft', ctx.payload as Record<string, unknown>)
      )
    } catch (error) {
      const msg = (error as Error).message || ''
      if (/还未登录|未登录|HTTP 401|\b401\b/.test(msg)) {
        logger.warn('addArticleDraft 鉴权失败，页面上下文重试:', msg)
      } else {
        logger.warn('addArticleDraft via SW failed, retry in page:', error)
      }
      try {
        res = await this.postDraftViaPage(ctx.payload as Record<string, unknown>)
      } catch (pageError) {
        const pageMsg = (pageError as Error).message || ''
        if (/HTTP 401|\b401\b|还未登录|未登录|登录页 HTML/.test(pageMsg)) {
          throw new Error(
            '保存草稿失败：未登录（HTTP 401）。请在同一 Chrome 打开并登录云社区后重试'
          )
        }
        throw pageError
      }
    }
    if (!res?.draftId) {
      throw new Error('保存草稿失败：未返回 draftId')
    }
    const draftId = String(res.draftId)
    return this.createResult(true, {
      postId: draftId,
      postUrl: `${WRITE_NEW_URL}?draftId=${draftId}`,
      draftOnly: true,
    })
  }

  /** Header 规则：腾讯云用 withCommunitySession 动态构建（含 Cookie 注入），此处返回空 */
  protected getHeaderRules(): Array<Omit<HeaderRule, 'id'>> {
    return []
  }

  private async postApi<T>(path: string, data: Record<string, unknown>): Promise<T> {
    const url = path.startsWith('http') ? path : `${API}${path.startsWith('/') ? path : `/${path}`}`
    const response = await this.runtime.fetch(url, {
      method: 'POST',
      credentials: 'include',
      headers: {
        Accept: 'application/json, text/plain, */*',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(data),
    })

    const text = await response.text()
    let json: T & { msg?: string; message?: string; code?: number }
    try {
      json = JSON.parse(text) as T & { msg?: string; message?: string; code?: number }
    } catch {
      if (response.status === 413) {
        const kb = Math.round((JSON.stringify(data).length || 0) / 1024)
        throw new Error(`草稿过大（HTTP 413，约 ${kb} KB），请减少正文或图片后重试`)
      }
      throw new Error(`接口返回非 JSON: HTTP ${response.status}`)
    }

    if (!response.ok) {
      // 社区未登录时为 HTTP 401 + code:401（勿与业务码混淆）
      if (response.status === 401 || json.code === 401) {
        throw new Error(json.msg || '你还未登录，请先登录')
      }
      if (response.status === 413) {
        const kb = Math.round((JSON.stringify(data).length || 0) / 1024)
        throw new Error(`草稿过大（HTTP 413，约 ${kb} KB），请减少正文或图片后重试`)
      }
      const errMsg = json.msg || json.message || `请求失败 HTTP ${response.status}`
      if (/请求体非法/.test(errMsg) && JSON.stringify(data).length > 1000) {
        const kb = Math.round(JSON.stringify(data).length / 1024)
        throw new Error(`草稿过大（HTTP ${response.status}，约 ${kb} KB），请减少正文或图片后重试`)
      }
      throw new Error(errMsg)
    }
    if (json.msg && (json.code === 400 || json.code === 51 || json.code === 5000001)) {
      throw new Error(json.msg)
    }
    return json
  }

  /**
   * 页面上下文提交草稿：正文经 storage 中转，避免 executeScript args 大 body 413/丢参 →「请求体非法」。
   * 仅腾讯云使用（ISOLATED + chrome.storage）。调用方须在 withCommunitySession 之外执行。
   */
  private async postDraftViaPage(
    data: Record<string, unknown>
  ): Promise<{ draftId?: number }> {
    if (!this.runtime.tabs?.executeScript) {
      throw new Error('当前运行时不支持页面上下文请求')
    }

    const bodyStr = JSON.stringify(data)
    if (!bodyStr || bodyStr === '{}') {
      throw new Error('草稿正文为空，无法提交')
    }

    const key = `tencentcloud:addArticleDraft:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`
    const url = `${API}/article/addArticleDraft`
    const expectedLen = bodyStr.length

    await this.runtime.storage.set(key, bodyStr)
    const stored = await this.runtime.storage.get<string>(key)
    if (typeof stored !== 'string' || !stored) {
      throw new Error('草稿正文写入 storage 失败（读回为空）')
    }
    if (stored.length !== expectedLen) {
      throw new Error(
        `草稿正文 storage 长度不一致：期望 ${expectedLen}，实际 ${stored.length}`
      )
    }

    try {
      const result = await this.runOnPageTab(PAGE_URL_PATTERN, WRITE_NEW_URL, async (tabId) => {
        return this.runtime.tabs!.executeScript(
          tabId,
          async (storageKey: string, fetchUrl: string) => {
            const chromeApi = (
              globalThis as unknown as {
                chrome?: {
                  storage: {
                    local: {
                      get: (key: string) => Promise<Record<string, unknown>>
                      remove: (key: string) => Promise<void>
                    }
                  }
                }
              }
            ).chrome
            if (!chromeApi?.storage?.local) {
              return {
                ok: false,
                status: 0,
                text: '',
                bodyLen: 0,
                error: '页面上下文无 chrome.storage（需 ISOLATED）',
              }
            }
            try {
              const bag = await chromeApi.storage.local.get(storageKey)
              const body = bag[storageKey]
              if (typeof body !== 'string' || !body) {
                return {
                  ok: false,
                  status: 0,
                  text: '',
                  bodyLen: 0,
                  error: '草稿正文未传到页面（storage 为空）',
                }
              }
              const bodyLen = body.length
              try {
                const response = await fetch(fetchUrl, {
                  method: 'POST',
                  credentials: 'include',
                  headers: {
                    Accept: 'application/json, text/plain, */*',
                    'Content-Type': 'application/json',
                  },
                  body,
                })
                const text = await response.text()
                return {
                  ok: response.ok,
                  status: response.status,
                  text,
                  bodyLen,
                }
              } finally {
                await chromeApi.storage.local.remove(storageKey)
              }
            } catch (error) {
              try {
                await chromeApi.storage.local.remove(storageKey)
              } catch {
                // ignore
              }
              return {
                ok: false,
                status: 0,
                text: '',
                bodyLen: 0,
                error: (error as Error)?.message || String(error),
              }
            }
          },
          [key, url] as [string, string],
          { world: 'ISOLATED' }
        )
      })

      if (!result || result.error) {
        throw new Error(result?.error || '页面请求失败')
      }
      if (!result.text?.trim()) {
        throw new Error(
          `页面请求空响应 HTTP ${result.status}（bodyLen=${result.bodyLen ?? 0}）`
        )
      }

      const trimmed = result.text.trim()
      if (trimmed.startsWith('<') || /<!DOCTYPE|<html/i.test(trimmed.slice(0, 80))) {
        throw new Error('未登录或会话已失效（页面返回了登录页 HTML）')
      }

      let json: { draftId?: number; msg?: string; message?: string; code?: number }
      try {
        json = JSON.parse(result.text) as typeof json
      } catch {
        throw new Error(`页面响应非 JSON HTTP ${result.status}: ${result.text.slice(0, 120)}`)
      }

      if (!result.ok) {
        if (result.status === 401 || json.code === 401) {
          throw new Error(json.msg || '你还未登录，请先登录')
        }
        const msg = json.msg || json.message || ''
        const bodyLen = result.bodyLen ?? 0
        if (bodyLen === 0) {
          throw new Error('页面重试未带上正文（bodyLen=0）。请重试同步')
        }
        if (
          result.status === 413 ||
          /请求体非法/.test(msg) ||
          /请求体非法/.test(result.text)
        ) {
          throw new Error(
            `草稿过大（HTTP ${result.status}，约 ${Math.round(bodyLen / 1024)} KB），请减少正文或图片后重试`
          )
        }
        throw new Error(msg || `页面请求失败 HTTP ${result.status}: ${result.text.slice(0, 160)}`)
      }
      if (json.msg && (json.code === 400 || json.code === 51 || json.code === 5000001)) {
        throw new Error(json.msg)
      }
      return json
    } finally {
      try {
        await this.runtime.storage.remove(key)
      } catch {
        // ignore
      }
    }
  }
}
