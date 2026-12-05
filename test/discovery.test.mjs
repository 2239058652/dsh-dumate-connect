/**
 * 运行时模型目录发现。
 *
 * 用注入的 fetcher，不发真实请求。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { DumateDiscovery } from '../lib/discovery.mjs'

/** 造一个返回固定 JSON 的 fetcher。 */
function fetcherOf(payload, status = 200) {
  const calls = []
  const fetch = async (url, init) => {
    calls.push({ url, init })
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => payload,
    }
  }
  return { fetch, calls }
}

test('拉到目录后给出未登记的 id，排除内部管线', async () => {
  const { fetch } = fetcherOf({
    data: [
      { id: 'deepseek-v41-flash' }, // 内置已有
      { id: 'some-new-model' }, // 未登记
      { id: 'qwen3-embedding-4b' }, // 内部件
      { id: 'llm-mock' },
      { id: 'dumate-image0.1' },
      { id: 'model-routing' },
    ],
  })
  const discovery = new DumateDiscovery({ fetcher: fetch })
  const result = await discovery.refresh({ token: 't' })
  assert.deepEqual(result.unknown, ['some-new-model'])
  assert.equal(result.ids.includes('deepseek-v41-flash'), true)
})

test('刻意排除的路由档位不算"发现新模型"', async () => {
  // 这 7 个 id 在网关目录里真实存在，但我们主动不要它们。
  // 不排除的话每次拉目录都会报 7 条假警报。
  const { fetch } = fetcherOf({
    data: [
      { id: 'model-text' },
      { id: 'dm-auto-model/text.L0' },
      { id: 'dm-auto-model/text.L1' },
      { id: 'dm-auto-model/text.L2' },
      { id: 'dm-auto-model/mm.L0' },
      { id: 'dm-auto-model/mm.L1' },
      { id: 'dm-auto-model/mm.L2' },
      { id: 'genuinely-new' },
    ],
  })
  const discovery = new DumateDiscovery({ fetcher: fetch })
  const result = await discovery.refresh({ token: 't' })
  assert.deepEqual(result.unknown, ['genuinely-new'])
  // 目录里仍然记录它们（ids 是全量），只是不报给用户
  assert.equal(result.ids.length, 8)
})

test('请求带上 Bearer token 与目录专用 UA', async () => {
  const { fetch, calls } = fetcherOf({ data: [] })
  const discovery = new DumateDiscovery({ fetcher: fetch })
  await discovery.refresh({ token: 'tok-123' })
  assert.equal(calls.length, 1)
  assert.match(calls[0].url, /\/gateway\/apis\/v1\/models$/)
  assert.equal(calls[0].init.headers.Authorization, 'Bearer tok-123')
  assert.match(calls[0].init.headers['User-Agent'], /^DumateApp\//)
})

test('三种响应形状都认', async () => {
  for (const payload of [
    { data: [{ id: 'a' }] },
    { models: [{ id: 'b' }] },
    { result: { models: [{ id: 'c' }] } },
    ['d'],
  ]) {
    const { fetch } = fetcherOf(payload)
    const discovery = new DumateDiscovery({ fetcher: fetch })
    const result = await discovery.refresh({ token: 't' })
    assert.equal(result.ids.length, 1, JSON.stringify(payload))
  }
})

test('HTTP 失败返回 undefined 而不是抛', async () => {
  const { fetch } = fetcherOf({}, 500)
  const discovery = new DumateDiscovery({ fetcher: fetch })
  assert.equal(await discovery.refresh({ token: 't' }), undefined)
  assert.equal(discovery.peek(), undefined)
})

test('fetcher 抛错也返回 undefined', async () => {
  const discovery = new DumateDiscovery({
    fetcher: async () => { throw new Error('网络断了') },
  })
  assert.equal(await discovery.refresh({ token: 't' }), undefined)
})

test('空目录不算成功（不写缓存）', async () => {
  const { fetch } = fetcherOf({ data: [] })
  const discovery = new DumateDiscovery({ fetcher: fetch })
  assert.equal(await discovery.refresh({ token: 't' }), undefined)
})

test('TTL 内不重复请求，force 才重新拉', async () => {
  const { fetch, calls } = fetcherOf({ data: [{ id: 'x' }] })
  const discovery = new DumateDiscovery({ fetcher: fetch })
  await discovery.refresh({ token: 't' })
  await discovery.refresh({ token: 't' })
  assert.equal(calls.length, 1, 'TTL 内应复用缓存')
  await discovery.refresh({ token: 't', force: true })
  assert.equal(calls.length, 2, 'force 应绕过 TTL')
})

test('peek 同步返回上次结果', async () => {
  const { fetch } = fetcherOf({ data: [{ id: 'x' }] })
  const discovery = new DumateDiscovery({ fetcher: fetch })
  assert.equal(discovery.peek(), undefined)
  await discovery.refresh({ token: 't' })
  assert.deepEqual(discovery.peek().unknown, ['x'])
})
