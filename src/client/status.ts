/**
 * 浏览器侧的数据入口：都走同源路由，不直接碰凭据。
 *
 * @module dsh-dumate-connect/client/status
 */

export const STATUS_PATH = '/api/dumate/status'
export const MODELS_PATH = '/api/dumate/models'
export const EXTRA_PATH = '/api/dumate/extra'
export const CREDENTIAL_PATH = '/api/dumate/credential'
export const CHECK_IN_PATH = '/api/dumate/check-in'
export const PROBE_PATH = '/api/dumate/probe'

export interface DumateModelView {
  id: string
  name: string
  contextWindow: number
  maxTokens: number
  vision: boolean
  reasoning: boolean
  disabled: boolean
  /** 通过探测额外加入的（不在内置 15 个里）。 */
  extra: boolean
}

/** 签到快照：今天领没领、累计天数、累计签到积分。 */
export interface DumateCheckIn {
  claimedToday: boolean
  days: number
  points: number
}

export interface DumateStatus {
  signedIn: boolean
  account?: { name: string; id: string }
  points?: { balance: number; total: number }
  subscribed?: boolean
  models: DumateModelView[]
  enabledCount: number
  totalModelCount: number
  extraIds?: string[]
  checkIn?: DumateCheckIn
  error?: string
}

export interface ProbeRow {
  id: string
  verdict: 'ok' | 'no-access' | 'bad-id' | 'signin' | 'error' | string
  label: string
  latency: number
  detail: string
  known: boolean
  extra: boolean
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

/** 把参考清单里的模型加进/移出目录。 */
export async function setExtraModel(modelId: string, add: boolean): Promise<{ extraIds: string[] }> {
  return postJson(EXTRA_PATH, { modelId, add })
}

/** 校验并保存一份新 Cookie。 */
export async function saveCredential(cookie: string): Promise<{ account: { name: string; id: string } }> {
  return postJson(CREDENTIAL_PATH, { cookie })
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

/** 探测参考清单里每个 id 现在还能不能用（22 次极小请求，人工触发）。 */
export async function probeModels(): Promise<ProbeRow[]> {
  const value = await postJson<{ results: ProbeRow[] }>(PROBE_PATH, {})
  return value.results ?? []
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
