/**
 * 积分消耗推算（本地账本）。
 *
 * ## 上游没有「每次请求扣多少积分」
 *
 * 控制台只有 `points/quota_overview`：每个积分包的 `totalPoints` / `usedPoints`，
 * 没有时间维度，也没有按次明细。响应头里只有限流配额（`X-Ratelimit-*`），与积分无关。
 * 所以「每日消耗」只能靠**自己采样余额、算相邻两次的差值**，这是推算不是查询。
 *
 * ## 推算在哪些情况下是错的
 *
 * 这几条无法在代码里消除，只能如实标注：
 *
 * 1. **采样间隔内的消耗被归到间隔的后一次**（差额记在「后一次采样」那天）；
 * 2. **并发请求**分不清额度是谁用的 —— 差额是这批请求的合计；
 * 3. **积分包到期**会让余额下降，但那是过期不是消耗。所以采样时同时记下
 *    `total`（包总量），`total` 变小就说明有包消失，这段差额标 `expired`；
 * 4. **服务端结算延迟**：请求完成后立刻采样，余额可能还没扣。
 *
 * 因此卡片上不把它当精确账目展示，而是标「推算」并给出采样时间点。
 *
 * ## 为什么不存原始采样
 *
 * 一天几十次采样存下来没意义，只看得到每日合计。所以按 `YYYY-MM-DD` 聚合成
 * 一天一条：`{ date, spent, gained, samples, ... }`，文件不会随时间膨胀。
 *
 * @module dsh-dumate-connect/points
 */

import { chmodSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'

/** 保留天数。和用量账本一致。 */
const KEEP_DAYS = 7
/** 落盘节流。 */
const FLUSH_DELAY_MS = 2000
/**
 * 两次自动采样之间至少间隔多久。
 *
 * 太密会把控制台打爆（每次对话至少一次请求）；20 秒足以覆盖「一轮对话结束后
 * 结算完成」的时间窗口，又不至于把连续工具调用变成连续采样。
 */
const MIN_SAMPLE_INTERVAL_MS = 20_000

function dshDataDir() {
  const configured = process.env.DSH_HOME
  if (configured !== undefined && configured.trim() !== '') return configured.trim()
  return join(homedir(), '.dsh')
}

/** 账本文件路径。`DUMATE_POINTS_FILE` 可覆盖（测试用）。 */
export function pointsFilePath() {
  return process.env.DUMATE_POINTS_FILE || join(dshDataDir(), '.dumate-points.json')
}

/** 本地日期的 `YYYY-MM-DD`。 */
function dayKey(ms) {
  const date = new Date(ms)
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function finite(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/**
 * 每日积分账本。
 *
 * 只做两件事：`observe()` 收一次余额采样，`snapshot()` 给前端。
 */
export class DumatePointsLedger {
  /**
   * @param {{path?: string, logger?: {warn: Function}, now?: () => number}} [options]
   */
  constructor(options = {}) {
    this.path = options.path || pointsFilePath()
    this.logger = options.logger
    this.now = options.now ?? Date.now
    /** @type {Array<{date: string, spent: number, gained: number, expired: number, samples: number, first: number, last: number, balance: number, total: number}>} */
    this.days = []
    /** 上一次采样的原始值；用来算差额。不落盘（跨进程重启后从日记录里恢复）。 */
    this.previous = undefined
    this.flushTimer = undefined
    this.loaded = false
  }

  /** 读盘。启动时调一次。 */
  loadSync() {
    if (this.loaded) return this.days
    try {
      const raw = JSON.parse(readFileSync(this.path, 'utf8'))
      const cutoff = dayKey(this.now() - KEEP_DAYS * 24 * 3_600_000)
      this.days = (Array.isArray(raw?.days) ? raw.days : [])
        .filter((day) => day !== null && typeof day === 'object'
          && typeof day.date === 'string' && day.date >= cutoff)
        .map((day) => ({
          date: day.date,
          spent: Math.max(0, Number(day.spent ?? 0) || 0),
          gained: Math.max(0, Number(day.gained ?? 0) || 0),
          expired: Math.max(0, Number(day.expired ?? 0) || 0),
          samples: Math.max(0, Number(day.samples ?? 0) || 0),
          first: Number(day.first ?? 0) || 0,
          last: Number(day.last ?? 0) || 0,
          balance: Number(day.balance ?? 0) || 0,
          total: Number(day.total ?? 0) || 0,
        }))
        .sort((a, b) => (a.date < b.date ? -1 : 1))
      // 从最后一条日记录恢复基准，重启后第一次采样就能算出差额。
      const last = this.days[this.days.length - 1]
      if (last !== undefined && last.last > 0) {
        this.previous = { at: last.last, balance: last.balance, total: last.total, restored: true }
      }
    } catch {
      this.days = []
    }
    this.loaded = true
    return this.days
  }

  /** 今天这条（没有就建）。 */
  #todayBucket(at) {
    const key = dayKey(at)
    let bucket = this.days.find((day) => day.date === key)
    if (bucket === undefined) {
      bucket = { date: key, spent: 0, gained: 0, expired: 0, samples: 0, first: at, last: at, balance: 0, total: 0 }
      this.days.push(bucket)
      this.days.sort((a, b) => (a.date < b.date ? -1 : 1))
    }
    return bucket
  }

  /**
   * 收一次余额采样。
   *
   * @param {{balance: number, total: number}} sample
   * @param {{at?: number, throttle?: boolean}} [options] `throttle: true` 时按
   *   `MIN_SAMPLE_INTERVAL_MS` 丢弃过密的采样（自动采样用；手动点按钮不节流）
   * @returns {boolean} 是否真的记了一笔
   */
  observe(sample, options = {}) {
    const balance = finite(sample?.balance)
    const total = finite(sample?.total)
    if (balance === undefined || total === undefined) return false
    const at = finite(options.at) ?? this.now()

    // 自动采样节流。从磁盘恢复的基准不参与节流：它可能是几小时前的时间戳，
    // 恢复后的第一次采样必须落地重建「现在」的锚点，否则下一次采样会拿着
    // 旧锚点算出一个跨大段时间的假差额。
    if (options.throttle === true && this.previous !== undefined
      && this.previous.restored !== true
      && at - this.previous.at < MIN_SAMPLE_INTERVAL_MS) {
      return false
    }

    const bucket = this.#todayBucket(at)
    const first = bucket.samples === 0
    bucket.samples += 1
    if (first) bucket.first = at
    bucket.last = at
    bucket.balance = balance
    bucket.total = total

    if (this.previous !== undefined) {
      const delta = balance - this.previous.balance
      // 从磁盘恢复的基准可能是几小时甚至几天前的。跨天的差额记到今天会把
      // 「上次关机期间的消耗」全算在开机那天，所以只接受同一天的差额。
      const sameDay = dayKey(this.previous.at) === dayKey(at)
      if (sameDay && delta < 0) {
        const drop = -delta
        // `total` 变小说明有积分包消失（到期 / 被收回）。余额下降里的这一部分
        // 是「过期」不是「用掉」，必须分开记，否则到期那天会被算成巨额消耗。
        // 两者取小：包里消失的量不可能超过余额实际下降的量。
        const shrank = Math.max(0, this.previous.total - total)
        const expired = Math.min(shrank, drop)
        bucket.expired += expired
        bucket.spent += drop - expired
      } else if (sameDay && delta > 0) {
        bucket.gained += delta
      }
    }

    this.previous = { at, balance, total }
    this.#prune(at)
    this.#scheduleFlush()
    return true
  }

  #prune(now) {
    const cutoff = dayKey(now - KEEP_DAYS * 24 * 3_600_000)
    this.days = this.days.filter((day) => day.date >= cutoff)
  }

  #scheduleFlush() {
    if (this.flushTimer !== undefined) return
    this.flushTimer = setTimeout(() => {
      this.flushTimer = undefined
      this.flush()
    }, FLUSH_DELAY_MS)
    this.flushTimer.unref?.()
  }

  /** 立即落盘。失败只 warn：记不下来不该让聊天失败。 */
  flush() {
    const body = JSON.stringify({ version: 1, days: this.days }, null, 2)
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
      this.logger?.warn?.('dsh-dumate-connect: 积分账本写盘失败', error)
    }
  }

  /**
   * 给前端的快照。
   *
   * `days` 旧的在前（画图从左到右），`today` 单独给一条方便卡片直接用。
   */
  snapshot() {
    const key = dayKey(this.now())
    const today = this.days.find((day) => day.date === key)
    const sum = (field) => this.days.reduce((total, day) => total + day[field], 0)
    return {
      enabled: true,
      days: this.days.map((day) => ({ ...day })),
      ...(today === undefined ? {} : { today: { ...today } }),
      window: { spent: sum('spent'), gained: sum('gained'), expired: sum('expired') },
      ...(this.previous === undefined ? {} : { current: { balance: this.previous.balance, total: this.previous.total, at: this.previous.at } }),
    }
  }
}
