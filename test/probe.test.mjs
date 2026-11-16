import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'

import { probeModels } from '../lib/probe.mjs'

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

/** 用一张表替换 fetch：按 model id 决定响应。 */
function stubFetch(plan) {
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body)
    const outcome = plan[body.model] ?? { status: 500, text: 'unplanned' }
    if (outcome instanceof Error) throw outcome
    if (typeof outcome === 'object' && outcome.status === 200) {
      return new Response(JSON.stringify({ model: outcome.echo ?? body.model, choices: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    return new Response(outcome.text ?? '', { status: outcome.status ?? 500 })
  }
}

test('请求体按 8 token 的极小请求发出，且带 Bearer', async () => {
  let seen = null
  globalThis.fetch = async (url, init) => {
    seen = { url, headers: init.headers, body: JSON.parse(init.body) }
    return new Response(JSON.stringify({ model: 'glm-53' }), { status: 200 })
  }
  await probeModels(['glm-53'], 'tok-123')
  assert.equal(seen.url, 'https://dumate-svc.baidu.com/gateway/apis/v1/chat/completions')
  assert.equal(seen.headers.Authorization, 'Bearer tok-123')
  assert.equal(seen.body.max_tokens, 8)
  assert.equal(seen.body.stream, false)
})

test('200 且回显一致判可用；回显不一致只记 detail 不改判定', async () => {
  stubFetch({
    'glm-53': { status: 200, echo: 'glm-53' },
    'model-text': { status: 200, echo: 'model-text' },
  })
  const rows = await probeModels(['glm-53', 'model-text'], 't')
  assert.deepEqual(rows.map((row) => row.verdict), ['ok', 'ok'])
  assert.equal(rows[0].detail, '')
})

test('回显不同 id 时把差异写进 detail', async () => {
  stubFetch({ 'glm-53': { status: 200, echo: 'glm-52' } })
  const [row] = await probeModels(['glm-53'], 't')
  assert.equal(row.verdict, 'ok')
  assert.match(row.detail, /glm-52/)
})

test('401 带登录字样判 signin，不带判 no-access', async () => {
  stubFetch({
    a: { status: 401, text: JSON.stringify({ error: { message: '登录凭证已过期' } }) },
    b: { status: 403, text: JSON.stringify({ error: { message: 'forbidden' } }) },
  })
  const rows = await probeModels(['a', 'b'], 't')
  assert.equal(rows.find((row) => row.id === 'a').verdict, 'signin')
  assert.equal(rows.find((row) => row.id === 'b').verdict, 'no-access')
})

test('404 判 bad-id，5xx 与 429 判 error', async () => {
  stubFetch({
    x: { status: 404, text: '{"error":{"message":"model not found"}}' },
    y: { status: 500, text: 'boom' },
    z: { status: 429, text: '{"error":{"message":"rate limited"}}' },
  })
  const rows = await probeModels(['x', 'y', 'z'], 't')
  const byId = new Map(rows.map((row) => [row.id, row.verdict]))
  assert.equal(byId.get('x'), 'bad-id')
  assert.equal(byId.get('y'), 'error')
  assert.equal(byId.get('z'), 'error')
})

test('额度类报错即使 200 以外的状态也判 no-access', async () => {
  stubFetch({ m: { status: 400, text: '{"error":{"message":"积分不足"}}' } })
  const [row] = await probeModels(['m'], 't')
  assert.equal(row.verdict, 'no-access')
})

test('超时与网络错误不会抛出，统一判 error', async () => {
  const timeout = new Error('timed out')
  timeout.name = 'TimeoutError'
  stubFetch({ slow: timeout, broken: new Error('ECONNRESET') })
  const rows = await probeModels(['slow', 'broken'], 't')
  assert.equal(rows.find((row) => row.id === 'slow').detail, '超时')
  assert.equal(rows.find((row) => row.id === 'broken').verdict, 'error')
})

test('3xx 判 signin，重复 id 只探一次', async () => {
  let calls = 0
  globalThis.fetch = async () => {
    calls += 1
    return new Response('', { status: 302, headers: { location: '/login' } })
  }
  const rows = await probeModels(['a', 'a', ''], 't')
  assert.equal(calls, 1)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].verdict, 'signin')
})

test('结果顺序与输入一致', async () => {
  stubFetch({ a: { status: 200 }, b: { status: 404, text: 'x' }, c: { status: 200 } })
  const rows = await probeModels(['a', 'b', 'c'], 't')
  assert.deepEqual(rows.map((row) => row.id), ['a', 'b', 'c'])
})
