/**
 * 浏览器侧的数据入口：都走同源路由，不直接碰凭据。
 *
 * @module dsh-dumate-connect/client/status
 */

export const STATUS_PATH = '/api/dumate/status'
export const MODELS_PATH = '/api/dumate/models'
export const CREDENTIAL_PATH = '/api/dumate/credential'
export const CHECK_IN_PATH = '/api/dumate/check-in'
export const USAGE_PATH = '/api/dumate/usage'
export const POINTS_PATH = '/api/dumate/points'
export const REFRESH_MODELS_PATH = '/api/dumate/refresh-models'

export interface DumateModelView {
  id: string
  name: string
  contextWindow: number
  maxTokens: number
  vision: boolean
  reasoning: boolean
  disabled: boolean
}

/** 签到快照：今天领没领、累计天数、累计签到积分。 */
export interface DumateCheckIn {
  claimedToday: boolean
  days: number
  points: number
}

/**
 * 一个积分包。
 *
 * `kind` 是上游的两组来源：`subscription`（订阅包）与 `incremental`（可叠加赠送包）。
 * 所有时间戳已由宿主侧换算成 epoch ms。
 */
export interface DumatePack {
  kind: 'subscription' | 'incremental' | string
  packageType: string
  source: string
  status: string
  total: number
  used: number
  remain: number
  startAt?: number
  /** 包本身的到期时间。 */
  expireAt?: number
  /** 包里积分的到期时间；实测与 `expireAt` 相同，但上游分开给。 */
  pointsExpireAt?: number
  autoRenew?: string
}

/** 上游真实模型（响应头 X-Dumate-Gw-Realmodel）：智能路由背后到底是谁。 */
export interface DumateRealModel {
  id: string
  /** 上游给的展示名；qwen 类可能为空串。 */
  name: string
  /** 本次请求用的入口 id（model-text 等）。 */
  requested: string
  at: number
  remainingRequests?: number
  remainingTokens?: number
}

export interface DumateStatus {
  signedIn: boolean
  account?: { name: string; id: string }
  points?: { balance: number; total: number }
  subscribed?: boolean
  /** 积分包明细，按到期时间升序；宿主拿不到时为 undefined。 */
  packs?: DumatePack[]
  models: DumateModelView[]
  enabledCount: number
  totalModelCount: number
  /** 最近一次请求的上游真实模型（响应头里读到的），没有请求过就没有这个字段。 */
  realModel?: DumateRealModel
  checkIn?: DumateCheckIn
  error?: string
}

export async function fetchStatus(signal?: AbortSignal, options: { fresh?: boolean } = {}): Promise<DumateStatus> {
  const response = await fetch(options.fresh === true ? `${STATUS_PATH}?refresh=1` : STATUS_PATH, {
    headers: { accept: 'application/json' },
    credentials: 'same-origin',
    cache: 'no-store',
    ...(signal === undefined ? {} : { signal }),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const value = (await response.json()) as DumateStatus | undefined
  if (value === undefined) throw new Error('空的响应')
  return value
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(body ?? {}),
  })
  const value = (await response.json().catch(() => undefined)) as ({ ok?: boolean; error?: string } & T) | undefined
  if (!response.ok || value?.ok !== true) throw new Error(value?.error ?? `HTTP ${response.status}`)
  return value as T
}

export async function setModelDisabled(modelId: string, disabled: boolean): Promise<void> {
  await postJson(MODELS_PATH, { modelId, disabled })
}

/** 校验并保存一份新 Cookie。 */
export async function saveCredential(cookie: string): Promise<{ account: { name: string; id: string } }> {
  return postJson(CREDENTIAL_PATH, { cookie })
}

/** 让宿主模型选择器重读一次清单（不访问上游）。 */
export interface RefreshModelsResult {
  total: number
  enabledCount: number
}

export async function refreshModels(): Promise<RefreshModelsResult> {
  const value = await postJson<Partial<RefreshModelsResult>>(REFRESH_MODELS_PATH, {})
  return {
    total: Number(value.total ?? 0),
    enabledCount: Number(value.enabledCount ?? 0),
  }
}

export interface CheckInResult extends DumateCheckIn {
  /** 这一次调用是否真的把今天的积分领到手（今天已经领过就是 false）。 */
  justClaimed: boolean
  /** 这次新增的签到积分。 */
  gained: number
}

/** 领今天的签到积分。接口幂等：今天领过就是空操作。 */
export async function claimCheckIn(): Promise<CheckInResult> {
  const value = await postJson<Partial<CheckInResult>>(CHECK_IN_PATH, {})
  return {
    claimedToday: value.claimedToday === true,
    justClaimed: value.justClaimed === true,
    gained: Number(value.gained ?? 0),
    days: Number(value.days ?? 0),
    points: Number(value.points ?? 0),
  }
}

/** 一组请求的汇总，宿主侧 `summarize()` 的产物。 */
export interface DumateUsageStat {
  requests: number
  ok: number
  errors: number
  /** 主动停止的次数：既不算成功也不算失败。 */
  cancelled?: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  totalTokens: number
  /** 缓存命中的 token 占 prompt 侧全部 token 的比例（0~1）。 */
  cacheHitRatio?: number
  avgTtftMs?: number
  /** 中位数比平均更抗长尾：偶发一次十几秒不会把「平常多快」推翻。 */
  medianTtftMs?: number
}

/** 一天的汇总。 */
export interface DumateUsageDay extends DumateUsageStat {
  date: string
}

