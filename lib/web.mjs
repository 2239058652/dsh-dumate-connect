/**
 * 同源路由：设置卡片与输入框徽标的数据入口。
 *
 * 读：status（账号/积分/签到/模型清单）、usage（本地用量账本）、points（积分消耗推算）
 * 写：models（启用开关）、credential（换登录态）、check-in（签到）、points（立即采样）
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
const POINTS_PATH = '/api/dumate/points'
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
  }))
}

export function registerDumateRoutes(ctx, {
  auth, catalog, settings, ledger, realModel, points,
  verifyCredential = verifyCookie,
  saveCredential = writeStoredAuth,
  deleteCredential = clearStoredAuth,
}) {
  const invalidateCredentialState = () => {
    auth.invalidate?.()
    catalog.invalidate()
  }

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
          // 签到状态是只读的额外信息，拿不到不影响卡片其余部分
          const checkIn = await auth.checkInState({ fresh }).catch(() => undefined)
          // 上游真实模型（响应头）—— 智能路由的入口名不等于实际模型，这里给出最近一次。
          const real = realModel?.snapshot?.()
          sendJson(res, 200, {
            ...body,
            signedIn: true,
            account: { name: who.name, id: maskId(who.id) },
            points: { balance: who.balance, total: who.total },
            subscribed: who.subscribed === true,
            // 积分包明细（含各自到期时间）：拿不到就不给这个字段，卡片据此隐藏明细区
            ...(Array.isArray(who.packs) ? { packs: who.packs } : {}),
            ...(checkIn === undefined ? {} : { checkIn }),
            ...(real === undefined ? {} : { realModel: real }),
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
          try {
            deleteCredential()
            invalidateCredentialState()
            sendJson(res, 200, { ok: true })
          } catch (error) {
            sendJson(res, 500, { ok: false, error: error?.message ?? String(error) })
          }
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
          // 验证期间若凭据状态变化，不允许迟到的验证结果覆盖新账号。
          const revision = auth.revision
          const account = await verifyCredential(cookie)
          if (revision !== auth.revision) throw new Error('登录状态已变化，已取消此次 Cookie 保存，请重试')
          // 先验证再落盘：错的 Cookie 写进去只会让下一步的报错更难懂
          saveCredential({ cookie, account })
          // 换号后统一使 token、账号缓存、adapter 和目录失效，并让前端重读模型清单。
          invalidateCredentialState()
          if (typeof settings.refreshModels === 'function') void settings.refreshModels()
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
     * 重新广播模型清单，让宿主模型选择器重读一次。
     *
     * 卡片上的「刷新模型列表」按钮走这里。清单是固定的（三个路由入口），
     * 所以这里**不访问上游**：它只让前端重读，不产生任何网络请求。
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
          sendJson(res, 503, { ok: false, error: '刷新不可用' })
          return
        }
        try {
          await settings.refreshModels()
          sendJson(res, 200, { ok: true, total: catalog.all().length, enabledCount: catalog.current().length })
        } catch (error) {
          sendJson(res, 502, { ok: false, error: error?.message ?? String(error) })
        }
      },
    })

    /**
     * 积分消耗推算：每日差额、采样一次、以及「怎么算的」说明。
     *
     * 上游没有按次积分账目（见 lib/points.mjs），这里的数字是**推算**。
     * `POST` 触发一次立即采样（卡片上的「立即采样」按钮）；手动采样不节流。
     */
    const disposePoints = ctx.webServer.register({
      kind: 'exact',
      path: POINTS_PATH,
      handler: async (req, res) => {
        if (points === undefined) {
          sendJson(res, 200, { ok: true, enabled: false })
          return
        }
        if (req.method === 'POST') {
          if (typeof settings.samplePoints !== 'function') {
            sendJson(res, 503, { ok: false, error: '采样不可用' })
            return
          }
          try {
            await settings.samplePoints()
          } catch (error) {
            sendJson(res, 502, { ok: false, error: error?.message ?? String(error) })
            return
          }
        } else if (req.method !== 'GET') {
          sendJson(res, 405, { ok: false, error: 'method not allowed' })
          return
        }
        sendJson(res, 200, { ok: true, ...points.snapshot() })
      },
    })

    return () => {
      disposeStatus()
      disposeModels()
      disposeCredential()
      disposeCheckIn()
      disposeUsage()
      disposePoints()
      disposeRefreshModels()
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
  POINTS_PATH as DUMATE_POINTS_PATH,
  REFRESH_MODELS_PATH as DUMATE_REFRESH_MODELS_PATH,
}
