/**
 * adapter 发包路径的回归测试：只看发出去的 body，不发真实网络请求。
 *
 * 重点是 `prepareCall` —— 宿主真实走这条，而它曾经在「没有账本」时跳过
 * tools 的 `$ref` 内联，导致请求原样带着 `$ref` 出去（上游 400）。
 */
import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { DumateCatalog } from '../lib/catalog.mjs'
import { DumateUsageLedger } from '../lib/usage.mjs'
import { RealModelTracker } from '../lib/real-model.mjs'
import { createDumateAdapter } from '../lib/adapter.mjs'

const SSE_REPLY =
  'data: {"id":"gd-test","model":"model-text","choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":null}]}\n\n'
  + 'data: {"id":"gd-test","model":"model-text","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],'
  + '"usage":{"prompt_tokens":3,"completion_tokens":1,"total_tokens":4}}\n\n'
  + 'data: [DONE]\n\n'

/** 带本地 $ref 的工具参数。 */
const REF_SCHEMA = {
  type: 'object',
  properties: { level: { $ref: '#/$defs/Level' } },
  $defs: { Level: { type: 'string', enum: ['low', 'high'] } },
}

const OPTIONS = {
  provider: 'dumate',
  model: 'dm-auto-model/text.L1',
  maxTokens: 16,
  messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
  tools: [{ name: 't', description: 'd', parameters: REF_SCHEMA }],
}

let dir
let originalFetch
let captured

/**
 * 在测试体内设置登录态环境变量并保证恢复。
 *
 * 不能只靠 `beforeEach`：`--test-isolation=none` 下多个测试文件同进程，
 * `routes.test.mjs` 也改同名环境变量，钩子会交错、互相清掉。
 */
async function withAuth(run, { accountId = 'acct-1' } = {}) {
  const previousAuthFile = process.env.DUMATE_AUTH_FILE
  const previousHome = process.env.DSH_HOME
  const previousDevice = process.env.DUMATE_DEVICE_FILE
  const previousCookie = process.env.DUMATE_COOKIE
  const authFile = join(dir, `auth-${Math.random().toString(36).slice(2, 8)}.json`)
  writeFileSync(authFile, JSON.stringify({
    version: 1,
    cookie: 'bce-sessionid=fake',
    // `null` 表示"登录态里没有账号 id"；不能用 undefined 表达，
    // 默认参数会把 undefined 当成"没传"而回落到 acct-1。
    account: accountId === null ? {} : { id: accountId, name: 'x' },
  }))
  process.env.DUMATE_AUTH_FILE = authFile
  process.env.DSH_HOME = dir
  process.env.DUMATE_DEVICE_FILE = join(dir, 'device.json')
  delete process.env.DUMATE_COOKIE
  try {
    return await run()
  } finally {
    if (previousAuthFile === undefined) delete process.env.DUMATE_AUTH_FILE
    else process.env.DUMATE_AUTH_FILE = previousAuthFile
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    if (previousDevice === undefined) delete process.env.DUMATE_DEVICE_FILE
    else process.env.DUMATE_DEVICE_FILE = previousDevice
    if (previousCookie === undefined) delete process.env.DUMATE_COOKIE
    else process.env.DUMATE_COOKIE = previousCookie
  }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dumate-adapter-'))
  captured = []
  originalFetch = globalThis.fetch
  globalThis.fetch = async (_url, init) => {
    captured.push(String(init?.body ?? ''))
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(SSE_REPLY))
        controller.close()
      },
    }), {
      status: 200,
      headers: {
        'content-type': 'text/event-stream',
        'x-dumate-gw-realmodel': 'kimi-k3.1-pro',
        'x-dumate-gw-realmodel-displayname': 'Kimi-K3.1 Pro',
      },
    })
  }
})

afterEach(() => {
  globalThis.fetch = originalFetch
  rmSync(dir, { recursive: true, force: true })
})

function build(options = {}) {
  return createDumateAdapter({
    auth: { token: async () => 'test-token' },
    catalog: new DumateCatalog(),
    ...options,
  }).adapter
}

async function drain(stream) {
  for await (const _chunk of stream) { /* 只需跑完 */ }
}

test('prepareCall 在内联后的 tools 里没有 $ref', () => withAuth(async () => {
  const adapter = build()
  const call = await adapter.prepareCall('dumate', OPTIONS.model)
  await drain(call.stream(OPTIONS))
  const body = JSON.parse(captured[0])
  assert.equal(JSON.stringify(body.tools).includes('$ref'), false, 'prepareCall 发出去的 tools 不该带 $ref')
  assert.equal(body.tools[0].function.parameters.properties.level.enum.length, 2, '内联后保留 enum')
}))

test('没有账本时 prepareCall 也必须内联 $ref（回归哨兵）', () => withAuth(async () => {
  // 曾经写成「ledger 为空就提前 return call」，那会把 $ref 原样发出去。
  // 账本缺失只是不记用量，不该改变请求内容。
  const adapter = build({ ledger: undefined })
  const call = await adapter.prepareCall('dumate', OPTIONS.model)
  await drain(call.stream(OPTIONS))
  assert.equal(JSON.stringify(JSON.parse(captured[0]).tools).includes('$ref'), false)
}))

test('stream() 直连路径同样内联，且没有账本时也不退化', () => withAuth(async () => {
  const adapter = build({ ledger: undefined })
  await drain(adapter.stream(OPTIONS))
  assert.equal(JSON.stringify(JSON.parse(captured[0]).tools).includes('$ref'), false)
}))

test('请求体带上客户端同款 extra_parameters', () => withAuth(async () => {
  const adapter = build()
  await drain(adapter.stream(OPTIONS))
  const body = JSON.parse(captured[0])
  assert.deepEqual(body.extra_parameters, { request_source: 'qianfan-desk', user_domain_id: 'acct-1' })
}))

test('没有账号 id 时省略 user_domain_id，不发明空值', () => withAuth(async () => {
  const adapter = build()
  await drain(adapter.stream(OPTIONS))
  const body = JSON.parse(captured[0])
  assert.deepEqual(body.extra_parameters, { request_source: 'qianfan-desk' })
}, { accountId: null }))

test('响应头里的真实模型进账本，且每条只认领一次', () => withAuth(async () => {
  const ledger = new DumateUsageLedger({ path: join(dir, 'usage.json') })
  const realModel = new RealModelTracker()
  const adapter = build({ ledger, realModel })

  await drain(adapter.stream({ ...OPTIONS, model: 'model-text' }))
  await drain(adapter.stream({ ...OPTIONS, model: 'model-text' }))

  const recent = ledger.snapshot().recent
  assert.equal(recent.length, 2)
  assert.equal(recent[0].realModel, 'kimi-k3.1-pro')
  assert.equal(recent[0].realModelName, 'Kimi-K3.1 Pro')
  assert.equal(recent[1].realModel, 'kimi-k3.1-pro', '第二次请求也要拿到真实模型')
  assert.equal(realModel.snapshot().requested, 'model-text')
}))

test('调用方传进来的 options 不被就地改写', () => withAuth(async () => {
  const adapter = build()
  const options = { ...OPTIONS }
  const before = JSON.stringify(options)
  await drain(adapter.stream(options))
  assert.equal(JSON.stringify(options), before, '原 options 一个字节都不该变')
}))
