import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { DumatePointsLedger, pointsFilePath } from '../lib/points.mjs'

let dir
const label = (text) => text

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'points-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function make(options = {}) {
  return new DumatePointsLedger({ path: join(dir, 'points.json'), ...options })
}

test('第一次采样只建立基准，不算消耗', () => {
  const ledger = make()
  assert.equal(ledger.observe({ balance: 30_000, total: 30_500 }, { at: Date.now() }), true)
  const today = ledger.snapshot().today
  assert.equal(today.spent, 0, label('没有前值就没有差额'))
  assert.equal(today.samples, 1)
  assert.equal(today.balance, 30_000)
})

test('余额下降记为消耗', () => {
  const ledger = make()
  const now = Date.now()
  ledger.observe({ balance: 30_000, total: 30_500 }, { at: now })
  ledger.observe({ balance: 29_900, total: 30_500 }, { at: now + 1000 })
  const today = ledger.snapshot().today
  assert.equal(today.spent, 100)
  assert.equal(today.gained, 0)
  assert.equal(today.expired, 0)
})

test('余额上升记为获得（签到/赠送）', () => {
  const ledger = make()
  const now = Date.now()
  ledger.observe({ balance: 30_000, total: 30_500 }, { at: now })
  ledger.observe({ balance: 32_000, total: 32_500 }, { at: now + 1000 })
  const today = ledger.snapshot().today
  assert.equal(today.gained, 2000)
  assert.equal(today.spent, 0)
})

test('积分包到期造成的下降算过期，不算消耗', () => {
  const ledger = make()
  const now = Date.now()
  ledger.observe({ balance: 30_000, total: 30_500 }, { at: now })
  // 一个 5000 分的包到期：total 少 5000，余额也少 5000
  ledger.observe({ balance: 25_000, total: 25_500 }, { at: now + 1000 })
  const today = ledger.snapshot().today
  assert.equal(today.expired, 5000, label('包消失的部分是过期'))
  assert.equal(today.spent, 0, label('不该记成消耗'))
})

test('过期与消耗同时发生时各归各的', () => {
  const ledger = make()
  const now = Date.now()
  ledger.observe({ balance: 30_000, total: 30_500 }, { at: now })
  // total 少 5000（过期），余额少 5300 → 过期 5000 + 消耗 300
  ledger.observe({ balance: 24_700, total: 25_500 }, { at: now + 1000 })
  const today = ledger.snapshot().today
  assert.equal(today.expired, 5000)
  assert.equal(today.spent, 300)
})

test('包的减少量大于余额下降时，过期只记实际下降的那部分', () => {
  const ledger = make()
  const now = Date.now()
  ledger.observe({ balance: 30_000, total: 30_500 }, { at: now })
  // total 少 5000，但余额只少 100 → 过期最多 100，剩下的包减少不是这次造成的
  ledger.observe({ balance: 29_900, total: 25_500 }, { at: now + 1000 })
  const today = ledger.snapshot().today
  assert.equal(today.expired, 100)
  assert.equal(today.spent, 0)
})

test('节流：自动采样间隔太近就丢弃，手动不节流', () => {
  const ledger = make()
  const now = Date.now()
  ledger.observe({ balance: 30_000, total: 30_500 }, { at: now })
  assert.equal(ledger.observe({ balance: 29_900, total: 30_500 }, { at: now + 1000, throttle: true }), false)
  assert.equal(ledger.snapshot().today.spent, 0, label('被节流的采样不该产生差额'))
  // 手动采样（不传 throttle）必须生效
  assert.equal(ledger.observe({ balance: 29_900, total: 30_500 }, { at: now + 2000 }), true)
  assert.equal(ledger.snapshot().today.spent, 100)
})

test('超过节流窗口后自动采样恢复', () => {
  const ledger = make()
  const now = Date.now()
  ledger.observe({ balance: 30_000, total: 30_500 }, { at: now })
  assert.equal(ledger.observe({ balance: 29_900, total: 30_500 }, { at: now + 25_000, throttle: true }), true)
  assert.equal(ledger.snapshot().today.spent, 100)
})

test('跨天分别记账', () => {
  const ledger = make()
  const day1 = new Date(2026, 11, 7, 10, 0, 0).getTime()
  const day2 = new Date(2026, 11, 8, 10, 0, 0).getTime()
  ledger.observe({ balance: 30_000, total: 30_500 }, { at: day1 })
  ledger.observe({ balance: 29_000, total: 30_500 }, { at: day1 + 60_000 })
  // 第二天第一次采样：不上一天的差额（那是跨天，来源未知），只重建基准
  ledger.observe({ balance: 28_000, total: 30_500 }, { at: day2 })
  const days = ledger.snapshot().days
  assert.deepEqual(days.map((day) => day.date), ['2026-12-07', '2026-12-08'])
  assert.equal(days[0].spent, 1000)
  assert.equal(days[1].spent, 0, label('跨天差额不记到当天'))

  // 第二天第二次采样才有当天的消耗
  ledger.observe({ balance: 27_700, total: 30_500 }, { at: day2 + 60_000 })
  assert.equal(ledger.snapshot().days[1].spent, 300)
})

