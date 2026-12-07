/**
 * 请求用量记录（本地账本）。
 *
 * 只记本地可观测量：每次调用涉及哪个模型、首字多久、多久跑完、用了多少 token、
 * 缓存命中多少、成功还是失败。**不联网、不回传**，也不估算积分 —— 上游按积分
 * 计费且没有可读的每 token 单价，编一个单价只会误导。
 *
 * 为什么要落地：宿主「设置 → 用量」只给 token 总数，看不到首字延迟、缓存命中
 * 和「哪个模型在吃额度」。这三件事恰好是判断「这次对话贵不贵、慢不慢」的依据。
 *
 * 保留 7 天、最多 400 条：再长的历史没人看，文件也不该无限长。
 *
 * @module dsh-dumate-connect/usage
 */

import { chmodSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'

/** 保留天数。 */
const KEEP_DAYS = 7
/** 条数上限（防止一天几百次请求把文件撑大）。 */
const KEEP_ENTRIES = 400
/** 落盘节流：连续请求时合并写盘。 */
const FLUSH_DELAY_MS = 2000

function dshDataDir() {
  const configured = process.env.DSH_HOME
  if (configured !== undefined && configured.trim() !== '') return configured.trim()
  return join(homedir(), '.dsh')
}

/** 账本文件路径。`DUMATE_USAGE_FILE` 可覆盖（测试用）。 */
export function usageFilePath() {
  return process.env.DUMATE_USAGE_FILE || join(dshDataDir(), '.dumate-usage.json')
}

/** 本地日期的 `YYYY-MM-DD`（按服务器本地时区，和用户看日历的口径一致）。 */
export function dayKey(ms) {
  const date = new Date(ms)
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function finiteOrUndefined(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** 统计一组首字延迟：平均与中位（中位比平均更抗长尾）。 */
function ttftStats(values) {
  if (values.length === 0) return {}
  const sum = values.reduce((a, b) => a + b, 0)
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  const median = sorted.length % 2 === 1 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2)
  return { avgTtftMs: Math.round(sum / values.length), medianTtftMs: median }
}

/** 把一组记录压成一行汇总。 */
function summarize(entries) {
  // 主动停止的不进成功/失败任何一边：它没有结论，只是用户不想等了。
  const settled = entries.filter((entry) => entry.cancelled !== true)
  const ok = settled.filter((entry) => entry.ok === true)
  const inputTokens = entries.reduce((sum, entry) => sum + (entry.inputTokens ?? 0), 0)
  const outputTokens = entries.reduce((sum, entry) => sum + (entry.outputTokens ?? 0), 0)
  const cacheReadTokens = entries.reduce((sum, entry) => sum + (entry.cacheReadTokens ?? 0), 0)
  const cacheWriteTokens = entries.reduce((sum, entry) => sum + (entry.cacheWriteTokens ?? 0), 0)
  const totalTokens = entries.reduce((sum, entry) => sum + (entry.totalTokens ?? 0), 0)
  const promptTokens = inputTokens + cacheReadTokens
  const cancelled = entries.length - settled.length
  return {
    requests: entries.length,
    ok: ok.length,
    errors: settled.length - ok.length,
    ...(cancelled > 0 ? { cancelled } : {}),
    inputTokens,
    outputTokens,
    ...(cacheReadTokens > 0 ? { cacheReadTokens } : {}),
    ...(cacheWriteTokens > 0 ? { cacheWriteTokens } : {}),
    totalTokens,
    // 缓存命中率的分母是「prompt 侧全部 token」：只算新输入会得到恒为 0 的假数
    ...(promptTokens > 0 ? { cacheHitRatio: cacheReadTokens / promptTokens } : {}),
    ...ttftStats(ok.map((entry) => entry.ttftMs).filter((value) => value !== undefined)),
  }
}

/**
 * 用量账本。
 *
 * `record()` 立刻更新内存、节流落盘；`snapshot()` 从内存算，不读盘。
 */
export class DumateUsageLedger {
  /** @param {{path?: string, logger?: {warn?: Function}}} [options] */
  constructor(options = {}) {
    this.path = options.path || usageFilePath()
    this.logger = options.logger
    /** @type {Array<Record<string, unknown>>} 按时间升序。 */
    this.entries = []
    this.flushTimer = undefined
    this.loadSync()
  }

  /** 同步读盘：账本要在第一次请求前就可用，没必要走异步。 */
  loadSync() {
    let raw
    try {
      raw = JSON.parse(readFileSync(this.path, 'utf8'))
    } catch {
      this.entries = []
      return
    }
    const list = Array.isArray(raw?.entries) ? raw.entries : []
    const cutoff = Date.now() - KEEP_DAYS * 24 * 3_600_000
    this.entries = list
      .filter((entry) => entry !== null && typeof entry === 'object' && finiteOrUndefined(entry.at) !== undefined)
      .filter((entry) => entry.at >= cutoff)
      .slice(-KEEP_ENTRIES)
  }

  /**
   * 记一次调用。
   *
   * 字段缺省就整个省掉：`undefined` 写进 JSON 会变成 `null`，
   * 汇总时再把 `null` 当 0 会算错分母。
   */
  record(entry) {
    const at = finiteOrUndefined(entry?.at) ?? Date.now()
    const record = {
      at,
      model: String(entry?.model ?? ''),
      ok: entry?.ok === true,
      totalMs: finiteOrUndefined(entry?.totalMs) ?? 0,
      // 主动停止（点了停止按钮）既不是成功也不是失败，单独一格，
      // 否则它会把错误率算高，或者被算成一次零 token 的成功。
      ...(entry?.cancelled === true ? { cancelled: true } : {}),
      ...(entry?.error === undefined ? {} : { error: String(entry.error).slice(0, 300) }),
      ...(finiteOrUndefined(entry?.ttftMs) === undefined ? {} : { ttftMs: Math.round(entry.ttftMs) }),
      ...(finiteOrUndefined(entry?.inputTokens) === undefined ? {} : { inputTokens: entry.inputTokens }),
      ...(finiteOrUndefined(entry?.outputTokens) === undefined ? {} : { outputTokens: entry.outputTokens }),
      ...(finiteOrUndefined(entry?.cacheReadTokens) === undefined ? {} : { cacheReadTokens: entry.cacheReadTokens }),
      ...(finiteOrUndefined(entry?.cacheWriteTokens) === undefined ? {} : { cacheWriteTokens: entry.cacheWriteTokens }),
      ...(finiteOrUndefined(entry?.totalTokens) === undefined ? {} : { totalTokens: entry.totalTokens }),
      // 上游真实模型（响应头 X-Dumate-Gw-Realmodel），见 lib/real-model.mjs。
      ...(typeof entry?.realModel === 'string' && entry.realModel !== '' ? { realModel: entry.realModel } : {}),
      ...(typeof entry?.realModelName === 'string' && entry.realModelName !== ''
        ? { realModelName: entry.realModelName }
        : {}),
    }
    this.entries.push(record)
    const cutoff = Date.now() - KEEP_DAYS * 24 * 3_600_000
    const pruned = this.entries.filter((item) => item.at >= cutoff)
    this.entries = pruned.slice(-KEEP_ENTRIES)
    this.scheduleFlush()
    return record
  }

  scheduleFlush() {
    if (this.flushTimer !== undefined) return
    this.flushTimer = setTimeout(() => {
      this.flushTimer = undefined
      this.flush()
    }, FLUSH_DELAY_MS)
    this.flushTimer.unref?.()
  }

  /** 立即落盘（测试和进程退出前用）。失败不抛：记不下来不该让聊天失败。 */
  flush() {
    const body = JSON.stringify({ version: 1, entries: this.entries }, null, 2)
    try {
      mkdirSync(dirname(this.path), { recursive: true })
      const tmp = `${this.path}.${process.pid}-${Math.random().toString(36).slice(2, 10)}.tmp`
      try {
        writeFileSync(tmp, body, { mode: 0o600 })
        renameSync(tmp, this.path)
      } catch {
        try { unlinkSync(tmp) } catch { /* 不存在就算了 */ }
        writeFileSync(this.path, body, { mode: 0o600 })
      }
      try { chmodSync(this.path, 0o600) } catch { /* Windows 上空操作 */ }
    } catch (error) {
      this.logger?.warn?.('dsh-dumate-connect: 用量账本写盘失败', error)
    }
  }

  /**
   * 给前端的快照：今天、最近 7 天、按模型、最近若干条明细。
   *
   * `recent` 新的在前（界面按时间倒序读），`days` 旧的在前（画图从左到右）。
   */
  snapshot(options = {}) {
    const recentLimit = finiteOrUndefined(options.recent) ?? 20
    const now = Date.now()
    const today = dayKey(now)
    const todayEntries = this.entries.filter((entry) => dayKey(entry.at) === today)

    const byDay = new Map()
    for (const entry of this.entries) {
      const key = dayKey(entry.at)
      const bucket = byDay.get(key)
      if (bucket === undefined) byDay.set(key, [entry])
      else bucket.push(entry)
    }
    const days = [...byDay.entries()]
      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([date, list]) => ({ date, ...summarize(list) }))

    const byModel = new Map()
    for (const entry of this.entries) {
      const key = entry.model === '' ? '(未知)' : entry.model
      const bucket = byModel.get(key)
      if (bucket === undefined) byModel.set(key, [entry])
      else bucket.push(entry)
    }
    const models = [...byModel.entries()]
      .map(([id, list]) => ({ id, ...summarize(list) }))
      .sort((a, b) => b.totalTokens - a.totalTokens)

    const newestFirst = [...this.entries].reverse()
    return {
      today: summarize(todayEntries),
      days,
      models,
      recent: newestFirst.slice(0, recentLimit),
      last: newestFirst[0],
      since: this.entries.length === 0 ? undefined : this.entries[0].at,
    }
  }
}
