/**
 * 同源路由：设置卡片与输入框徽标的数据入口。
 *
 * 读：status（账号/积分/签到/模型清单）、usage（本地用量账本）
 * 写：models（启用开关）、credential（换登录态）、check-in（签到）
 *
 * 登录态永不回显：status 只说「登没登、谁、剩多少」，不返回 Cookie 或 token。
 *
 * @module dsh-dumate-connect/web
 */

import { clearStoredAuth, verifyCookie, writeStoredAuth } from './auth.mjs'

const STATUS_PATH = '/api/dumate/status'
const MODELS_PATH = '/api/dumate/models'
const CREDENTIAL_PATH = '/api/dumate/credential'
const CHECK_IN_PATH = '/api/dumate/check-in'
const USAGE_PATH = '/api/dumate/usage'
const REFRESH_MODELS_PATH = '/api/dumate/refresh-models'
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

export function registerDumateRoutes(ctx, { auth, catalog, settings, ledger, discovery }) {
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
        }
        try {
          const who = await auth.whoami({ fresh })
          // 目录发现。
          //
          // `refresh=1`（用户点了刷新）时**等待**结果，这样刚发现的 id 当次就能看到；
          // 平时不等待 —— 目录只是"有没有新模型"的提示，不该拖慢状态页。
          // 两条路径都受 TTL 与在途去重保护，不会每次请求都打上游。
          let discovered
          if (discovery !== undefined) {
            if (fresh) {
              discovered = await auth
                .token()
                .then((token) => discovery.refresh({ token, force: true }))
                .catch(() => undefined)
            } else {
              void auth
                .token()
                .then((token) => discovery.refresh({ token }))
                .catch(() => undefined)
            }
          }
          const cached = discovered ?? discovery?.peek()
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
            // 目录里发现、但我们没登记（也没刻意排除）的 id
            ...(cached === undefined ? {} : { discovered: cached.unknown }),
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

    const disposeCredential = ctx.webServer.register({
      kind: 'exact',
      path: CREDENTIAL_PATH,
      handler: async (req, res) => {
        if (req.method === 'DELETE') {
          clearStoredAuth()
          // 登录态变了：必须让 adapter 重建 profile，否则身份头还带着上一个账号的 id
          catalog.invalidate()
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
          // 同上：换账号后 profile 里的身份头必须跟着换
          catalog.invalidate()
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

    /**
     * 强制重新拉网关模型目录（绕过 TTL）。
     *
     * 卡片上的「刷新模型列表」按钮走这里。`status` 那条路只在 `refresh=1` 时
     * 等待目录，但这个按钮的语义就是"现在就去拿最新的"，所以单独给一条路由，
     * 并把失败原因如实带回来 —— 静默失败会让人以为按钮坏了。
     */
    const disposeRefreshModels = ctx.webServer.register({
      kind: 'exact',
      path: REFRESH_MODELS_PATH,
      handler: async (req, res) => {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'method not allowed' })
          return
        }
        if (typeof settings.refreshModels !== 'function') {
          sendJson(res, 503, { ok: false, error: '模型刷新不可用' })
          return
        }
        try {
          const result = await settings.refreshModels(true)
          if (result === undefined) {
            const state = settings.discoveryState?.() ?? {}
            sendJson(res, 502, { ok: false, error: state.error ?? '拉取模型目录失败' })
            return
          }
          sendJson(res, 200, {
            ok: true,
            total: catalog.all().length,
            enabledCount: catalog.current().length,
            discovered: result.unknown,
            at: result.at,
          })
        } catch (error) {
          sendJson(res, 502, { ok: false, error: error?.message ?? String(error) })
        }
      },
    })

    return () => {
      disposeStatus()
      disposeModels()
      disposeCredential()
      disposeCheckIn()
      disposeUsage()
      disposeRefreshModels()
    }
  }, 'dsh-dumate-connect: web routes')
}

export {
  STATUS_PATH as DUMATE_STATUS_PATH,
  MODELS_PATH as DUMATE_MODELS_PATH,
  CHECK_IN_PATH as DUMATE_CHECK_IN_PATH,
  CREDENTIAL_PATH as DUMATE_CREDENTIAL_PATH,
  USAGE_PATH as DUMATE_USAGE_PATH,
  REFRESH_MODELS_PATH as DUMATE_REFRESH_MODELS_PATH,
}
