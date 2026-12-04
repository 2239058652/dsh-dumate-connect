/**
 * `dumate` pi-ai provider。
 *
 * 结构参照 dsh-lingxi-connect / dsh-codearts-connect 的 loopback adapter，
 * 但这里**不需要本地 shim**：DuMate 网关本身就是原生 OpenAI 协议，
 * 唯一需要动态注入的是每请求的 gateway token，而 `PiAiAdapter` 的
 * `resolveApiKey` 本来就是「每次 stream 调用 await 一次」，正好承接 14 小时的 token 过期。
 *
 * 与 magpie-dumate 的对应关系：那边是 magpie 宿主里的 `loader.fetch` 改 Authorization，
 * 这边是 pi-ai 的 apiKey 解析钩子，作用点等价。
 *
 * @module dsh-dumate-connect/adapter
 */

import { createProvider } from '@earendil-works/pi-ai'
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy'
import { LlmError, resolveImageAttachmentAccess, resolveRetryPolicy } from '@deepseek-ai/dsh-llm'
import { PiAiAdapter } from '@deepseek-ai/dsh-llm-pi-ai'
import { GATEWAY_BASE, PROVIDER_ID, STREAM_IDLE_TIMEOUT_MS } from './models.mjs'
import { SignInExpired } from './auth.mjs'

/** 订阅制按积分计费，没有可读单价，成本记 0。 */
const NO_COST = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }

/**
 * 重试策略。
 *
 * 宿主默认是 `maxRetries: 5` 且 `RATE_LIMIT` 可重试 —— 对按次计费的 API 没问题，
 * 对这台网关是有害的：它按**用户**限流，一次 429 重试 5 次只会把惩罚期拖长，
 * 用户点一次发送就打出 6 个请求。实测同一个 429 会在 1 秒内连打 4 次。
 *
 * 所以 429 直接抛给用户（和 magpie-dumate / titor-jz 的做法一致），
 * 只保留真正的传输层抖动重试，且只重试一次。
 */
const RETRY_POLICY = {
  mode: 'normal',
  maxRetries: 1,
  retryableCodes: ['TRANSPORT', 'TIMEOUT', 'SERVER'],
  backoff: { initialDelayMs: 800, maxDelayMs: 4000, jitterRatio: 0.1 },
}

const INERT_AUTH = {
  credentials: {
    async read() {
      return undefined
    },
    async list() {
      return []
    },
    async modify() {
      throw new Error('dsh-dumate-connect: no pi-ai credential lifecycle')
    },
    async delete() {},
  },
  authContext: {
    async env() {
      return undefined
    },
    async fileExists() {
      return false
    },
  },
}

/**
 * 思考档位映射。
 *
 * 上游只认 `reasoning_effort: none | low | high | max`，`low` 与 `high` 实际是同一强度；
 * 实测 `none` 被接受但仍会产出推理内容（真正关闭思考要靠 `thinking` 开关，pi-ai 没有对应字段）。
 * 所以这里把 DSH 的 7 档收成 4 档，其余置 null（不提供），不假装有更细的预算。
 */
const THINKING_MAP = { off: 'none', minimal: null, low: 'low', medium: null, high: 'high', xhigh: null, max: 'max' }

function toPiModel(model) {
  return {
    id: model.id,
    name: model.name,
    api: 'openai-completions',
    provider: PROVIDER_ID,
    baseUrl: GATEWAY_BASE,
    input: model.vision ? ['text', 'image'] : ['text'],
    ...(model.reasoning ? { reasoning: true, thinkingLevelMap: THINKING_MAP } : { reasoning: false }),
    cost: NO_COST,
    // 百度网关按 OpenAI 老规范走 system，不认新规范的 developer 角色。
    //
    // 思考模型额外声明 `thinkingFormat: 'deepseek'`：pi-ai 会发
    // `thinking: {type:'disabled'}` / `{type:'enabled'}`，这是这台网关真正的思考开关
    // —— 实测只发 `reasoning_effort: "none"` 仍会产出推理内容（93 字符），
    // 加上 thinking 后才为 0。选 off 时 pi-ai 不传 effort，正好落进 disabled 分支。
    compat: model.reasoning
      ? { supportsDeveloperRole: false, thinkingFormat: 'deepseek' }
      : { supportsDeveloperRole: false },
    contextWindow: model.context,
    maxTokens: model.output,
  }
}

