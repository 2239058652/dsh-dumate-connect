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
import { SignInExpired, readStoredAuth } from './auth.mjs'
import { resolveDeviceId } from './device.mjs'
import { withInlinedToolSchemas } from './schema.mjs'

/** 订阅制按积分计费，没有可读单价，成本记 0。 */
const NO_COST = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }

/**
 * 默认输出预算。
 *
 * 来源：`MYCF711/magpie-dumate-plus` 的 `src/chat.mjs` —— 「聊天体默认 max_tokens
 * 钳 32768（调用方更小值保留；不超过模型 output 上限）」。同一份实现还实测了
 * 「推理模型的 max_tokens 给小了会得到空正文」（推理 token 计入这个预算），
 * 所以这个值也是下限意义上的合理值，不能比它更小。
 *
 * 模型的 `output` 是**上限**，不是应该默认要的值。
 */
const DEFAULT_MAX_TOKENS = 32_768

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

/** 当前账号 id（没有就空串）。身份头和 extra_parameters 都要用。 */
function storedAccountId() {
  const account = readStoredAuth()?.account
  return typeof account?.id === 'string' ? account.id.trim() : ''
}

/**
 * 给 OpenAI 兼容请求补上客户端同款路由元数据。
 *
 * 2026-12-07 从客户端 `Gateway.log` 抓到的真实请求体里有：
 *
 *     "extra_parameters": {"request_source":"qianfan-desk","user_domain_id":"<account>"}
 *
 * 这是网关做路由/计费归因用的字段。插件此前没发，`dm-auto-model/text.L1` / `L2`
 * 会被 400（`malformed_json` / `invalid_parameter_error`）；补上后是否修好由实测决定
 * （见 README 的 L1/L2 记录）。`request_source` 用 `qianfan-desk` 与客户端一致。
 */
function requestExtras() {
  const accountId = storedAccountId()
  return {
    extra_parameters: {
      request_source: 'qianfan-desk',
      ...(accountId === '' ? {} : { user_domain_id: accountId }),
    },
  }
}

/**
 * 包一层 API 实现，做两件 pi-ai 配置做不到的事：
 *
 * 1. 在 `onResponse` 里读上游响应头（真实模型、剩余额度）；
 * 2. 往请求体塞 `samplingParams`（pi-ai 会原样合并进 body）。
 *
 * 为什么包 API 而不是 profile：`onResponse` 是**每次调用**的选项，profile 是静态快照；
 * 而 `samplingParams` 也只有调用级选项才合并进 body。
 */
