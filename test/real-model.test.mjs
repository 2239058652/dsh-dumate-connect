import { test } from 'node:test'
import assert from 'node:assert/strict'

import { RealModelTracker } from '../lib/real-model.mjs'

const headers = {
  'X-Dumate-Gw-Realmodel': 'deepseek-v4.1-flash-low-latency-1017',
  'X-Dumate-Gw-Realmodel-Displayname': 'DeepSeek-V4.1 Flash',
  'X-Ratelimit-Remaining-Requests': '157089',
  'X-Ratelimit-Remaining-Tokens': '501877092',
}

test('小写响应头也能识别，快照带展示名与剩余额度', () => {
  const tracker = new RealModelTracker()
  tracker.observe({ 'x-dumate-gw-realmodel': 'qwen4-max', 'x-dumate-gw-realmodel-displayname': 'Qwen4-Max' }, 'model-text')
  const snapshot = tracker.snapshot()
  assert.equal(snapshot.id, 'qwen4-max')
  assert.equal(snapshot.name, 'Qwen4-Max')
  assert.equal(snapshot.requested, 'model-text')
})

test('没有真实模型头时不产生快照', () => {
  const tracker = new RealModelTracker()
  tracker.observe({ 'content-type': 'text/event-stream' }, 'model-text')
  assert.equal(tracker.snapshot(), undefined)
})

test('剩余额度是数字，缺了就省掉字段', () => {
  const tracker = new RealModelTracker()
  tracker.observe(headers, 'model-text')
  assert.equal(tracker.snapshot().remainingRequests, 157089)
  assert.equal(tracker.snapshot().remainingTokens, 501877092)

  const bare = new RealModelTracker()
  bare.observe({ 'X-Dumate-Gw-Realmodel': 'x' }, 'model-text')
  assert.equal(bare.snapshot().remainingRequests, undefined)
})

test('claimSince 只认领开始时间之后的观测，且不重复认领', () => {
  const tracker = new RealModelTracker()
  const startedAt = Date.now()
  tracker.observe(headers, 'model-text')
  const first = tracker.claimSince(startedAt)
  assert.equal(first.id, headers['X-Dumate-Gw-Realmodel'])
  assert.equal(tracker.claimSince(startedAt), undefined)
})

test('开始前的旧观测不会被后面的请求认领', () => {
  const tracker = new RealModelTracker()
  tracker.observe(headers, 'model-text')
  const later = Date.now() + 1
  assert.equal(tracker.claimSince(later), undefined)
})
