/**
 * 百度搭子登录态与 gateway token。
 *
 * 链路（2026-11-16 本机实测）：
 *
 *   Cookie（BDUSS / STOKEN / bce-sessionid …）
 *     │  GET https://console.bce.baidu.com/api/dumate/app/token/get
 *     ▼
 *   { token, expired_at }  —— 服务端有效期约 14 小时
 *     │  Authorization: Bearer <token>
 *     ▼
 *   https://dumate-svc.baidu.com/gateway/apis/v1/chat/completions
 *
 * 登录态存在 `~/.dsh/.dumate-auth.json`（0600），由 `scripts/login.mjs` 写入。
 * 这里不写任何文件——插件只读。
 */

import { chmodSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { CLIENT_UA, CONSOLE_BASE, CONSOLE_FALLBACK_BASE } from './models.mjs'

/** 默认登录态文件；`DUMATE_AUTH_FILE` 可覆盖（测试用）。 */
export function authFilePath() {
  const dataDir = process.env.DSH_HOME?.trim() || join(homedir(), '.dsh')
  return process.env.DUMATE_AUTH_FILE || join(dataDir, '.dumate-auth.json')
}

/** 登录态失效。与真正的网络/接口错误区分开，上层据此提示重新登录。 */
export class AuthChanged extends Error {
  constructor() {
    super('百度搭子登录状态已变化，请重试当前操作')
    this.name = 'AuthChanged'
    this.code = 'AUTH_CHANGED'
  }
}

export class SignInExpired extends Error {
  constructor(message = '百度搭子登录态失效') {
    super(message)
    this.name = 'SignInExpired'
    this.signIn = 'expired'
  }
}

/**
 * 读登录态。
 * @returns {{cookie: string, account?: {id?: string, name?: string}, savedAt?: string} | undefined}
 */
export function readStoredAuth() {
  // 环境变量优先，方便在不动磁盘的情况下试
  if (process.env.DUMATE_COOKIE) {
    return { cookie: process.env.DUMATE_COOKIE.trim(), account: { name: '(env DUMATE_COOKIE)' } }
  }
  let raw
  try {
    raw = readFileSync(authFilePath(), 'utf8')
  } catch {
    return undefined
  }
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    return undefined
  }
  const cookie = typeof parsed?.cookie === 'string' ? parsed.cookie.trim() : ''
  if (!cookie) return undefined
  return { cookie, account: parsed.account, savedAt: parsed.savedAt }
}

/**
 * 只有**网络层**失败才换域名。
 *
 * 登录失效（`SignInExpired`）、业务错误（`code != 0`）都是明确的结论，
 * 换域名只会把同一个结论再问一遍，还可能掩盖真实原因。
 */
function isNetworkError(error) {
  if (error instanceof SignInExpired) return false
  if (error?.name === 'TimeoutError' || error?.name === 'AbortError') return true
  // undici 的网络失败统一是 TypeError('fetch failed')
  if (error instanceof TypeError) return true
  return error?.cause !== undefined
}

/**
 * 先打主域名，网络失败再打备用域名。
 *
 * 两个域名共用同一份 Cookie（2026-12-04 实测 `www.dumate.cn` 与
 * `console.bce.baidu.com` 都认）。备用域名只是容灾，不改变业务判定。
 */
async function withBaseFallback(run) {
  try {
    return await run(CONSOLE_BASE)
  } catch (error) {
    if (!isNetworkError(error)) throw error
    return run(CONSOLE_FALLBACK_BASE)
  }
}

/** 调控制台接口；失效登录会被识别成 SignInExpired 而不是普通接口错误。 */
async function consoleGet(path, cookie, fetcher = fetch) {
  return withBaseFallback((base) => consoleGetAt(base, path, cookie, fetcher))
}

