/**
 * 同源路由：设置卡片与输入框徽标的数据入口。
 *
 * 读：status（账号/积分/签到/模型清单）、usage（本地用量账本）
 * 写：models（启用开关）、extra（额外模型）、credential（换登录态）、check-in（签到）
 * 探测：probe（网关没有 /models，只能拿极小请求逐个问）
 *
 * 登录态永不回显：status 只说「登没登、谁、剩多少」，不返回 Cookie 或 token。
 *
 * @module dsh-dumate-connect/web
 */

import { clearStoredAuth, verifyCookie, writeStoredAuth } from './auth.mjs'
import { REFERENCE_MODELS, referenceModel } from './reference.mjs'
import { probeModels } from './probe.mjs'

const STATUS_PATH = '/api/dumate/status'
const MODELS_PATH = '/api/dumate/models'
const EXTRA_PATH = '/api/dumate/extra'
const CREDENTIAL_PATH = '/api/dumate/credential'
const CHECK_IN_PATH = '/api/dumate/check-in'
const PROBE_PATH = '/api/dumate/probe'
const USAGE_PATH = '/api/dumate/usage'
const BODY_LIMIT = 256 * 1024

function sendJson(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  })
  res.end(payload)
}

function readJsonBody(req, limit = BODY_LIMIT) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('请求体过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8')
        resolve(raw === '' ? {} : JSON.parse(raw))
      } catch (error) {
        reject(error)
      }
    })
    req.on('error', reject)
  })
}

function maskId(id) {
  const text = String(id ?? '')
  return text.length <= 8 ? text : `${text.slice(0, 4)}…${text.slice(-4)}`
}

function modelView(catalog) {
  return catalog.all().map((model) => ({
    id: model.id,
    name: model.name,
    contextWindow: model.context,
    maxTokens: model.output,
    vision: model.vision,
    reasoning: model.reasoning,
    disabled: catalog.isBlocked(model.id),
    extra: catalog.isExtra(model.id),
  }))
}

const VERDICT_LABEL = {
  ok: '可用',
  'no-access': '无权限',
  'bad-id': 'id 不存在',
  signin: '登录失效',
  error: '失败',
}

