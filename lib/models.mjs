/**
 * DuMate（百度搭子）模型入口。
 *
 * 只暴露三个**路由入口**，不暴露具体模型 id。
 *
 * 入口名 ≠ 真实模型：请求里发的是 `model-text` / `dm-auto-model/text.Lx`，网关按
 * 路由与负载在内部挑真实模型，用户无法从请求侧指定。实测对应关系（2026-12-07）：
 *
 *     model-text            → deepseek-v4.1-flash-low-latency-1017
 *     dm-auto-model/text.L1 → kimi-k3.1-pro
 *     dm-auto-model/text.L2 → qwen4-max
 *
 * 上游把真实模型放在**响应头** `X-Dumate-Gw-Realmodel` 里（body 的 `model` 只是
 * 回显入口名）。`lib/real-model.mjs` 读它，`status` 与用量账本据此显示「实际是谁在答」。
 * 完整说明见 `docs/REAL-MODEL.md`。
 *
 * 为什么不再列具体模型 id（deepseek、glm、kimi 等系列的具体条目）：
 * 2026-12-07 从 DSH 会话日志取证，具体模型 id 首次请求即返回
 * `429 user_rate_limit_exceeded`（usage 为 0，未开始生成），而同一时刻
 * `model-text` 正常。客户端自身也从不发送具体模型 id，它只发送模式档位并由本机
 * backend 代理带 `X-Dumate-Inapp-Key` 转发。具体 id 属于网关目录里的旁路入口，
 * 不在个人订阅配额内，会命中更严格的用户级限流 —— 短暂可用只是假象。
 *
 * 因此清单固定为这三个入口；不要为了“多几个模型”把具体 id 加回来。
 */

/** Provider route。与 cordis.patch.yml 的 entry id 是两回事。 */
export const PROVIDER_ID = 'dumate'

/** 官方网关（OpenAI 兼容）。SDK 会在后面拼 `/chat/completions`。 */
export const GATEWAY_BASE = 'https://dumate-svc.baidu.com/gateway/apis/v1'

/** 控制台 API（换 token 用）。 */
export const CONSOLE_BASE = 'https://console.bce.baidu.com'

/**
 * 控制台备用域名。
 *
 * 2026-12-04 实测：`GET https://www.dumate.cn/api/dumate/app/token/get`
 * 带同一份 Cookie 返回 `{code:0, result:{token,…}}`，与主域名等价。
 * 只在主域名**网络不可达**时切过去，业务错误不重试（见 `lib/auth.mjs`）。
 */
export const CONSOLE_FALLBACK_BASE = 'https://www.dumate.cn'

/** 和 DuMate 客户端一致的 UA。控制台接口对客户端身份是否敏感未验证，照抄最省事。 */
export const CLIENT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ' +
  'DuMate/1.0.82 Chrome/130.0.0.0 Electron/33.0.0 Safari/537.36'

/** 流静默超时：长思考模型（v4.1-flash 的 high/max）首包可能很慢。 */
export const STREAM_IDLE_TIMEOUT_MS = 180_000

/**
 * 对话模型清单。
 *
 * @typedef {object} DumateModel
 * @property {string} id        请求体里的真实 model id
 * @property {string} name      选择器里的显示名
 * @property {number} context   上下文窗口（渠道声明）
 * @property {number} output    最大输出（渠道声明）
 * @property {boolean} vision   是否支持图片输入
 * @property {boolean} reasoning 是否有可用的思考开关
 */

/** @type {readonly DumateModel[]} */
export const MODELS = [
  // 数值取自客户端运行时同步写入的 opencode.json（服务端模型目录），不是出厂 fallback。
  // 2026-12-07 实测（补上 extra_parameters 之后）三档全部 200：
  //   model-text            → deepseek-v4.1-flash-low-latency-1017
  //   dm-auto-model/text.L1 → kimi-k3.1-pro
  //   dm-auto-model/text.L2 → qwen4-max
  // L0 与 model-text 实测行为一致（同一条默认路由），不重复暴露。
  // reasoning 一律 false：目录虽写 L1/L2 可切换思考，但带 thinking 参数时上游 400，
  // 不带则正常；展示能力优先。
  // 显示名取客户端的档位语义（智能路由 / 深度思考 / 极度思考）。规格不写进名字：
  // 卡片与选择器本来就有上下文/输出列，名字里再带一遍只会又长又难读。
  { id: 'model-text', name: '智能路由', context: 1_000_000, output: 384_000, vision: true, reasoning: false },
  { id: 'dm-auto-model/text.L1', name: '深度思考', context: 1_048_576, output: 1_048_576, vision: true, reasoning: false },
  { id: 'dm-auto-model/text.L2', name: '极度思考', context: 983_000, output: 128_000, vision: true, reasoning: false },
]
