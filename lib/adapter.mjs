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
 * @param {object} options
 * @param {import('./auth.mjs').DumateAuth} options.auth
 * @param {import('./catalog.mjs').DumateCatalog} options.catalog
 * @param {() => import('@deepseek-ai/dsh-attachment').AttachmentStore | undefined} [options.resolveAttachments]
 * @returns {{adapter: PiAiAdapter}}
 */
export function createDumateAdapter({ auth, catalog, resolveAttachments }) {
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
    retryPolicy: resolveRetryPolicy(undefined, 'dsh-dumate-connect retryPolicy'),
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

  const adapter = new PiAiAdapter({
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
  })

  return { adapter }
}
