/**
 * 用量账本：保留期、统计口径、落盘。
 *
 * 这里刻意只测「算法与边界」，不测宿主流：账本是纯数据层，适配器埋点的
 * 正确性靠真实宿主验证，mock 出来的 chunk 流证明不了什么。
 */

import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { DumateUsageLedger, dayKey } from '../lib/usage.mjs'

let dir

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dumate-usage-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

/** 造一条记录；`ageMs` 是「多久以前」。 */
function entry(ageMs = 0, overrides = {}) {
  return {
    at: Date.now() - ageMs,
    model: 'deepseek-v41-flash',
    ok: true,
    totalMs: 1200,
    ttftMs: 400,
    inputTokens: 100,
    outputTokens: 40,
    totalTokens: 140,
    ...overrides,
  }
}

test('未落盘时为空账本，不抛', () => {
  const ledger = new DumateUsageLedger({ path: join(dir, 'none.json') })
  const snap = ledger.snapshot()
  assert.equal(snap.today.requests, 0)
  assert.deepEqual(snap.days, [])
  assert.equal(snap.last, undefined)
})

test('记录后能看到今日汇总与最近一条', () => {
  const ledger = new DumateUsageLedger({ path: join(dir, 'usage.json') })
  ledger.record(entry())
  const snap = ledger.snapshot()
  assert.equal(snap.today.requests, 1)
  assert.equal(snap.today.ok, 1)
  assert.equal(snap.today.totalTokens, 140)
  assert.equal(snap.today.medianTtftMs, 400)
  assert.equal(snap.last.model, 'deepseek-v41-flash')
  ledger.flush()
})

test('缓存命中率的分母是 prompt 侧全部 token（含缓存），不是新输入', () => {
  const ledger = new DumateUsageLedger({ path: join(dir, 'usage.json') })
  // 新输入 100 + 缓存 300 → 命中率 300/400 = 0.75
  ledger.record(entry(0, { cacheReadTokens: 300, totalTokens: 440 }))
  assert.equal(ledger.snapshot().today.cacheHitRatio, 0.75)
  ledger.flush()
})

test('没有缓存命中时命中率就是 0，不是缺失', () => {
  const ledger = new DumateUsageLedger({ path: join(dir, 'usage.json') })
  ledger.record(entry())
  // 有请求、有 prompt token，命中 0 是真实结论，不该显示成 "-"
  assert.equal(ledger.snapshot().today.cacheHitRatio, 0)
  ledger.flush()
})

test('只统计 token 全缺的失败请求时不给命中率（分母为 0）', () => {
  const ledger = new DumateUsageLedger({ path: join(dir, 'usage.json') })
  ledger.record({ at: Date.now(), model: 'm', ok: false, totalMs: 5, inputTokens: undefined, outputTokens: undefined })
  assert.equal('cacheHitRatio' in ledger.snapshot().today, false)
  ledger.flush()
})

test('首字中位比平均抗长尾', () => {
  const ledger = new DumateUsageLedger({ path: join(dir, 'usage.json') })
  for (const ms of [100, 110, 120, 9000]) ledger.record(entry(0, { ttftMs: ms }))
  const today = ledger.snapshot().today
  assert.equal(today.medianTtftMs, 115)
  // 平均被那一次 9 秒拉高，正说明两个值要同时给
  assert.equal(today.avgTtftMs, Math.round((100 + 110 + 120 + 9000) / 4))
  ledger.flush()
})

test('失败的请求不进首字统计，但进请求数与错误数', () => {
  const ledger = new DumateUsageLedger({ path: join(dir, 'usage.json') })
  ledger.record(entry(0, { ok: false, error: 'HTTP 429', ttftMs: undefined }))
  const today = ledger.snapshot().today
  assert.equal(today.requests, 1)
  assert.equal(today.errors, 1)
  assert.equal(today.medianTtftMs, undefined)
  ledger.flush()
})

test('主动停止的记录单独计数，不污染错误率与首字统计', () => {
  const ledger = new DumateUsageLedger({ path: join(dir, 'usage.json') })
  ledger.record(entry())
  ledger.record(entry(0, { ok: false, cancelled: true, ttftMs: 300 }))
  const today = ledger.snapshot().today
  assert.equal(today.requests, 2)
  assert.equal(today.ok, 1)
  assert.equal(today.errors, 0, '停止不是失败')
  assert.equal(today.cancelled, 1)
  // 停止那次没有走完，首字不该算进「平常多快」
  assert.equal(today.medianTtftMs, 400)
  ledger.flush()
})