/**
 * 会记录用量的 `PiAiAdapter`。
 *
 * 为什么不用包装对象：`LlmAdapter` 的方法都在原型上，`{...adapter}` 只会复制
 * 实例自有字段，`prepareCall` / `stream` 会整个丢掉。继承是最小改法。
 *
 * 记录点选在**返回给宿主的流**上：`usage` 与 `finish` 都是 `StreamChunk`，
 * 只有在这一层才看得到首字时刻和最终 token 数。
 */
class LedgerAdapter extends PiAiAdapter {
  /**
   * @param {object} config `PiAiAdapter` 的配置
   * @param {import('./usage.mjs').DumateUsageLedger | undefined} ledger
   */
  constructor(config, ledger) {
    super(config)
    this.ledger = ledger
  }

  async prepareCall(provider, model, signal) {
    const call = await super.prepareCall(provider, model, signal)
    if (this.ledger === undefined) return call
    return { ...call, stream: (options) => this.measured(model, call.stream(options)) }
  }

  stream(options) {
    if (this.ledger === undefined) return super.stream(options)
    return this.measured(options.model, super.stream(options))
  }

  /**
   * 包一层计时。
   *
   * 首字 = 第一个 `text-delta` / `reasoning-delta` / `tool-call-delta`：
   * 推理模型的第一个 token 通常是思考内容，用户感知的「等多久才动」就是它。
   */
  async *measured(model, inner) {
    const startedAt = Date.now()
    let ttftMs
    let usage
    let failure
    let finished = false
    try {
      for await (const chunk of inner) {
        if (ttftMs === undefined
          && (chunk?.type === 'text-delta' || chunk?.type === 'reasoning-delta' || chunk?.type === 'tool-call-delta')) {
          ttftMs = Date.now() - startedAt
        }
        if (chunk?.type === 'usage') usage = chunk.usage
        if (chunk?.type === 'finish' && (chunk.reason?.kind === 'error' || chunk.reason?.kind === 'aborted')) {
          failure = chunk.reason.failure?.message ?? chunk.reason.kind
        }
        yield chunk
      }
      finished = true
    } catch (error) {
      failure = error?.message ?? String(error)
      throw error
    } finally {
      // 调用方提前 break 或取消时，`for await` 不会跑完 —— 那是一次主动停止，
      // 不是失败。单独标出来，账本里才不会把「点了停止」算成错误率。
      const cancelled = !finished && failure === undefined
      this.ledger.record({
        at: startedAt,
        model,
        ok: failure === undefined && !cancelled,
        totalMs: Date.now() - startedAt,
        ...(cancelled ? { cancelled: true } : {}),
        ...(failure === undefined ? {} : { error: failure }),
        ...(ttftMs === undefined ? {} : { ttftMs }),
        ...(usage?.inputTokens === undefined ? {} : { inputTokens: usage.inputTokens }),
        ...(usage?.outputTokens === undefined ? {} : { outputTokens: usage.outputTokens }),
        ...(usage?.cacheReadTokens === undefined ? {} : { cacheReadTokens: usage.cacheReadTokens }),
        ...(usage?.cacheWriteTokens === undefined ? {} : { cacheWriteTokens: usage.cacheWriteTokens }),
        ...(usage?.totalTokens === undefined ? {} : { totalTokens: usage.totalTokens }),
      })
    }
  }
}