async function consoleGetAt(base, path, cookie, fetcher) {
  const res = await fetcher(`${base}${path}`, {
    headers: {
      Cookie: cookie,
      'User-Agent': CLIENT_UA,
      Accept: 'application/json',
      Referer: `${base}/`,
    },
    // 失效会话是 302 到登录页。不要跟随：跟过去只会拿到登录页 HTML，
    // 而 3xx 本身是最干净的「要重新登录」信号。
    redirect: 'manual',
    signal: AbortSignal.timeout(20_000),
  })
  if (res.status >= 300 && res.status < 400) throw new SignInExpired(`控制台接口返回 ${res.status} 跳转，登录态失效`)
  const text = await res.text()
  let payload
  try {
    payload = JSON.parse(text)
  } catch {
    if (/登录|login/i.test(text.slice(0, 400))) throw new SignInExpired('控制台返回登录页，登录态失效')
    throw new Error(`控制台接口返回非 JSON（HTTP ${res.status}）`)
  }
  const message = typeof payload?.message === 'string' ? payload.message : ''
  if (/登录凭证|重新登录|login/i.test(message)) throw new SignInExpired(message)
  if (payload?.success === false || (payload?.code !== undefined && payload.code !== 0)) {
    throw new Error(`控制台接口业务错误 code=${payload.code ?? '?'}：${message || '无 message'}`)
  }
  // 成功包络是 { code:0, success:true, result:{...} }
  return payload?.result ?? payload
}

/**
 * 从 Cookie 串里取 csrftoken。
 *
 * 百度的写接口要一个 `csrftoken` 请求头，值就是 `bce-user-info` 这个 cookie。
 * 拿不到就返回空串——调用方会带着空值发，服务端据此拒绝，比静默跳过更诚实。
 */