test('真实模型随记录落盘，旧记录没有这个字段也不补空值', () => {
  const ledger = new DumateUsageLedger({ path: join(dir, 'usage.json') })
  ledger.record(entry(0, {
    model: 'dm-auto-model/text.L1',
    realModel: 'kimi-k3.1-pro',
    realModelName: 'Kimi-K3.1 Pro',
  }))
  // 没有响应头观测到的请求（例如还没发过、或上游没给）：字段整个省掉，不写 null
  ledger.record(entry(0, { model: 'model-text' }))
  const recent = ledger.snapshot().recent
  assert.equal(recent[0].realModel, undefined)
  assert.equal('realModel' in recent[0], false, '缺省字段不该写成 null')
  assert.equal(recent[1].realModel, 'kimi-k3.1-pro')
  assert.equal(recent[1].realModelName, 'Kimi-K3.1 Pro')
  ledger.flush()
})

test('空串的真实模型名不落盘', () => {
  const ledger = new DumateUsageLedger({ path: join(dir, 'usage.json') })
  ledger.record(entry(0, { model: 'model-text', realModel: 'qwen4-max', realModelName: '' }))
  const last = ledger.snapshot().recent[0]
  assert.equal(last.realModel, 'qwen4-max')
  assert.equal('realModelName' in last, false, 'qwen 系没给展示名时不该存空串')
  ledger.flush()
})

test('按模型汇总并按 token 降序', () => {
  const ledger = new DumateUsageLedger({ path: join(dir, 'usage.json') })
  ledger.record(entry(0, { model: 'kimi-k31', totalTokens: 10 }))
  ledger.record(entry(0, { model: 'deepseek-v41-flash', totalTokens: 500 }))
  ledger.record(entry(0, { model: 'deepseek-v41-flash', totalTokens: 500 }))
  const models = ledger.snapshot().models
  assert.deepEqual(models.map((m) => m.id), ['deepseek-v41-flash', 'kimi-k31'])
  assert.equal(models[0].requests, 2)
  assert.equal(models[0].totalTokens, 1000)
  ledger.flush()
})

test('超过 7 天的记录在读盘时被丢掉', () => {
  const path = join(dir, 'usage.json')
  const now = Date.now()
  const write = (entries) => {
    writeFileSync(path, JSON.stringify({ version: 1, entries }))
  }
  // 直接构造文件：8 天前那条必须消失，今天这条要留下
  const eightDays = 8 * 24 * 3_600_000
  write([
    { at: now - eightDays, model: 'old', ok: true, totalMs: 1, totalTokens: 1 },
    { at: now - 1000, model: 'new', ok: true, totalMs: 1, totalTokens: 1 },
  ])
  const ledger = new DumateUsageLedger({ path })
  const snap = ledger.snapshot()
  assert.equal(snap.today.requests, 1)
  assert.equal(snap.last.model, 'new')
})

test('条数上限：只保留最近 400 条', () => {
  const ledger = new DumateUsageLedger({ path: join(dir, 'usage.json') })
  const now = Date.now()
  for (let i = 0; i < 420; i += 1) {
    ledger.record({ at: now - (420 - i) * 1000, model: 'm', ok: true, totalMs: 1 })
  }
  assert.equal(ledger.entries.length, 400)
  // 留下的是最新的那 400 条
  assert.equal(ledger.entries[399].at, now - 1000)
  ledger.flush()
})

test('落盘后可重新读回，坏文件退化成空账本', () => {
  const path = join(dir, 'usage.json')
  const first = new DumateUsageLedger({ path })
  first.record(entry())
  first.flush()
  assert.equal(existsSync(path), true)
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).entries.length, 1)

  const second = new DumateUsageLedger({ path })
  assert.equal(second.snapshot().today.requests, 1)

  writeFileSync(path, '{ 坏掉的 json')
  const third = new DumateUsageLedger({ path })
  assert.equal(third.snapshot().today.requests, 0)
})

test('dayKey 用本地时区的日历日', () => {
  const stamp = new Date(2026, 11, 4, 13, 30, 0).getTime()
  assert.equal(dayKey(stamp), '2026-12-04')
})