export function registerDumateRoutes(ctx, { auth, catalog, settings, ledger }) {
  ctx.effect(() => {
    const disposeStatus = ctx.webServer.register({
      kind: 'exact',
      path: STATUS_PATH,
      handler: async (req, res) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1')
        const fresh = url.searchParams.get('refresh') === '1'
        const body = {
          signedIn: false,
          models: modelView(catalog),
          enabledCount: catalog.current().length,
          totalModelCount: catalog.all().length,
          extraIds: catalog.extraIds(),
        }
        try {
          const who = await auth.whoami({ fresh })
          // 签到状态是只读的额外信息，拿不到不影响卡片其余部分
          const checkIn = await auth.checkInState({ fresh }).catch(() => undefined)
          sendJson(res, 200, {
            ...body,
            signedIn: true,
            account: { name: who.name, id: maskId(who.id) },
            points: { balance: who.balance, total: who.total },
            subscribed: who.subscribed === true,
            // 积分包明细（含各自到期时间）：拿不到就不给这个字段，卡片据此隐藏明细区
            ...(Array.isArray(who.packs) ? { packs: who.packs } : {}),
            ...(checkIn === undefined ? {} : { checkIn }),
          })
        } catch (error) {
          sendJson(res, 200, { ...body, signedIn: false, error: error?.message ?? String(error) })
        }
      },
    })

    const disposeModels = ctx.webServer.register({
      kind: 'exact',
      path: MODELS_PATH,
      handler: async (req, res) => {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'method not allowed' })
          return
        }
        const parsed = await readJsonBody(req).catch(() => undefined)
        if (parsed === undefined || typeof parsed !== 'object' || parsed === null) {
          sendJson(res, 400, { ok: false, error: '请求体不是合法 JSON' })
          return
        }
        const modelId = typeof parsed.modelId === 'string' ? parsed.modelId.trim() : ''
        if (modelId === '') {
          sendJson(res, 400, { ok: false, error: '缺少 modelId' })
          return
        }
        if (catalog.get(modelId) === undefined) {
          sendJson(res, 404, { ok: false, error: `未知模型：${modelId}` })
          return
        }
        const next = new Set(settings.blockedIds())
        if (parsed.disabled === true) next.add(modelId)
        else next.delete(modelId)
        try {
          await settings.setBlocked([...next])
          sendJson(res, 200, { ok: true, blocked: [...next], enabledCount: catalog.current().length })
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) })
        }
      },
    })

    const disposeExtra = ctx.webServer.register({
      kind: 'exact',
      path: EXTRA_PATH,
      handler: async (req, res) => {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'method not allowed' })
          return
        }
        const parsed = await readJsonBody(req).catch(() => undefined)
        const modelId = typeof parsed?.modelId === 'string' ? parsed.modelId.trim() : ''
        if (modelId === '') {
          sendJson(res, 400, { ok: false, error: '缺少 modelId' })
          return
        }
        if (referenceModel(modelId) === undefined) {
          sendJson(res, 404, { ok: false, error: `参考清单里没有这个 id：${modelId}` })
          return
        }
        const add = parsed?.add !== false
        const next = new Set(settings.extraIds())
        if (add) next.add(modelId)
        else next.delete(modelId)
        try {
          await settings.setExtra([...next])
          sendJson(res, 200, { ok: true, extraIds: catalog.extraIds() })
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) })
        }
      },
    })

    const disposeCredential = ctx.webServer.register({
      kind: 'exact',
      path: CREDENTIAL_PATH,
      handler: async (req, res) => {
        if (req.method === 'DELETE') {
          clearStoredAuth()
          sendJson(res, 200, { ok: true })
          return
        }
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'method not allowed' })
          return
        }
        const parsed = await readJsonBody(req).catch(() => undefined)
        const cookie = typeof parsed?.cookie === 'string' ? parsed.cookie.trim() : ''
        if (cookie === '') {
          sendJson(res, 400, { ok: false, error: '缺少 cookie' })
          return
        }
        try {
          // 先验证再落盘：错的 Cookie 写进去只会让下一步的报错更难懂
          const account = await verifyCookie(cookie)
          writeStoredAuth({ cookie, account })
          sendJson(res, 200, { ok: true, account: { name: account.name, id: maskId(account.id) }, ...(account.total === undefined ? {} : { points: { balance: account.balance, total: account.total } }) })
        } catch (error) {
          sendJson(res, 400, { ok: false, error: error?.message ?? String(error) })
        }
      },
    })

    const disposeCheckIn = ctx.webServer.register({
      kind: 'exact',
      path: CHECK_IN_PATH,
      handler: async (req, res) => {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'method not allowed' })
          return
        }
        try {
          const result = await auth.checkIn()
          sendJson(res, 200, { ok: true, ...result })
        } catch (error) {
          const status = error?.signIn === 'expired' ? 401 : 502
          sendJson(res, status, { ok: false, error: error?.message ?? String(error) })
        }
      },
    })

    const disposeProbe = ctx.webServer.register({
      kind: 'exact',
      path: PROBE_PATH,
      handler: async (req, res) => {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'method not allowed' })
          return
        }
        try {
          const token = await auth.token()
          const ids = REFERENCE_MODELS.map((model) => model.id)
          const rows = await probeModels(ids, token)
          sendJson(res, 200, {
            ok: true,
            results: rows.map((row) => ({
              ...row,
              label: VERDICT_LABEL[row.verdict] ?? row.verdict,
              known: catalog.get(row.id) !== undefined,
              extra: catalog.isExtra(row.id),
            })),
          })
        } catch (error) {
          const status = error?.signIn === 'expired' ? 401 : 502
          sendJson(res, status, { ok: false, error: error?.message ?? String(error) })
        }
      },
    })

    // 用量账本：只读，纯本地统计，不联网、不碰凭据。
    const disposeUsage = ctx.webServer.register({
      kind: 'exact',
      path: USAGE_PATH,
      handler: async (req, res) => {
        if (req.method !== 'GET') {
          sendJson(res, 405, { ok: false, error: 'method not allowed' })
          return
        }
        if (ledger === undefined) {
          sendJson(res, 200, { ok: true, enabled: false })
          return
        }
        const url = new URL(req.url ?? '/', 'http://127.0.0.1')
        const recent = Number(url.searchParams.get('recent') ?? '')
        sendJson(res, 200, {
          ok: true,
          enabled: true,
          ...ledger.snapshot(Number.isFinite(recent) && recent > 0 ? { recent } : {}),
        })
      },
    })

    return () => {
      disposeStatus()
      disposeModels()
      disposeExtra()
      disposeCredential()
      disposeCheckIn()
      disposeProbe()
      disposeUsage()
    }
  }, 'dsh-dumate-connect: web routes')
}

export {
  STATUS_PATH as DUMATE_STATUS_PATH,
  MODELS_PATH as DUMATE_MODELS_PATH,
  CHECK_IN_PATH as DUMATE_CHECK_IN_PATH,
  CREDENTIAL_PATH as DUMATE_CREDENTIAL_PATH,
  PROBE_PATH as DUMATE_PROBE_PATH,
  EXTRA_PATH as DUMATE_EXTRA_PATH,
  USAGE_PATH as DUMATE_USAGE_PATH,
}
