/**
 * DuMate（百度搭子）模型清单。
 *
 * 来源与实测（2026-11-16，本机账号）：
 * - id / 上下文 / 输出上限 / 输入模态取自桌面版 `opencode.json` 的
 *   `provider.QianfanPersonalQuota.models` 参考快照（RanceLee 2026-11-13 分享），
 *   属于渠道声明值；
 * - 下列 15 个 id 已用该账号逐个发真实请求验证过「直连可用」：响应里回显的
 *   `model` 就是请求里的 id，不是 `model-text`，说明没有走智能路由；
 * - 图片输入已在 `deepseek-v41-flash` 上实测（1x1 PNG，正常回答）。
 *
 * 刻意排除的入口：`model-text`、`dm-auto-model/text.L{0,1,2}`、`dm-auto-model/mm.L{0,1,2}`
 * —— 它们都是路由档位，选中后会由服务端再挑上游，等于回到智能路由。
 * 排除清单见下方 `EXCLUDED_IDS`，`lib/discovery.mjs` 也用它，避免把这几个人工
 * 决定排除的入口当成"网关新增的模型"报给用户。
 *
 * 清单以这 15 个为准（网关虽然**有** `/models` 端点，但里面混着内部管线与上述路由
 * 档位，不能直接铺进选择器）。百度调整 id 时改这里。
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
  { id: 'deepseek-v41-flash', name: 'DeepSeek V4.1 Flash', context: 1_000_000, output: 384_000, vision: true, reasoning: true },
  { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro', context: 1_000_000, output: 384_000, vision: false, reasoning: false },
  { id: 'deepseek-v4-flash-0731', name: 'DeepSeek V4 Flash 0731', context: 200_000, output: 32_000, vision: false, reasoning: false },
  { id: 'glm-53', name: 'GLM-5.3', context: 1_000_000, output: 128_000, vision: false, reasoning: false },
  { id: 'glm-53-flash', name: 'GLM-5.3 Flash', context: 1_000_000, output: 128_000, vision: true, reasoning: false },
  { id: 'kimi-k3', name: 'Kimi K3', context: 1_048_576, output: 1_048_576, vision: true, reasoning: false },
  { id: 'kimi-k31', name: 'Kimi K3.1', context: 1_048_576, output: 1_048_576, vision: true, reasoning: false },
  { id: 'qwen3.8-max', name: 'Qwen3.8 Max', context: 983_000, output: 128_000, vision: true, reasoning: false },
  { id: 'qwen38-flash', name: 'Qwen3.8 Flash', context: 983_000, output: 128_000, vision: true, reasoning: false },
  { id: 'qwen3.5-397b-a17b', name: 'Qwen3.5 397B A17B', context: 200_000, output: 32_000, vision: false, reasoning: false },
  { id: 'qwen3.5-35b-a3b', name: 'Qwen3.5 35B A3B', context: 200_000, output: 32_000, vision: false, reasoning: false },
  { id: 'qwen3.5-27b', name: 'Qwen3.5 27B', context: 200_000, output: 32_000, vision: false, reasoning: false },
  { id: 'qwen2.5-vl-32b-instruct', name: 'Qwen2.5 VL 32B', context: 200_000, output: 32_000, vision: true, reasoning: false },
  { id: 'doubao-seed-2-0-pro', name: 'Doubao Seed 2.0 Pro', context: 200_000, output: 32_000, vision: false, reasoning: false },
  { id: 'ernie-4.5-turbo-vl-32k', name: 'ERNIE 4.5 Turbo VL 32K', context: 200_000, output: 32_000, vision: true, reasoning: false },
]

/**
 * 已知但刻意不进选择器的 id。
 *
 * 两类：
 *
 * 1. **路由档位**（`model-text` / `dm-auto-model/text.L{0,1,2}` / `mm.L{0,1,2}`）：
 *    选中后服务端再挑一次上游，等于回到智能路由 —— 用户以为选了具体模型，
 *    实际跑的是另一个。
 * 2. 将来若发现别的「不该出现在选择器里」的已知 id，加到这里。
 *
 * `lib/discovery.mjs` 用它过滤 `/models` 的结果：这些 id 是我们**主动不要**的，
 * 不能当成"网关新增了模型"提示给用户，否则每次看到目录都会收到 7 条假警报。
 */
export const EXCLUDED_IDS = Object.freeze([
  'model-text',
  'dm-auto-model/text.L0',
  'dm-auto-model/text.L1',
  'dm-auto-model/text.L2',
  'dm-auto-model/mm.L0',
  'dm-auto-model/mm.L1',
  'dm-auto-model/mm.L2',
])