/** 账本里的一条原始记录。 */
export interface DumateUsageEntry {
  at: number
  model: string
  ok: boolean
  totalMs: number
  ttftMs?: number
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  totalTokens?: number
  error?: string
  /** 用户主动停止（不是失败）。 */
  cancelled?: boolean
  /** 上游真实模型 id（响应头 X-Dumate-Gw-Realmodel）；旧记录没有这个字段。 */
  realModel?: string
  /** 上游给的展示名；qwen 系可能没有。 */
  realModelName?: string
}

export interface DumateUsage {
  enabled: boolean
  today?: DumateUsageStat
  /** 最近 7 天，旧的在前（画图从左到右）。 */
  days?: DumateUsageDay[]
  /** 新的在前。 */
  recent?: DumateUsageEntry[]
  /** 最近一次请求，徽标弹窗只看这一条。 */
  last?: DumateUsageEntry
  /** 最早一条记录的时间。 */
  since?: number
}

/** 本地用量账本（宿主内存统计，不联网）。 */
export async function fetchUsage(signal?: AbortSignal): Promise<DumateUsage> {
  const response = await fetch(USAGE_PATH, {
    headers: { accept: 'application/json' },
    credentials: 'same-origin',
    cache: 'no-store',
    ...(signal === undefined ? {} : { signal }),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const value = (await response.json()) as DumateUsage | undefined
  if (value === undefined) throw new Error('空的响应')
  return value
}

/** 上下文/输出窗口的紧凑写法：1_000_000 → 1M。 */
export function formatWindow(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return '-'
  if (tokens >= 1_000_000) {
    const millions = tokens / 1_000_000
    return `${millions >= 10 ? Math.round(millions) : Number(millions.toFixed(1))}M`
  }
  if (tokens >= 1000) return `${Math.round(tokens / 1000)}K`
  return String(tokens)
}

export function formatPoints(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '-'
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(value)
}

/** 时间戳 → `2026-12-15 22:51`；无效值返回 `-`。 */
export function formatStamp(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms) || ms <= 0) return '-'
  const date = new Date(ms)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * 还有多久到期，给人读的粗略值：`22 天` / `3 小时` / `已过期`。
 *
 * 用「天/小时」而不是精确到分：这张表的用途是判断「需不需要现在花掉」，
 * 精确到分钟只会制造噪音。
 */
export function formatRemaining(ms: number | undefined, now = Date.now()): string | undefined {
  if (ms === undefined || !Number.isFinite(ms) || ms <= 0) return undefined
  const left = ms - now
  if (left <= 0) return '已过期'
  const hours = left / 3_600_000
  if (hours < 1) return `${Math.max(1, Math.round(left / 60_000))} 分钟`
  if (hours < 24) return `${Math.round(hours)} 小时`
  return `${Math.round(hours / 24)} 天`
}

/** 积分包来源的中文名；未知来源原样返回。 */
export function packSourceLabel(source: string): string {
  switch (source) {
    case 'operation_redeem':
      return '订阅兑换'
    case 'daily_login_grant':
      return '每日登录赠送'
    case 'login_bonus':
      return '签到奖励'
    default:
      return source === '' ? '其他' : source
  }
}

/** 毫秒 → `1.24s` / `840ms`；没值返回 `-`。 */
export function formatMs(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return '-'
  if (ms < 1000) return `${Math.round(ms)}ms`
  return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)}s`
}

/** token 数 → `12.3K` / `1.2M`，比裸数字好读。 */
export function formatTokens(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '-'
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 10_000) return `${(value / 1000).toFixed(1)}K`
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(value)
}

/** 一天的积分推算。 */
export interface DumatePointsDay {
  date: string
  /** 余额下降里属于「用掉」的部分（推算）。 */
  spent: number
  /** 余额上升（签到/赠送）。 */
  gained: number
  /** 余额下降里属于「积分包到期」的部分，不算消耗。 */
  expired: number
  samples: number
  first: number
  last: number
  balance: number
  total: number
}

export interface DumatePoints {
  enabled: boolean
  /** 旧的在前。 */
  days?: DumatePointsDay[]
  today?: DumatePointsDay
  window?: { spent: number; gained: number; expired: number }
  current?: { balance: number; total: number; at: number }
}

/**
 * 积分消耗（推算）。
 *
 * 上游没有按次积分账目，这里的数字来自余额采样差值，所以只做展示、
 * 不参与任何计费判断。
 */
export async function fetchPoints(signal?: AbortSignal): Promise<DumatePoints> {
  const response = await fetch(POINTS_PATH, {
    headers: { accept: 'application/json' },
    credentials: 'same-origin',
    cache: 'no-store',
    ...(signal === undefined ? {} : { signal }),
  })
  if (!response.ok) {
    const body = await response.json().catch(() => undefined) as { error?: string } | undefined
    throw new Error(body?.error ?? `HTTP ${response.status}`)
  }
  const value = (await response.json()) as DumatePoints | undefined
  if (value === undefined) throw new Error('空的响应')
  return value
}

/** 立即采一次余额（不节流）。 */
export async function samplePoints(): Promise<void> {
  const response = await fetch(POINTS_PATH, {
    method: 'POST',
    headers: { accept: 'application/json' },
    credentials: 'same-origin',
    cache: 'no-store',
  })
  if (response.ok) return
  // 后端会带 `{error}` 说明原因（采样不可用 / 控制台读不到），比裸 `HTTP 502` 有用。
  const body = await response.json().catch(() => undefined) as { error?: string } | undefined
  throw new Error(body?.error ?? `HTTP ${response.status}`)
}

/** 比例（0~1）→ `68%`。 */
export function formatPercent(ratio: number | undefined): string {
  if (ratio === undefined || !Number.isFinite(ratio)) return '-'
  return `${Math.round(ratio * 100)}%`
}

/** `2026-12-04` → `12-04`，图表横轴用。 */
export function shortDay(date: string): string {
  return date.length >= 10 ? date.slice(5) : date
}