test('跨天不把关机期间的消耗算到开机那天', () => {
  const ledger = make()
  const day1 = new Date(2026, 11, 7, 22, 0, 0).getTime()
  const day2 = new Date(2026, 11, 8, 9, 0, 0).getTime()
  ledger.observe({ balance: 30_000, total: 30_500 }, { at: day1 })
  // 关机一整晚，第二天开机第一次采样：余额掉了很多，但不该记成当天消耗
  ledger.observe({ balance: 20_000, total: 30_500 }, { at: day2 })
  const days = ledger.snapshot().days
  assert.equal(days.find((day) => day.date === '2026-12-08').spent, 0, label('跨天差额记为未知，不污染当天'))
})

test('重启后从最后一条日记录恢复基准', () => {
  const path = join(dir, 'points.json')
  const now = Date.now()
  const first = new DumatePointsLedger({ path })
  first.observe({ balance: 30_000, total: 30_500 }, { at: now })
  first.observe({ balance: 29_000, total: 30_500 }, { at: now + 1000 })
  first.flush()

  const second = new DumatePointsLedger({ path })
  second.loadSync()
  // 重启后的第一次采样应当接着 29_000 算，而不是重新建立基准
  second.observe({ balance: 28_500, total: 30_500 }, { at: now + 2000 })
  assert.equal(second.snapshot().today.spent, 1500, label('1000（重启前）+ 500（重启后）'))
})

test('超过 7 天的记录被丢掉', () => {
  const path = join(dir, 'points.json')
  // 用 10 天前，避开「正好 7 天」的边界：那属于保留范围内还是外，取决于时分秒。
  const old = new Date(2026, 11, 1, 10, 0, 0).getTime()
  const recent = new Date(2026, 11, 11, 10, 0, 0).getTime()
  writeFileSync(path, JSON.stringify({
    version: 1,
    days: [
      { date: '2026-11-20', spent: 500, gained: 0, expired: 0, samples: 2, first: old, last: old, balance: 1, total: 2 },
      { date: '2026-12-11', spent: 100, gained: 0, expired: 0, samples: 2, first: recent, last: recent, balance: 3, total: 4 },
    ],
  }))
  const ledger = new DumatePointsLedger({ path, now: () => recent })
  ledger.loadSync()
  assert.deepEqual(ledger.snapshot().days.map((day) => day.date), ['2026-12-11'])
})

test('坏文件退化成空账本，不抛', () => {
  const path = join(dir, 'points.json')
  writeFileSync(path, 'not json')
  const ledger = new DumatePointsLedger({ path })
  assert.deepEqual(ledger.loadSync(), [])
})

test('非法采样被忽略', () => {
  const ledger = make()
  assert.equal(ledger.observe({ balance: Number.NaN, total: 1 }), false)
  assert.equal(ledger.observe({}), false)
  assert.equal(ledger.observe(undefined), false)
  assert.deepEqual(ledger.snapshot().days, [])
})

test('快照给窗口合计', () => {
  const ledger = make()
  const day1 = new Date(2026, 11, 7, 10, 0, 0).getTime()
  const day2 = new Date(2026, 11, 8, 10, 0, 0).getTime()
  ledger.observe({ balance: 30_000, total: 30_500 }, { at: day1 })
  ledger.observe({ balance: 29_000, total: 30_500 }, { at: day1 + 1000 })
  // 次日第一次采样只重建基准（跨天差额不计），再采一次才有获得
  ledger.observe({ balance: 29_000, total: 30_500 }, { at: day2 })
  ledger.observe({ balance: 30_000, total: 30_500 }, { at: day2 + 1000 })
  ledger.observe({ balance: 29_700, total: 30_500 }, { at: day2 + 2000 })
  const window = ledger.snapshot().window
  assert.equal(window.spent, 1300, label('1000（首日） + 300（次日）'))
  assert.equal(window.gained, 1000)
})

test('落盘内容是每日聚合，不含原始采样', () => {
  const path = join(dir, 'points.json')
  const ledger = new DumatePointsLedger({ path })
  const now = Date.now()
  for (let i = 0; i < 5; i += 1) {
    ledger.observe({ balance: 30_000 - i * 100, total: 30_500 }, { at: now + i * 1000 })
  }
  ledger.flush()
  const saved = JSON.parse(readFileSync(path, 'utf8'))
  assert.equal(saved.days.length, 1)
  assert.equal(saved.days[0].samples, 5, label('只留采样计数，不存 5 条原始记录'))
  assert.equal(saved.days[0].spent, 400)
})

test('pointsFilePath 认 DSH_HOME', () => {
  const previous = process.env.DSH_HOME
  const previousFile = process.env.DUMATE_POINTS_FILE
  delete process.env.DUMATE_POINTS_FILE
  process.env.DSH_HOME = dir
  try {
    assert.equal(pointsFilePath(), join(dir, '.dumate-points.json'))
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    if (previousFile !== undefined) process.env.DUMATE_POINTS_FILE = previousFile
  }
})