function csrfFromCookie(cookie) {
  for (const part of String(cookie ?? '').split(/;\s*/)) {
    const index = part.indexOf('=')
    if (index <= 0) continue
    if (part.slice(0, index).trim() !== 'bce-user-info') continue
    return part.slice(index + 1).trim().replace(/^["']+|["']+$/g, '')
  }
  return ''
}

/**
 * 控制台写接口（目前只有签到）。
 *
 * 与 GET 的差别只在头：Content-Type + csrftoken + Origin/X-Requested-With。
 * 少这些头服务端会回「登录凭证已过期」，很容易被误判成登录失效。
 */
async function consolePost(path, body, cookie, fetcher = fetch) {
  return withBaseFallback((base) => consolePostAt(base, path, body, cookie, fetcher))
}

async function consolePostAt(base, path, body, cookie, fetcher) {
  const res = await fetcher(`${base}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      Origin: base,
      Referer: `${base}/`,
      Cookie: cookie,
      csrftoken: csrfFromCookie(cookie),
      'User-Agent': CLIENT_UA,
      Accept: 'application/json',
    },
    body: JSON.stringify(body ?? {}),
    redirect: 'manual',
    signal: AbortSignal.timeout(20_000),
  })
  if (res.status >= 300 && res.status < 400) throw new SignInExpired(`控制台接口返回 ${res.status} 跳转，登录态失效`)
  const text = await res.text()
  let payload
  try {
    payload = JSON.parse(text)
  } catch {
    if (/登录|login|<!DOCTYPE|<html/i.test(text.slice(0, 500))) throw new SignInExpired('控制台返回登录页，登录态失效')
    throw new Error(`控制台接口返回非 JSON（HTTP ${res.status}）`)
  }
  const message = typeof payload?.message === 'string' ? payload.message : ''
  if (/登录凭证|重新登录|login/i.test(message)) throw new SignInExpired(message)
  if (!res.ok || payload?.success === false || (payload?.code !== undefined && payload.code !== 0)) {
    throw new Error(`控制台接口业务错误 code=${payload?.code ?? '?'}：${message || `HTTP ${res.status}`}`)
  }
  return payload?.result ?? payload
}

/**
 * 把 `quota_overview` 里的两组积分包归一成一张扁平清单。
 *
 * ## 为什么两组要合并
 *
 * 上游把额度分成两类：
 * - `subscription`：订阅包（`plan_pro`），大额、按订阅周期到期；
 * - `incremental`：可叠加的赠送包（每日登录、签到），每包单独算到期。
 *
 * 用户要回答的是「我还有多少、什么时候会少」，这两类各自成表看不出结论，
 * 所以合成一张，用 `kind` 区分。
 *
 * ## 为什么金额用 `Number`
 *
 * 上游给的是字符串（`"25000.00"`），保留两位小数。`Number` 之后卡片再按需取整
 * ——余额显示的精度由展示层决定，解析层不擅自 round。
 *
 * ## 到期时间有两个
 *
 * `expireDate` 是包本身的到期，`pointsExpireDate` 是包里积分的到期。实测两者相等，
 * 但字段分开就说明上游允许不等，所以都带出去，由展示层决定显示哪个。
 *
 * @param {unknown} quota - `quota_overview` 的 `result`。
 * @returns {Array<{kind: string, packageType: string, source: string, status: string,
 *   total: number, used: number, remain: number, startAt: number|undefined,
 *   expireAt: number|undefined, pointsExpireAt: number|undefined, autoRenew: string|undefined}>}
 */
export function packListOf(quota) {
  const out = []
  const read = (entries, kind) => {
    if (!Array.isArray(entries)) return
    for (const entry of entries) {
      if (entry === null || typeof entry !== 'object') continue
      const total = Number(entry.totalPoints ?? 0)
      const used = Number(entry.usedPoints ?? 0)
      if (!Number.isFinite(total) || !Number.isFinite(used)) continue
      // 全零且没有来源/类型的条目是脏数据（上游偶尔混进空对象），不往界面上放。
      const packageType = String(entry.packageType ?? '')
      const source = String(entry.source ?? '')
      if (total === 0 && used === 0 && packageType === '' && source === '') continue
      // 上游时间戳是**秒**，卡片里统一按 epoch ms 处理。
      const secs = (value) => {
        const n = Number(value)
        return Number.isFinite(n) && n > 0 ? n * 1000 : undefined
      }
      out.push({
        kind,
        packageType,
        source,
        status: String(entry.status ?? ''),
        total,
        used,
        remain: total - used,
        startAt: secs(entry.startDate),
        expireAt: secs(entry.expireDate),
        pointsExpireAt: secs(entry.pointsExpireDate),
        ...(typeof entry.autoRenewStatus === 'string' && entry.autoRenewStatus !== ''
          ? { autoRenew: entry.autoRenewStatus }
          : {}),
      })
    }
  }
  read(quota?.subscription, 'subscription')
  read(quota?.incremental, 'incremental')
  // 到期早的排前面：读者最关心「哪个先没了」。
  out.sort((a, b) => (a.expireAt ?? Infinity) - (b.expireAt ?? Infinity))
  return out
}

/** 登录态 + token 的单例。token 在内存里缓存，提前 5 分钟或每 6 小时刷新。 */
export class DumateAuth {
  #token = undefined
  #expiresAt = 0
  #fetchedAt = 0
  #pending = undefined
  #whoamiCache = undefined
  #checkInCache = undefined
  #revision = 0

  get revision() {
    return this.#revision
  }

  /** Invalidate all state derived from the current credentials. */
  invalidate() {
    this.#revision += 1
    this.#token = undefined
    this.#expiresAt = 0
    this.#fetchedAt = 0
    this.#pending = undefined
    this.#whoamiCache = undefined
    this.#checkInCache = undefined
    return this.#revision
  }

  assertRevision(revision) {
    if (revision !== this.#revision) throw new AuthChanged()
  }

  /**
   * @param {{logger?: {debug?: Function, warn?: Function}}} [options]
   */
  constructor(options = {}) {
    this.logger = options.logger
    this.fetcher = options.fetcher ?? fetch
  }

  /** 当前 token；必要时换新的。并发调用共享同一次兑换。 */
  async token() {
    // 两个过期条件：服务端给的 expired_at（提前 5 分钟），以及自取的 6 小时上限。
    const now = Date.now()
    if (this.#token && now < this.#expiresAt - 5 * 60_000 && now - this.#fetchedAt < 6 * 3_600_000) {
      return this.#token
    }
    const revision = this.#revision
    if (this.#pending?.revision === revision) return this.#pending.promise
    const pending = { revision, promise: undefined }
    pending.promise = Promise.resolve().then(() => this.#fetchToken(revision)).finally(() => {
      if (this.#pending === pending) this.#pending = undefined
    })
    this.#pending = pending
    return pending.promise
  }

  async #fetchToken(revision) {
    const stored = readStoredAuth()
    if (!stored) {
      throw new SignInExpired('还没有登录百度搭子：运行 node scripts/login.mjs 写入登录态')
    }
    const result = await consoleGet('/api/dumate/app/token/get', stored.cookie, this.fetcher)
    this.assertRevision(revision)
    const token = String(result?.token ?? '')
    if (!token) throw new SignInExpired('token 接口没有返回 token，登录态可能已失效')
    const parsed = result?.expired_at ? Date.parse(result.expired_at) : NaN
    const expiresAt = Number.isFinite(parsed) && parsed > Date.now() ? parsed : Date.now() + 60 * 60_000
    this.assertRevision(revision)
    this.#expiresAt = expiresAt
    this.#token = token
    this.#fetchedAt = Date.now()
    this.logger?.debug?.(`dsh-dumate-connect: gateway token 已刷新，有效期至 ${new Date(this.#expiresAt).toISOString()}`)
    return token
  }

  /** 账号与积分，供登录脚本/排障/卡片用。默认 30 秒内复用，`fresh` 绕过缓存。 */
  async whoami(options = {}) {
    const fresh = options?.fresh === true
    if (!fresh && this.#whoamiCache !== undefined && Date.now() - this.#whoamiCache.at < 30_000) {
      return this.#whoamiCache.value
    }
    const revision = this.#revision
    const stored = readStoredAuth()
    if (!stored) throw new SignInExpired('还没有登录百度搭子')
    const info = await consoleGet('/api/dumate/user/info', stored.cookie, this.fetcher)
    this.assertRevision(revision)
    const quota = await consoleGet(
      '/api/dumate/points/quota_overview?timezone=Asia%2FShanghai&clientType=desktop&ignoreLoginBonus=true',
      stored.cookie,
      this.fetcher,
    ).catch((error) => {
      this.assertRevision(revision)
      return undefined
    })
    this.assertRevision(revision)
    const total = Number(quota?.totalPoints ?? 0)
    const used = Number(quota?.usedPoints ?? 0)
    const value = {
      name: String(info?.displayName ?? ''),
      id: String(info?.bceAccountId ?? ''),
      subscribed: quota?.isSubscribed === true,
      balance: quota ? total - used : undefined,
      total: quota ? total : undefined,
      ...(quota === undefined ? {} : { packs: packListOf(quota) }),
    }
    this.assertRevision(revision)
    this.#whoamiCache = { at: Date.now(), value }
    return value
  }

  /**
   * 只读当前积分余额，给用量账本做消耗推算用。
   *
   * 不走 `whoami()` 的 30 秒缓存：缓存会让紧挨着的两次采样拿到同一个数，
   * 差值算成 0，把真实消耗抹掉。这里每次都是真请求。
   *
   * 只要余额，不要 `user/info` —— 少一次控制台往返。
   *
   * @returns {Promise<{balance: number, total: number} | undefined>} 拿不到返回 undefined
   */
  async quotaSnapshot() {
    const stored = readStoredAuth()
    if (!stored) return undefined
    try {
      const quota = await consoleGet(
        '/api/dumate/points/quota_overview?timezone=Asia%2FShanghai&clientType=desktop&ignoreLoginBonus=true',
        stored.cookie,
        this.fetcher,
      )
      const total = Number(quota?.totalPoints ?? 0)
      const used = Number(quota?.usedPoints ?? 0)
      if (!Number.isFinite(total) || !Number.isFinite(used)) return undefined
      return { balance: total - used, total }
    } catch {
      return undefined
    }
  }

  /** 签到状态（只读）：今天领没领、累计天数、累计签到积分。默认 30 秒内复用。 */
  async checkInState(options = {}) {
    const fresh = options?.fresh === true
    if (!fresh && this.#checkInCache !== undefined && Date.now() - this.#checkInCache.at < 30_000) {
      return this.#checkInCache.value
    }
    const revision = this.#revision
    const stored = readStoredAuth()
    if (!stored) throw new SignInExpired('还没有登录百度搭子')
    const info = await consoleGet('/api/dumate/points/loginBonusInfo', stored.cookie, this.fetcher)
    this.assertRevision(revision)
    const value = {
      claimedToday: info?.hasIssued === true,
      days: Number(info?.totalTimes ?? 0),
      points: Number(info?.totalPoints ?? 0),
    }
    this.assertRevision(revision)
    this.#checkInCache = { at: Date.now(), value }
    return value
  }

  /**
   * 领今天的签到积分。
   *
   * 接口对「今天已领」是幂等的（返回 result:true、天数与积分都不变），
   * 所以不需要额外加锁；这里先读一次状态是为了能算出真实的增量。
   */
  async checkIn() {
    const revision = this.#revision
    const stored = readStoredAuth()
    if (!stored) throw new SignInExpired('还没有登录百度搭子')
    const before = await consoleGet('/api/dumate/points/loginBonusInfo', stored.cookie, this.fetcher)
    this.assertRevision(revision)
    const beforePoints = Number(before?.totalPoints ?? 0)
    if (before?.hasIssued === true) {
      return {
        claimedToday: true,
        justClaimed: false,
        gained: 0,
        days: Number(before?.totalTimes ?? 0),
        points: beforePoints,
      }
    }
    await consolePost('/api/dumate/points/loginBonus', {}, stored.cookie, this.fetcher)
    this.assertRevision(revision)
    const after = await consoleGet('/api/dumate/points/loginBonusInfo', stored.cookie, this.fetcher).catch((error) => {
      this.assertRevision(revision)
      return undefined
    })
    this.assertRevision(revision)
    const claimed = after?.hasIssued === true
    // 签到会改余额与签到天数，两个缓存都要作废
    this.#whoamiCache = undefined
    this.#checkInCache = undefined
    return {
      claimedToday: claimed,
      justClaimed: claimed,
      gained: claimed ? Math.max(0, Number(after?.totalPoints ?? 0) - beforePoints) : 0,
      days: Number((after ?? before)?.totalTimes ?? 0),
      points: Number((after ?? before)?.totalPoints ?? 0),
    }
  }
}

/**
 * 校验一份 Cookie 是否可用（不落盘）。
 *
 * 用这份 Cookie 打 user/info 与 token/get，任一失败都说明它不能用于调用模型。
 * @param {string} cookie
 * @returns {Promise<{name: string, id: string, balance?: number, total?: number}>}
 */
export async function verifyCookie(cookie, options = {}) {
  const fetcher = options.fetcher ?? fetch
  const text = String(cookie ?? '').trim()
  if (text === '') throw new Error('Cookie 为空')
  if (!text.includes('bce-sessionid')) throw new Error('Cookie 缺少 bce-sessionid')
  const info = await consoleGet('/api/dumate/user/info', text, fetcher)
  const token = await consoleGet('/api/dumate/app/token/get', text, fetcher)
  if (typeof token?.token !== 'string' || token.token === '') throw new Error('token 接口没有返回 token')
  const quota = await consoleGet(
    '/api/dumate/points/quota_overview?timezone=Asia%2FShanghai&clientType=desktop&ignoreLoginBonus=true',
    text,
    fetcher,
  ).catch(() => undefined)
  const total = Number(quota?.totalPoints ?? 0)
  const used = Number(quota?.usedPoints ?? 0)
  return {
    name: String(info?.displayName ?? ''),
    id: String(info?.bceAccountId ?? ''),
    ...(quota === undefined ? {} : { balance: total - used, total }),
  }
}

/** 写入登录态（0600）。写入前请先用 {@link verifyCookie} 验证。 */
export function writeStoredAuth({ cookie, account = {}, path }) {
  const target = path || authFilePath()
  mkdirSync(dirname(target), { recursive: true })
  const payload = {
    version: 1,
    cookie: String(cookie).trim(),
    account: { id: String(account.id ?? ''), name: String(account.name ?? '') },
    savedAt: new Date().toISOString(),
  }
  writeFileSync(target, JSON.stringify(payload, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
  try {
    chmodSync(target, 0o600)
  } catch {
    // Windows 上 chmod 是空操作
  }
  return target
}

/** 删除登录态；没有文件也算成功。 */
export function clearStoredAuth() {
  if (process.env.DUMATE_COOKIE?.trim()) {
    throw new Error('当前使用 DUMATE_COOKIE 环境变量登录；请先清除该环境变量再退出')
  }
  try {
    unlinkSync(authFilePath())
    return true
  } catch (error) {
    if (error?.code === 'ENOENT') return true
    throw error
  }
}
