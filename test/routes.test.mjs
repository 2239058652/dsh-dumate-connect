import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { DumateCatalog } from '../lib/catalog.mjs'
import { registerDumateRoutes } from '../lib/web.mjs'

/** 捕获注册的路由，返回一个能直接调 handler 的小驱动。 */
function harness({ whoami, checkInState, checkIn, ledger } = {}) {
  const routes = new Map()
  const ctx = {
    webServer: { register: (def) => { routes.set(def.path, def.handler); return () => {} } },
    effect: (fn) => fn(),
  }
  const catalog = new DumateCatalog()
  let blocked = []
  let extra = []
  const settings = {
    blockedIds: () => blocked,
    setBlocked: async (ids) => { blocked = ids; catalog.setBlocked(ids) },
    extraIds: () => extra,
    setExtra: async (ids) => { extra = ids; catalog.setExtra(ids) },
  }
  const auth = {
    whoami: whoami ?? (async () => ({ name: '测试账号', id: '2f91d60ea2ff4f9796a0a0a044f63de0', subscribed: true, balance: 30450, total: 30500 })),
    checkInState: checkInState ?? (async () => ({ claimedToday: true, days: 1, points: 500 })),
    checkIn: checkIn ?? (async () => ({ claimedToday: true, justClaimed: false, gained: 0, days: 1, points: 500 })),
    token: async () => 'test-token',
  }
  registerDumateRoutes(ctx, { auth, catalog, settings, ledger })
  const call = async (path, method = 'GET', body, url = path) => {
    const req = Object.assign(
      Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]),
      { method, url },
    )
    let status = 0
    let payload = ''
    const res = { writeHead: (code) => { status = code }, end: (chunk) => { payload = chunk ?? '' } }
    await routes.get(path)(req, res)
    return { status, json: payload === '' ? null : JSON.parse(payload) }
  }
  return { call, routes, catalog }
}

let dir

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dumate-test-'))
  process.env.DUMATE_AUTH_FILE = join(dir, 'auth.json')
})

afterEach(() => {
  delete process.env.DUMATE_AUTH_FILE
  rmSync(dir, { recursive: true, force: true })
})

test('注册了全部预期路由', () => {
  const { routes } = harness()
  assert.deepEqual(
    [...routes.keys()].sort(),
    [
      '/api/dumate/check-in',
      '/api/dumate/credential',
      '/api/dumate/extra',
      '/api/dumate/models',
      '/api/dumate/probe',
      '/api/dumate/status',
      '/api/dumate/usage',
    ].sort(),
  )
})

test('status 返回账号、积分、签到与模型清单（id 已打码）', async () => {
  const { call } = harness()
  const { status, json } = await call('/api/dumate/status')
  assert.equal(status, 200)
  assert.equal(json.signedIn, true)
  assert.equal(json.account.name, '测试账号')
  assert.equal(json.account.id, '2f91…3de0')
  assert.equal(json.models.length, 15)
  assert.equal(json.checkIn.claimedToday, true)
  assert.equal(json.subscribed, true)
  // whoami 没给 packs 时，status 里就不该出现这个字段（卡片据此隐藏明细区）
  assert.equal('packs' in json, false)
})

test('status 把积分包明细原样带出来', async () => {
  const { call } = harness({
    whoami: async () => ({
      name: '测试账号', id: '2f91d60ea2ff4f9796a0a0a044f63de0',
      subscribed: true, balance: 24998.17, total: 29100,
      packs: [
        { kind: 'incremental', packageType: 'grant_point', source: 'daily_login_grant', status: 'active', total: 100, used: 0, remain: 100, startAt: 1795363200000, expireAt: 1795449600000, pointsExpireAt: 1795449600000 },
        { kind: 'subscription', packageType: 'plan_pro', source: 'operation_redeem', status: 'active', total: 25000, used: 1.83, remain: 24998.17, startAt: 1794754283000, expireAt: 1797346283000, pointsExpireAt: 1797346283000, autoRenew: 'none' },
      ],
    }),
  })
  const { status, json } = await call('/api/dumate/status')
  assert.equal(status, 200)
  assert.equal(json.packs.length, 2)
  assert.equal(json.packs[0].source, 'daily_login_grant')
  assert.equal(json.packs[1].autoRenew, 'none')
  assert.equal(json.packs[1].remain, 24998.17)
})

test('未登录时 status 仍返回模型清单并带上错误信息', async () => {
  const { call } = harness({
    whoami: async () => { const error = new Error('还没有登录百度搭子'); error.signIn = 'expired'; throw error },
    checkInState: async () => { throw new Error('还没有登录') },
  })
  const { status, json } = await call('/api/dumate/status')
  assert.equal(status, 200)
  assert.equal(json.signedIn, false)
  assert.match(json.error, /登录/)
  assert.equal(json.models.length, 15)
})

