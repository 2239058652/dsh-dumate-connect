import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Readable } from 'node:stream'
import { DumateCatalog } from '../lib/catalog.mjs'
import { registerDumateRoutes } from '../lib/web.mjs'

import { AuthChanged, DumateAuth, SignInExpired, authFilePath, clearStoredAuth, writeStoredAuth } from '../lib/auth.mjs'

let dir
let previousHome
let previousAuthFile
let previousCookie

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dumate-auth-'))
  previousHome = process.env.DSH_HOME
  previousAuthFile = process.env.DUMATE_AUTH_FILE
  previousCookie = process.env.DUMATE_COOKIE
  process.env.DSH_HOME = dir
  delete process.env.DUMATE_AUTH_FILE
  delete process.env.DUMATE_COOKIE
})

afterEach(() => {
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  if (previousAuthFile === undefined) delete process.env.DUMATE_AUTH_FILE
  else process.env.DUMATE_AUTH_FILE = previousAuthFile
  if (previousCookie === undefined) delete process.env.DUMATE_COOKIE
  else process.env.DUMATE_COOKIE = previousCookie
  rmSync(dir, { recursive: true, force: true })
})

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } })
}

test('auth path follows DSH_HOME unless explicitly overridden', () => {
  assert.equal(authFilePath(), join(dir, '.dumate-auth.json'))
  process.env.DUMATE_AUTH_FILE = join(dir, 'override.json')
  assert.equal(authFilePath(), join(dir, 'override.json'))
})

test('credential invalidation clears token and identity caches before next lookup', async () => {
  const calls = []
  const fetcher = async (url, options) => {
    const cookie = options.headers.Cookie
    calls.push({ url: String(url), cookie })
    if (String(url).includes('/token/get')) return jsonResponse({ token: `token-${cookie}`, expired_at: new Date(Date.now() + 3_600_000).toISOString() })
    if (String(url).includes('/user/info')) return jsonResponse({ displayName: `name-${cookie}`, bceAccountId: `id-${cookie}` })
    if (String(url).includes('/quota_overview')) return jsonResponse({ totalPoints: 20, usedPoints: 1, isSubscribed: true })
    if (String(url).includes('/loginBonusInfo')) return jsonResponse({ hasIssued: false, totalTimes: 2, totalPoints: 3 })
    throw new Error(`unexpected mock request: ${url}`)
  }
  writeStoredAuth({ cookie: 'bce-sessionid=A' })
  const auth = new DumateAuth({ fetcher })

  assert.equal(await auth.token(), 'token-bce-sessionid=A')
  assert.equal((await auth.whoami()).id, 'id-bce-sessionid=A')
  assert.deepEqual(await auth.checkInState(), { claimedToday: false, days: 2, points: 3 })
  const callsBeforeSwitch = calls.length

  writeStoredAuth({ cookie: 'bce-sessionid=B' })
  auth.invalidate()
  assert.equal(await auth.token(), 'token-bce-sessionid=B')
  assert.equal((await auth.whoami()).id, 'id-bce-sessionid=B')
  assert.deepEqual(await auth.checkInState(), { claimedToday: false, days: 2, points: 3 })
  assert.ok(calls.length > callsBeforeSwitch, 'new credential should trigger fresh mock requests')
  assert.ok(calls.slice(callsBeforeSwitch).every((call) => call.cookie === 'bce-sessionid=B'))

  clearStoredAuth()
  auth.invalidate()
  await assert.rejects(auth.token(), SignInExpired)
  await assert.rejects(auth.whoami(), SignInExpired)
  await assert.rejects(auth.checkInState(), SignInExpired)
})