function wrapApi(api, realModel) {
  const withExtras = (options) => {
    const merged = { ...(options ?? {}) }
    merged.samplingParams = { ...(merged.samplingParams ?? {}), ...requestExtras() }
    merged.onResponse = (response, model) => {
      try {
        realModel?.observe(response?.headers, model?.id)
      } catch {
        // 观测失败绝不影响请求本身
      }
      return options?.onResponse?.(response, model)
    }
    return merged
  }

  const wrapped = { ...api }
  for (const key of ['stream', 'streamSimple', 'fetchDeferred', 'cancelDeferred']) {
    if (typeof api[key] !== 'function') continue
    wrapped[key] = (model, context, options) => api[key](model, context, withExtras(options))
  }
  return wrapped
}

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
    // `model.output` 是模型的**上限**，不是应该默认要的值。
    //
    // 参考实现（`MYCF711/magpie-dumate-plus` 的 src/chat.mjs）把默认 max_tokens 钳到
    // 32768：「调用方更小值保留；不超过模型 output 上限」。直接拿上限当默认，
    // 会让每个请求都要求上百万个输出 token —— 上游可能直接判非法。
    //
    // 这里用 `Math.min`：声明上限更小的模型仍按它自己的上限走。
    maxTokens: Math.min(model.output, DEFAULT_MAX_TOKENS),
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
   * @param {import('./real-model.mjs').RealModelTracker | undefined} realModel
   */
  constructor(config, ledger, realModel) {
    super(config)
    this.ledger = ledger
    this.realModel = realModel
  }

  /**
   * 给 `imageRequestTarget` 补齐 0.3.0 新增的两个键。
   *
   * DSH 0.3.0 改了「请求图片目标」的契约：
   *
   *     0.2.x  {width, height, maxBytes}
   *     0.3.0  {width, height, maxImageBytes, imageTargetBytes}
   *
   * 而宿主的 `dsh-attachment-local` 会逐个校验这四个字段，缺一个就抛
   * `Image request maxImageBytes must be a positive integer.`
   * （错误码 `INVALID_ATTACHMENT_REF`，表现为整轮请求失败、图片发不出去）。
   *
   * 插件自带的 pi-ai 版本决定了 `super` 返回哪一套键，所以这里按「有则用、
   * 没有就从另一套换算」处理，两边都能跑：
   *
   * - 0.3.0 的 maxImageBytes 是「每张图编码后的字节上限」，与 0.2.x 的 maxBytes 同义；
   * - imageTargetBytes 是新字段，0.3.0 内部就把它设为等于 maxImageBytes
   *   （`requestImageTarget()` 里 `imageTargetBytes: budget.maxImageBytes`），
   *   所以这里同样取 maxImageBytes。
   *
   * 注意不能直接在 profile 里写 `maxImageBytes`：0.3.0 明确禁止配置这个字段
   * （`must use requestImageMaxBytes to set the per-image cap; maxImageBytes is internal`）。
   */
  imageRequestTarget(provider, model, image) {
    const target = super.imageRequestTarget(provider, model, image)
    const bytes = target.maxImageBytes ?? target.maxBytes
    if (bytes === undefined) return target
    return { ...target, maxImageBytes: bytes, imageTargetBytes: bytes }
  }

  /**
   * 两条入口都必须先内联 tools 的 `$ref`，再决定要不要包计时。
   *
   * 早期写法把内联放在了 `if (this.ledger === undefined) return call` 之后 ——
   * 没有账本时 `prepareCall` 直接返回原流，`$ref` 就原样发出去了（`stream()`
   * 那条路是对的）。实测过：`ledger=无 / prepareCall` 的 body 里仍带 `$ref`。
   * 账本缺失只是"不记用量"，不该改变发出去的请求。
   */
  async prepareCall(provider, model, signal) {
    const call = await super.prepareCall(provider, model, signal)
    const withSchemas = (options) => call.stream(withInlinedToolSchemas(options))
    if (this.ledger === undefined) return { ...call, stream: withSchemas }
    return { ...call, stream: (options) => this.measured(model, withSchemas(options)) }
  }

  stream(options) {
    // 上游不认 tools 里的 $ref，发出去之前先内联（见 lib/schema.mjs）。
    const inlined = withInlinedToolSchemas(options)
    if (this.ledger === undefined) return super.stream(inlined)
    return this.measured(options.model, super.stream(inlined))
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
      // 上游真实模型在响应头里（见 lib/real-model.mjs）。认领不到就整个省掉。
      const real = this.realModel?.claimSince(startedAt)
      this.ledger.record({
        at: startedAt,
        model,
        ok: failure === undefined && !cancelled,
        totalMs: Date.now() - startedAt,
        ...(real === undefined ? {} : { realModel: real.id }),
        ...(real === undefined || real.name === '' ? {} : { realModelName: real.name }),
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
 * 云端网关的身份头。
 *
 * 来源：`MYCF711/magpie-dumate-plus`（2026-12-04）的 `src/chat.mjs`，逐行对照过实现。
 * 它每次请求设这些头：
 *
 *     X-Dumate-Account-Id            = bceAccountId
 *     X-Appbuilder-Dumate-Account-Id = bceAccountId（同值，两处都要）
 *     X-Dumate-Device-Id             = 设备指纹（lib/device.mjs）
 *     X-Dumate-Prd-Source            = "personal"
 *     X-Dumate-Client-Type           = "web"（此项来自 dumate2api 的 dumate-web.js）
 *
 * 它另外还发 `X-Dumate-Request-Id` / `Baggage` / `Traceparent`，**这里不发**：
 *
 * - 那三个是按请求生成的追踪字段（参考实现每请求新 UUID）；
 * - pi-ai 的 profile 头是静态字典，只在目录版本变化时重建，做不到逐请求生成；
 * - 而 `wearetheone777/dumate2api` 的实测代码只发 Authorization + Client-Type +
 *   Account-Id 就能正常聊天，说明这三个不是必需的。
 *
 * 与其每个请求重复同一个"请求 id"（语义错误、也骗不过按 id 去重的逻辑），
 * 不如不发。
 *
 * 这些头能否改善限流：**未验证**。`magpie-dumate-plus` 自己也写「不保证绕过任何风控」。
 * 加它们的理由是与官方抓包一致，不是"能解 429"。
 *
 * ## 关于 User-Agent
 *
 * 参考实现的聊天 UA 是 `Go-http-client/1.1 ... DumateApp/...`（官方走 Go 后端，
 * 不是 Electron 渲染进程），与我们的 `CLIENT_UA` 不同。
 *
 * **这里改不了**：`dsh-llm-pi-ai` 的 `requestHeaders()` 把 `user-agent` 列为保留头，
 * 先过滤掉 profile 里的同名值、再填入宿主自己的 `deepseek-harness/<ver> (+url)`。
 * 也就是说任何适配器都无法自定义 UA。这是宿主的归属策略，不是我们的选择。
 */
function identityHeaders() {
  const account = readStoredAuth()?.account
  const id = typeof account?.id === 'string' ? account.id.trim() : ''
  const device = resolveDeviceId()
  return {
    'X-Dumate-Client-Type': 'web',
    'X-Dumate-Prd-Source': 'personal',
    'X-Dumate-Api-Protocol': 'openai',
    // 拿不到账号 id / 设备 id 就整个不发对应的头 —— 发空值比不发更糟。
    ...(id === '' ? {} : { 'X-Dumate-Account-Id': id, 'X-Appbuilder-Dumate-Account-Id': id }),
    ...(device === '' ? {} : { 'X-Dumate-Device-Id': device }),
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
export function createDumateAdapter({ auth, catalog, resolveAttachments, ledger, realModel }) {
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
    api: wrapApi(openAICompletionsApi(), realModel),
  })

  const provider = { ...base, getModels: () => buildModels() }

  const buildProfile = () => ({
    // 不要写 `provider`：0.3.0 起 profile 顶层的 provider 已经移到 providers
    // 字典的键上（`rejectRemovedFields` 会直接抛错），路由身份由
    // `config.profiles()` 返回的 Map 键表达。
    displayName: '百度搭子',
    streamIdleTimeoutMs: STREAM_IDLE_TIMEOUT_MS,
    retryPolicy: resolveRetryPolicy(RETRY_POLICY, 'dsh-dumate-connect retryPolicy'),
    configuredMaxTokens: new Map(),
    modelErrors: new Map(),
    // 图片预算（四个字段互相咬合，少一个就出 NaN 或 0，见下）：
    //
    // 0.3.0 的 `resolveImageRequestBudget()` 这样算：
    //
    //     allocatedBytes = floor(maxRequestImageBytes / requestImageBudgetCount / 4) * 3
    //     maxImageBytes  = min(allocatedBytes, requestImageMaxBytes ?? 1048576)
    //
    // `requestImageBudgetCount` 缺省值只在经过 zod schema 时才补（default(20)），
    // 而插件是直接交 profile 对象给 PiAiAdapter（走 `config.profiles()`，不过 schema），
    // 所以**必须自己写**。漏了它就是 `x / undefined` = NaN，一路传染成
    // `maxImageBytes: NaN`，宿主 `dsh-attachment-local` 校验时抛
    // `Image request maxImageBytes must be a positive integer.`（INVALID_ATTACHMENT_REF），
    // 表现为整轮请求失败、图片发不出去。
    //
    // 取 4 而不是 0.3.0 默认的 20：这个除数决定「一次请求里每张图能分到多少字节」。
    // 按实际数值算：
    //
    //     count=20 → floor(20971520/20/4)*3 = 786432   （0.75 MB，比 0.2.x 小）
    //     count=4  → floor(20971520/4/4)*3  = 3932160  → min(…, 1048576) = 1 MB
    //
    // 0.2.x 时期 maxImageBytes 就等于 requestImageMaxBytes = 1 MB。取 20 会悄悄把
    // 上限压到 768 KB，等于顺手降低了图片质量 —— 不是修 bug 该带来的变化。
    // 取 4 能保住 1 MB，且 maxImageBytes 仍由 requestImageMaxBytes 决定。
    maxRequestImageBytes: 20_971_520,
    requestImageBudgetCount: 4,
    requestImagePixelBudget: 4_194_304,
    requestImageMaxBytes: 1_048_576,
    // 身份头：读一次登录态（同步读盘，几十字节），随每次请求发出。
    headers: identityHeaders(),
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
  }, ledger, realModel)

  return { adapter }
}
