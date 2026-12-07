/**
 * 网关模型目录（运行时发现）。
 *
 * ## 端点确实存在
 *
 * 本插件早先写「网关没有 `/models` 端点，所以清单是静态的」——那是错的。
 * `MYCF711/magpie-dumate-plus` 的 `src/models.mjs`（2026-12-04）实测：
 *
 *     GET https://dumate-svc.baidu.com/gateway/apis/v1/models
 *     头：Authorization: Bearer + X-Dumate-Api-Protocol: openai
 *         + X-Dumate-Account-Id + X-Appbuilder-Dumate-Account-Id
 *         + X-Dumate-Device-Id + X-Dumate-Prd-Source + UA:DumateApp/<ver>
 *
 * 响应形状（同一份源码）：
 *
 *     { "data": [ { "id": "…",
 *                   "limit": {"input": 1000000, "output": 384000},
 *                   "modalities": {"input": ["text"], "output": ["text"]},
 *                   "thinking": {"mode": "never"} } ] }
 *
 * 每行带**完整元数据**，不只是 id —— 所以目录可以成为权威来源，
 * 静态清单退化成"兜底 + 人工排除表"。这和 `dsh-codearts-connect` 的做法一致：
 * 那边 `CodeArtsCatalog` 从空目录起步，`FALLBACK_*` 只用来给发现到的模型补参数。
 *
 * ## 仍然过滤
 *
 * 目录有 50+ 条，混着内部管线（`llm-mock` / `embedding` / `rerank` /
 * `dumate-image*` / `model-routing` / `ocr` / `asr` / `tts`）。这些不是对话模型，
 * 铺进选择器只会让人选到跑不通的东西。
 *
 * 另外排除 `EXCLUDED_IDS`（`dm-auto-model/*`）：它们是服务端二次路由的档位，
 * 不是具体模型；其中 `text.L1/L2` 经公开网关稳定 400，`text.L0` 与 `model-text`
 * 规格相同、属冗余，`mm.*` 未接入。
 *
 * ## 失败降级
 *
 * 拉不到 → 保持现有目录（冷启动时是内置清单，现在只有 `model-text` 一项）。
 * 绝不因为一次网络失败就把模型清空 —— 那会让选择器瞬间变空，比"目录里有个
 * 已下线的模型"糟得多。
 *
 * ## 当前状态：生产路径不再使用
 *
 * 网关目录里的具体模型 id 会命中用户级限流（见 `lib/models.mjs` 文件头），
 * 所以插件只暴露固定的 `model-text`。`index.mjs` 不再实例化本模块，这里仅保留
 * 给 `test/discovery.test.mjs` 覆盖过滤/解析逻辑。`catalog.setDiscovered()` 也
 * 对应地不再影响选择器内容。
 *
 * @module dsh-dumate-connect/discovery
 */

import { EXCLUDED_IDS, GATEWAY_BASE, MODELS } from './models.mjs'
import { resolveDeviceId } from './device.mjs'

/** 目录端点 UA：与聊天 UA 分栈（参考实现原值）。 */
const CATALOG_UA = 'DumateApp/1.0.100.585'

/** 请求超时：目录不该拖住启动。 */
const TIMEOUT_MS = 15_000

/**
 * 缓存 TTL：只在**非 force** 调用时生效。
 *
 * 现在只有两个触发点 —— 启动一次（非 force）、卡片上的刷新按钮（force）。
 * TTL 的作用因此只剩一个：防止瞬时多次刷新（连点按钮、或状态页并发的
 * 非强制请求）把同一个目录重复拉几遍。
 */
const TTL_MS = 60_000

/**
 * 内部管线 id 的排除规则。
 *
 * 这些是参考实现点名的内部件（路由助手 / mock / 向量 / 重排 / 文生图 / OCR），
 * 出现在目录里但没有对话能力。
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

/** 已知但刻意不进选择器的 id（路由档位）。 */
const EXCLUDED = new Set(EXCLUDED_IDS)

