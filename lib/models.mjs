/**
 * DuMate（百度搭子）模型入口。
 *
 * 只暴露 `model-text`：与 DuMate 1.0.101 随包 opencode.json 一致的官方账号路由
 * （客户端界面里的 Auto / 智能路由，别名 `glm-5`）。
 *
 * 为什么不再列具体模型 id（deepseek、glm、kimi 等系列的具体条目）：
 * 2026-12-07 从 DSH 会话日志取证，具体模型 id 首次请求即返回
 * `429 user_rate_limit_exceeded`（usage 为 0，未开始生成），而同一时刻
 * `model-text` 正常。客户端自身也从不发送具体模型 id，它只发送模式档位并由本机
 * backend 代理带 `X-Dumate-Inapp-Key` 转发。具体 id 属于网关目录里的旁路入口，
 * 不在个人订阅配额内，会命中更严格的用户级限流 —— 短暂可用只是假象。
 *
 * `dm-auto-model/*` 同理不进清单：`text.L0` 与 `model-text` 规格完全相同、属冗余；
 * `text.L1/L2` 经公开网关稳定 400（被路由到不吃 OpenAI 兼容请求的上游，属网关侧
 * 协议转换问题，插件修不了）；`mm.*` 是多模态档位，未接入。
 *
 * 因此清单固定为这一个入口；不要为了“多几个模型”把具体 id 加回来。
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

/** 流静默超时：服务端路由可能挑到慢档（Turbo/Ultra），首包可能很慢。 */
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
  // 数值取自客户端运行时同步写入的 opencode.json（服务端模型目录），不是出厂 fallback：
  //   glm-5 别名 → id model-text，limit.input 1,000,000 / limit.output 128,000；
  //   目录里 model-text 行自身为 1,000,000 / 384,000，inputs text+image。
  // 上下文按 1M 计（客户端聊天别名与目录一致）；输出按目录的 384K 计。
  // thinking.mode = never，故 reasoning: false。
  { id: 'model-text', name: 'DuMate 官方路由（Auto / 智能路由）', context: 1_000_000, output: 384_000, vision: true, reasoning: false },
]