test('模型开关写入设置并立刻反应到清单', async () => {
  const { call, catalog } = harness()
  const off = await call('/api/dumate/models', 'POST', { modelId: 'glm-53', disabled: true })
  assert.equal(off.status, 200)
  assert.equal(off.json.enabledCount, 14)
  assert.equal(catalog.current().some((model) => model.id === 'glm-53'), false)

  const on = await call('/api/dumate/models', 'POST', { modelId: 'glm-53', disabled: false })
  assert.equal(on.status, 200)
  assert.equal(catalog.current().length, 15)
})

test('模型开关的参数校验', async () => {
  const { call } = harness()
  assert.equal((await call('/api/dumate/models', 'GET')).status, 405)
  assert.equal((await call('/api/dumate/models', 'POST', {})).status, 400)
  assert.equal((await call('/api/dumate/models', 'POST', { modelId: 'nope' })).status, 404)
})

test('额外模型只能来自参考清单', async () => {
  const { call, catalog } = harness()
  const bad = await call('/api/dumate/extra', 'POST', { modelId: 'no-such-model' })
  assert.equal(bad.status, 404)

  const added = await call('/api/dumate/extra', 'POST', { modelId: 'model-text' })
  assert.equal(added.status, 200)
  assert.deepEqual(added.json.extraIds, ['model-text'])
  assert.equal(catalog.all().length, 16)

  const removed = await call('/api/dumate/extra', 'POST', { modelId: 'model-text', add: false })
  assert.equal(removed.status, 200)
  assert.deepEqual(removed.json.extraIds, [])
  assert.equal(catalog.all().length, 15)
})

test('签到路由把结果原样带出来', async () => {
  const { call } = harness({
    checkIn: async () => ({ claimedToday: true, justClaimed: true, gained: 500, days: 3, points: 1500 }),
  })
  const { status, json } = await call('/api/dumate/check-in', 'POST')
  assert.equal(status, 200)
  assert.equal(json.ok, true)
  assert.equal(json.gained, 500)
  assert.equal(json.days, 3)
})

test('签到路由区分登录失效与普通失败', async () => {
  const expired = new Error('登录态失效')
  expired.signIn = 'expired'
  const { call } = harness({ checkIn: async () => { throw expired } })
  assert.equal((await call('/api/dumate/check-in', 'POST')).status, 401)

  const other = harness({ checkIn: async () => { throw new Error('上游 500') } })
  assert.equal((await other.call('/api/dumate/check-in', 'POST')).status, 502)
})

test('DELETE credential 清掉登录文件', async () => {
  const { call } = harness()
  const { writeFileSync } = await import('node:fs')
  writeFileSync(process.env.DUMATE_AUTH_FILE, JSON.stringify({ version: 1, cookie: 'bce-sessionid=x' }))
  assert.equal(existsSync(process.env.DUMATE_AUTH_FILE), true)

  const { status, json } = await call('/api/dumate/credential', 'DELETE')
  assert.equal(status, 200)
  assert.equal(json.ok, true)
  assert.equal(existsSync(process.env.DUMATE_AUTH_FILE), false)
})

test('probe 路由拒绝非 POST', async () => {
  const { call } = harness()
  assert.equal((await call('/api/dumate/probe', 'GET')).status, 405)
})

test('没有账本时 usage 路由如实说未启用', async () => {
  const { call } = harness()
  const { status, json } = await call('/api/dumate/usage')
  assert.equal(status, 200)
  assert.equal(json.ok, true)
  assert.equal(json.enabled, false)
})

test('usage 路由把账本快照原样带出来，且拒绝非 GET', async () => {
  const snapshot = {
    today: { requests: 2, ok: 2, errors: 0, inputTokens: 100, outputTokens: 40, cacheReadTokens: 300, totalTokens: 440, cacheHitRatio: 0.75, medianTtftMs: 900 },
    days: [{ date: '2026-12-04', requests: 2, ok: 2, errors: 0, inputTokens: 100, outputTokens: 40, cacheReadTokens: 300, totalTokens: 440 }],
    models: [{ id: 'deepseek-v41-flash', requests: 2, ok: 2, errors: 0, inputTokens: 100, outputTokens: 40, totalTokens: 440 }],
    recent: [],
    last: { at: 1796000000000, model: 'deepseek-v41-flash', ok: true, totalMs: 1200, ttftMs: 900 },
    since: 1796000000000,
  }
  const ledger = { snapshot: (options) => ({ ...snapshot, requested: options }) }
  const { call } = harness({ ledger })

  const { status, json } = await call('/api/dumate/usage')
  assert.equal(status, 200)
  assert.equal(json.enabled, true)
  assert.equal(json.today.cacheHitRatio, 0.75)
  assert.equal(json.last.model, 'deepseek-v41-flash')

  // recent 查询参数透传，非法值不传
  const withRecent = await call('/api/dumate/usage', 'GET', undefined, '/api/dumate/usage?recent=5')
  assert.equal(withRecent.json.requested.recent, 5)

  assert.equal((await call('/api/dumate/usage', 'POST')).status, 405)
})