/** 目录里混着的内部件：id 命中就算。 */
function isInternal(id) {
  return INTERNAL_PATTERNS.some((pattern) => pattern.test(id))
}

/** 正整数才认，`0` / `undefined` / 字符串都算没有。 */
function positive(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

/** 模态列表归一到字符串数组。 */
function modalityList(value) {
  if (!Array.isArray(value)) return []
  return value.filter((item) => typeof item === 'string')
}

/**
 * 从目录响应里取模型行。
 *
 * 主形状是 `{data: [...]}`；另外三种是防御（参考实现只认 `data`，
 * 但上游改壳不该让整个发现功能静默失效）。
 */
function rowsOf(payload) {
  if (Array.isArray(payload?.data)) return payload.data
  if (Array.isArray(payload?.models)) return payload.models
  if (Array.isArray(payload?.result?.models)) return payload.result.models
  if (Array.isArray(payload)) return payload
  return []
}

/**
 * 把一行目录数据变成目录条目；不合格返回 undefined。
 *
 * 判据：有 id、不是内部件、不是排除项、有 context 与 output、输入模态含 text。
 * 少了元数据就不收 —— 没有上下文的模型在 DSH 里无法正确做压缩判断。
 */
function entryOf(row, fallbackById) {
  if (row === null || typeof row !== 'object') return undefined
  const id = typeof row.id === 'string' ? row.id.trim() : ''
  if (id === '' || EXCLUDED.has(id) || isInternal(id)) return undefined

  const context = row?.limit?.input
  const output = row?.limit?.output
  const input = modalityList(row?.modalities?.input)
  // 目录有时不给模态；此时不因为"没声明 text"就丢掉（宁可收下，也不让目录变空）
  if (input.length > 0 && !input.includes('text')) return undefined

  const fallback = fallbackById.get(id)
  // 元数据取目录优先、内置表兜底
  const contextWindow = positive(context) ? context : fallback?.context
  const maxOutput = positive(output) ? output : fallback?.output
  // 上限都没有就不收：DSH 要靠它算压缩预算
  if (!positive(contextWindow) || !positive(maxOutput)) return undefined

  const hasImage = input.includes('image')
  const thinkingMode = row?.thinking?.mode
  // 思考开关的判据：内置表标了、或目录明确说不是 never。
  // —— 目录给全部 44 条都下发 `thinking:{mode:"never"}`（参考实现实测），
  // 所以 `never` 不作为"有思考能力"的证据，只作为"没有"的默认。
  const reasoningFromCatalog = typeof thinkingMode === 'string' && thinkingMode !== '' && thinkingMode !== 'never'

  return {
    id,
    name: typeof row.name === 'string' && row.name !== '' ? row.name : (fallback?.name ?? id),
    context: contextWindow,
    output: maxOutput,
    vision: hasImage || fallback?.vision === true,
    reasoning: fallback?.reasoning === true || reasoningFromCatalog,
    /** 是否来自运行时目录（界面可以据此提示"这是新发现的"）。 */
    discovered: fallback === undefined,
  }
}

/**
 * 运行时模型目录。
 *
 * `catalog` 是 `lib/catalog.mjs` 的实例：发现成功后把结果提交给它，
 * 失败就什么都不做（保持现有目录）。
 */
export class DumateDiscovery {
  /**
   * @param {{catalog?: import('./catalog.mjs').DumateCatalog,
   *          logger?: {warn?: Function, debug?: Function, info?: Function},
   *          fetcher?: typeof fetch}} [options]
   */
  constructor(options = {}) {
    this.catalog = options.catalog
    this.logger = options.logger
    this.fetcher = options.fetcher ?? fetch
    /** @type {{at: number, ids: string[], unknown: string[]} | undefined} */
    this.cache = undefined
    this.pending = undefined
    /** 最近一次失败原因，给状态页显示。 */
    this.lastError = undefined
  }

  /** 同步读上次结果；没有就返回 undefined。 */
  peek() {
    return this.cache
  }

  /**
   * 拉一次目录并提交给 catalog。
   *
   * 失败一律返回 undefined（不抛）：调用方把「拿不到」当成「沿用现有目录」。
   *
   * @param {{token: string, accountId?: string, force?: boolean}} options
   * @returns {Promise<{at: number, ids: string[], unknown: string[]} | undefined>}
   */
  async refresh({ token, accountId, force = false }) {
    if (!force && this.cache !== undefined && Date.now() - this.cache.at < TTL_MS) return this.cache
    if (this.pending !== undefined) return this.pending

    this.pending = (async () => {
      try {
        const account = typeof accountId === 'string' ? accountId.trim() : ''
        const device = resolveDeviceId()
        const headers = {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          'User-Agent': CATALOG_UA,
          // 这一项之前漏了：参考实现带了它，缺了很可能拿到 400 或另一种壳
          'X-Dumate-Api-Protocol': 'openai',
          'X-Dumate-Prd-Source': 'personal',
          ...(account === '' ? {} : {
            'X-Dumate-Account-Id': account,
            'X-Appbuilder-Dumate-Account-Id': account,
          }),
          ...(device === '' ? {} : { 'X-Dumate-Device-Id': device }),
        }
        const response = await this.fetcher(`${GATEWAY_BASE}/models`, {
          method: 'GET',
          headers,
          redirect: 'manual',
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
        // 3xx 是「会话失效跳登录页」：不当成目录失败，而是明确报出来
        if (response.status >= 300 && response.status < 400) {
          this.lastError = `模型目录返回 ${response.status} 跳转，登录态可能已失效`
          this.logger?.debug?.(`dsh-dumate-connect: ${this.lastError}`)
          return undefined
        }
        if (!response.ok) {
          this.lastError = `模型目录 HTTP ${response.status}`
          this.logger?.debug?.(`dsh-dumate-connect: ${this.lastError}`)
          return undefined
        }
        const payload = await response.json()
        const rows = rowsOf(payload)
        if (rows.length === 0) {
          this.lastError = '模型目录返回空列表'
          return undefined
        }

        const fallbackById = new Map(MODELS.map((model) => [model.id, model]))
        const entries = []
        const seen = new Set()
        for (const row of rows) {
          const entry = entryOf(row, fallbackById)
          if (entry === undefined || seen.has(entry.id)) continue
          seen.add(entry.id)
          entries.push(entry)
        }
        if (entries.length === 0) {
          this.lastError = `模型目录 ${rows.length} 行里没有可用的对话模型`
          this.logger?.debug?.(`dsh-dumate-connect: ${this.lastError}`)
          return undefined
        }

        const known = new Set(MODELS.map((model) => model.id))
        const unknown = entries.filter((entry) => entry.discovered).map((entry) => entry.id)
        this.cache = { at: Date.now(), ids: entries.map((entry) => entry.id), unknown }
        this.lastError = undefined
        // 提交给目录：从此选择器里就是网关当前给的东西
        this.catalog?.setDiscovered(entries.map(({ discovered: _ignored, ...rest }) => rest))
        this.logger?.info?.(
          `dsh-dumate-connect: 模型目录已更新，${entries.length} 个对话模型`
            + (unknown.length === 0 ? '' : `（其中 ${unknown.length} 个是新发现的：${unknown.join(', ')}）`),
        )
        return this.cache
      } catch (error) {
        this.lastError = error?.message ?? String(error)
        this.logger?.debug?.('dsh-dumate-connect: 拉模型目录失败', this.lastError)
        return undefined
      } finally {
        this.pending = undefined
      }
    })()

    return this.pending
  }
}

export { CATALOG_UA, entryOf, rowsOf }