/**
 * @param {object} options
 * @param {import('./auth.mjs').DumateAuth} options.auth
 * @param {import('./catalog.mjs').DumateCatalog} options.catalog
 * @param {() => import('@deepseek-ai/dsh-attachment').AttachmentStore | undefined} [options.resolveAttachments]
 * @param {import('./usage.mjs').DumateUsageLedger} [options.ledger]
 * @returns {{adapter: PiAiAdapter}}
 */
export function createDumateAdapter({ auth, catalog, resolveAttachments, ledger }) {
  const buildModels = () => catalog.current().map(toPiModel)

  const base = createProvider({
    id: PROVIDER_ID,
    name: '百度搭子',
    auth: {
      apiKey: {
        name: 'DuMate gateway token',
        // pi-ai 只有在 provider 声明了 apiKey 方法时才认请求级的 apiKey 覆盖，
        // 并且会拿它当 credential 再调一次 resolve。返回 undefined 会被判成
        // `Provider is not configured`，所以这里必须把 credential 原样交回去。
        async resolve({ credential }) {
          return { auth: credential?.key === undefined ? {} : { apiKey: credential.key }, source: '百度搭子' }
        },
      },
    },
    models: buildModels(),
    api: openAICompletionsApi(),
  })

  const provider = { ...base, getModels: () => buildModels() }

  const buildProfile = () => ({
    provider: PROVIDER_ID,
    displayName: '百度搭子',
    streamIdleTimeoutMs: STREAM_IDLE_TIMEOUT_MS,
    retryPolicy: resolveRetryPolicy(RETRY_POLICY, 'dsh-dumate-connect retryPolicy'),
    configuredMaxTokens: new Map(),
    modelErrors: new Map(),
    // 图片预算：PiAiAdapter 的 imageRequestTarget 要拿这两个值算请求尺寸，
    // 缺了会算出 NaN，attachments 服务校验时抛
    // `Image request width must be a positive integer.`
    // 数值与 dsh-lingxi-connect / dsh-codearts-connect 一致。
    maxRequestImageBytes: 20_971_520,
    requestImagePixelBudget: 4_194_304,
    requestImageMaxBytes: 1_048_576,
    piProvider: { ...provider, models: buildModels() },
  })

  let profiles = new Map([[PROVIDER_ID, buildProfile()]])
  // 禁用开关落盘后目录版本号会变，下一次操作看到的是重建过的 provider 快照。
  //
  // 必须换成**新的 Map 实例**：PiAiAdapter 用 `profiles` 的对象身份判断配置有没有变
  // （`this.snapshot?.profiles === profiles`），原地 `set()` 身份不变，快照不会重建，
  // 开关就不会生效。
  let builtVersion = catalog.version

  const currentProfiles = () => {
    if (builtVersion !== catalog.version) {
      profiles = new Map([[PROVIDER_ID, buildProfile()]])
      builtVersion = catalog.version
    }
    return profiles
  }

  const adapter = new LedgerAdapter({
    profiles: () => currentProfiles(),
    auth: INERT_AUTH,
    resolveApiKey: async () => {
      try {
        return await auth.token()
      } catch (error) {
        if (error instanceof SignInExpired || error?.signIn === 'expired') {
          throw new LlmError(
            `百度搭子登录态失效：在 dsh-dumate-connect 目录运行 node scripts/login.mjs 重新写入 Cookie（${error.message}）`,
            'MISSING_CREDENTIAL',
            { cause: error },
          )
        }
        throw new LlmError(`百度搭子换取 gateway token 失败：${error?.message ?? error}`, 'AUTH', { cause: error })
      }
    },
    ...(resolveAttachments === undefined ? {} : { resolveAttachments }),
    // 第二参数是把宿主绝对路径映射进工具执行世界的函数。我们只内联 base64，恒等映射即可。
    resolveImageAccess: (attachments, ref) => resolveImageAttachmentAccess(attachments, (p) => p, ref),
  }, ledger)

  return { adapter }
}
