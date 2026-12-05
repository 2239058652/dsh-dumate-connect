/**
 * 网关模型目录（运行时发现）。
 *
 * ## 之前为什么是错的
 *
 * 本插件一直写「网关没有 `/models` 端点，所以清单是静态的」——这是错的。
 * `MYCF711/magpie-dumate-plus`（2026-12-04 更新）实测：
 *
 *     GET https://dumate-svc.baidu.com/gateway/apis/v1/models   → 54 个 id
 *
 * 它自己的 UA 是 `DumateApp/<version>`（与聊天 UA 不同栈），说明这个端点是网关层的。
 *
 * ## 为什么不直接拿它替换内置清单
 *
 * 那 54 个 id 里混着内部管线（`model-routing`、`llm-mock`、`qwen3-embedding-4b`、
 * `dumate-image0.1` 等），直接铺进选择器会让人选到不能对话的模型。
 * 参考实现的做法是「按已知聊天集过滤」——过滤依据仍然是那份人工清单。
 *
 * 所以这里的定位是**补充而不是替代**：
 *
 * - 内置 15 个是**验证过的**，永远是主清单；
 * - `/models` 只用来发现「清单里有、但我们不知道的新 id」；
 * - 拿不到就静默退回内置（目录接口不可用不该让插件挂掉）。
 *
 * ## 发现的新 id 不会被自动启用
 *
 * 它们进的是「候选」而不是「目录」：界面上单列出来，用户决定要不要用。
 * 原因是「目录里有」不等于「这个账号有权限」，参考实现也强调了这一点。
 *
 * @module dsh-dumate-connect/discovery
 */

import { EXCLUDED_IDS, GATEWAY_BASE, MODELS } from './models.mjs'

/** 目录端点 UA：参考实现用 `DumateApp/<version>`，与聊天 UA 分栈。 */
const CATALOG_UA = 'DumateApp/1.0.100.585'

/** 请求超时：目录只是锦上添花，不值得等太久。 */
const TIMEOUT_MS = 15_000

/** 缓存 TTL：目录变化很慢，一小时问一次足够。 */
const TTL_MS = 60 * 60_000

/**
 * 内部管线 id 的排除规则。
 *
 * 这些是参考实现点名的内部件（路由助手 / mock / 向量 / 重排 / 文生图 / OCR），
 * 它们出现在目录里但没有对话能力。
 */
const INTERNAL_PATTERNS = [
  /^llm-mock/i,
  /embedding/i,
  /rerank/i,
  /^dumate-image/i,
  /image[-_]?gen/i,
  /^model-routing/i,
  /^ocr/i,
  /^asr/i,
  /^tts/i,
]

/** 内置清单里已有的 id。 */
const KNOWN = new Set(MODELS.map((model) => model.id))

/**
 * 已知但刻意不要的 id（路由档位等）。
 *
 * 必须与 `KNOWN` 一起参与过滤：这 7 个路由档位在网关目录里是存在的，
 * 但人工决定不进选择器 —— 不排除的话，每次拉目录都会报 7 条"发现新模型"，
 * 全是假的。
 */
const EXCLUDED = new Set(EXCLUDED_IDS)

/** 从目录响应里取 id 列表。响应形状未完全确证，三种都试。 */
function idsOf(payload) {
  const list = Array.isArray(payload?.data)
    ? payload.data
    : Array.isArray(payload?.models)
      ? payload.models
      : Array.isArray(payload?.result?.models)
        ? payload.result.models
        : Array.isArray(payload)
          ? payload
          : []
  const ids = []
  for (const entry of list) {
    const id = typeof entry === 'string' ? entry : typeof entry?.id === 'string' ? entry.id : ''
    if (id !== '') ids.push(id.trim())
  }
  return ids
}

/**
 * 运行时模型发现。
 *
 * `peek()` 返回上次结果（同步，不发起请求）；`refresh()` 主动拉一次。
 */
export class DumateDiscovery {
  /**
   * @param {{logger?: {warn?: Function, debug?: Function}, fetcher?: typeof fetch}} [options]
   */
  constructor(options = {}) {
    this.logger = options.logger
    this.fetcher = options.fetcher ?? fetch
    /** @type {{at: number, ids: string[], unknown: string[]} | undefined} */
    this.cache = undefined
    this.pending = undefined
  }

  /** 同步读上次结果；没有就返回 undefined。 */
  peek() {
    return this.cache
  }

  /**
   * 拉一次目录。
   *
   * 失败一律返回 undefined（不抛）：调用方把「拿不到」当成「没有新模型」处理，
   * 而不是让整次操作失败。
   *
   * @param {{token: string, force?: boolean}} options
   * @returns {Promise<{at: number, ids: string[], unknown: string[]} | undefined>}
   */
  async refresh({ token, force = false }) {
    if (!force && this.cache !== undefined && Date.now() - this.cache.at < TTL_MS) return this.cache
    if (this.pending !== undefined) return this.pending

    this.pending = (async () => {
      try {
        const response = await this.fetcher(`${GATEWAY_BASE}/models`, {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json',
            'User-Agent': CATALOG_UA,
          },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
        if (!response.ok) {
          this.logger?.debug?.(`dsh-dumate-connect: 模型目录返回 HTTP ${response.status}`)
          return undefined
        }
        const payload = await response.json()
        const ids = [...new Set(idsOf(payload))]
        if (ids.length === 0) return undefined
        const unknown = ids.filter(
          (id) => !KNOWN.has(id)
            && !EXCLUDED.has(id)
            && !INTERNAL_PATTERNS.some((pattern) => pattern.test(id)),
        )
        this.cache = { at: Date.now(), ids, unknown }
        if (unknown.length > 0) {
          this.logger?.debug?.(`dsh-dumate-connect: 目录里发现 ${unknown.length} 个未登记 id：${unknown.join(', ')}`)
        }
        return this.cache
      } catch (error) {
        this.logger?.debug?.('dsh-dumate-connect: 拉模型目录失败', error?.message ?? error)
        return undefined
      } finally {
        this.pending = undefined
      }
    })()

    return this.pending
  }
}

export { CATALOG_UA }