test('late token response from old revision cannot repopulate cache', async () => {
  let releaseOld
  const oldResponse = new Promise((resolve) => { releaseOld = resolve })
  let callCount = 0
  const fetcher = async (_url, options) => {
    callCount += 1
    const cookie = options.headers.Cookie
    if (cookie === 'bce-sessionid=A') return oldResponse
    return jsonResponse({ token: 'token-B', expired_at: new Date(Date.now() + 3_600_000).toISOString() })
  }
  writeStoredAuth({ cookie: 'bce-sessionid=A' })
  const auth = new DumateAuth({ fetcher })
  const oldPending = auth.token()

  writeStoredAuth({ cookie: 'bce-sessionid=B' })
  auth.invalidate()
  assert.equal(await auth.token(), 'token-B')
  releaseOld(jsonResponse({ token: 'token-A', expired_at: new Date(Date.now() + 3_600_000).toISOString() }))
  await assert.rejects(oldPending, AuthChanged)
  assert.equal(await auth.token(), 'token-B')
  assert.equal(callCount, 2, 'the old completion must not force another token fetch')
})

test('clearStoredAuth reports non-ENOENT failures and environment credential source', () => {
  process.env.DUMATE_AUTH_FILE = join(dir, 'missing-parent', 'auth.json')
  // A missing file is idempotent success.
  assert.equal(clearStoredAuth(), true)
  process.env.DUMATE_COOKIE = 'bce-sessionid=environment'
  assert.throws(() => clearStoredAuth(), /DUMATE_COOKIE/)
})

function routeHarness(auth, options = {}) {
  const routes = new Map()
  const ctx = {
    webServer: { register: (definition) => { routes.set(definition.path, definition.handler); return () => {} } },
    effect: (fn) => fn(),
  }
  const catalog = new DumateCatalog()
  const settings = { blockedIds: () => [], setBlocked: async () => {}, refreshModels: async () => ({ unknown: [], at: Date.now() }) }
  registerDumateRoutes(ctx, { auth, catalog, settings, ...options })
  const call = async (path, method, body) => {
    const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), {
      method, url: path,
    })
    let status
    let payload
    const res = { writeHead: (code) => { status = code }, end: (value) => { payload = value } }
    await routes.get(path)(req, res)
    return { status, json: payload ? JSON.parse(payload) : undefined }
  }
  return { call, catalog }
}

test('credential routes invalidate auth only after successful change', async () => {
  const auth = { invalidations: 0, invalidate() { this.invalidations++ }, whoami: async () => ({}), checkInState: async () => ({}) }
  const saved = []
  const harness = routeHarness(auth, {
    verifyCredential: async (cookie) => ({ name: 'name', id: cookie.endsWith('B') ? 'B' : 'A' }),
    saveCredential: (record) => saved.push(record),
    deleteCredential: () => {},
  })
  assert.equal((await harness.call('/api/dumate/credential', 'POST', { cookie: 'bce-sessionid=B' })).status, 200)
  assert.equal(auth.invalidations, 1)
  assert.equal(saved[0].cookie, 'bce-sessionid=B')
  assert.equal((await harness.call('/api/dumate/credential', 'DELETE')).status, 200)
  assert.equal(auth.invalidations, 2)
})

test('late cookie verification cannot overwrite a newer credential revision', async () => {
  let finishVerification
  const verification = new Promise((resolve) => { finishVerification = resolve })
  const auth = { revision: 0, invalidations: 0, invalidate() { this.revision++; this.invalidations++ } }
  const saved = []
  const harness = routeHarness(auth, {
    verifyCredential: () => verification,
    saveCredential: (record) => saved.push(record),
  })
  const pendingSave = harness.call('/api/dumate/credential', 'POST', { cookie: 'bce-sessionid=A' })
  await new Promise((resolve) => setImmediate(resolve))
  auth.invalidate()
  finishVerification({ name: 'A', id: 'A' })
  const result = await pendingSave
  assert.equal(result.status, 400)
  assert.match(result.json.error, /登录状态已变化/)
  assert.deepEqual(saved, [])
})

test('DELETE credential reports storage failure instead of false success', async () => {
  const auth = { invalidations: 0, invalidate() { this.invalidations++ } }
  const harness = routeHarness(auth, { deleteCredential: () => { throw new Error('permission denied') } })
  const result = await harness.call('/api/dumate/credential', 'DELETE')
  assert.equal(result.status, 500)
  assert.equal(result.json.ok, false)
  assert.match(result.json.error, /permission denied/)
  assert.equal(auth.invalidations, 0)
})
