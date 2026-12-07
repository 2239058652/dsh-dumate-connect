# dsh-dumate-connect

把**百度搭子 DuMate** 接入 DeepSeek Harness：Cookie 登录、本地积分/用量状态、每日签到。

模型入口只有一个：`model-text`（官方 Auto / 智能路由），`context 1,000,000 / output 384,000`，输入 text+image，无思考参数。已实测可用。

**为什么不给多个选项**（`dm-auto-model/text.L0` 与它规格完全相同、L1/L2 稳定 400、具体模型 id 会触发用户级限流）：见下面「模型」一节。

**实测记录（2026-12-07，账号 DC19980226）**：官方客户端的 `baseURL` 是 `http://127.0.0.1:{{desk-main-port}}/api/qianfanproxy/v1`，即经本机受管 backend 代理，且受随机 `X-Dumate-Inapp-Key` 保护、端口动态分配。本插件没有（也不应）读取该 key 或硬编码端口，而是直接向云端网关 `POST /gateway/apis/v1/chat/completions` 提交 `model-text`。用真实账号发最小请求返回 **HTTP 200**、正文 `ok`、响应回显 `model: "model-text"`，说明云端网关接受该入口。注意这仍不等于与客户端逐字节同链路（代理层可能附加账号态/风控），限流规则是否完全一致未进一步验证。

## 为什么不用现成的 `dsh-llm-dumate`

那个插件走的是 DuMate **桌面版内置 opencode** 的 `/session` 接口：没有流式、没有 tool call、只有一个全局会话、只有 L0/L1/L2 三档，而且要求桌面版常驻。本插件走云端网关的 OpenAI 兼容端点，这些限制都不存在。

## 安装

```bash
cd ~/Desktop/dsh-plugins/dsh-dumate-connect
pnpm install          # 依赖
pnpm run build        # 构建浏览器半身（lib/client/index.js）
node scripts/install.mjs   # 登记进 ~/.dsh/profiles/web
cd ~/.dsh/profiles/web && pnpm install
# 重启 DSH
```

`scripts/install.mjs` 只改 profile 的 `package.json` 两处：加一条 `link:` 依赖、在 `dsh.profile.bundles` 里加一项。

## 登录

三种方式，任选：

```bash
node scripts/login.mjs --har "C:\path\console.bce.baidu.com.har"   # 从抓包自动挑 Cookie
Get-Clipboard | node scripts/login.mjs --stdin                      # 从剪贴板
node scripts/login.mjs --file C:\path\cookie.txt                    # 从文件
```

关键 Cookie（`BDUSS` / `STOKEN` / `bce-sessionid`）是 httpOnly，`document.cookie` 拿不到，必须从 `console.bce.baidu.com` 的请求头整行复制。

登录态写在 `~/.dsh/.dumate-auth.json`（0600）。**过期后不用回终端**：设置页卡片里点「更换 Cookie」粘贴即可，会先验证再落盘。

数据目录认 `DSH_HOME`（缺省 `~/.dsh`），与 `device.mjs` / `model-store.mjs` / `usage.mjs` 一致；`DUMATE_AUTH_FILE` 可单独覆盖登录态路径。

控制台接口先打 `console.bce.baidu.com`，网络层失败（DNS/超时/连不上）时自动换 `www.dumate.cn` 再试一次；登录失效和业务错误不换域名，直接报真实原因。

## 界面

- **设置 → 插件 → dsh-dumate-connect**：账号、积分、每日签到、模型开关、换 Cookie。
- **Connect Hub → DuMate**：同一个卡片。
- **输入框右侧「搭子」徽标**：只在当前模型走 `dumate` 路由时出现，点开看账号、积分、签到、当前模型的上下文与能力。
- **积分明细**：卡片上只显示「剩余 X / 总额」和一个「明细 N」按钮，点开是弹窗里的完整分池表（21 个包起步），不用把整页拉长。
- **用量**：卡片右上角「用量」按钮，弹窗里给今日概览、token 构成条（缓存/新输入/输出）、最近请求的首字延迟柱状、7 天用量、按模型汇总、最近请求明细。徽标弹窗里只放一行摘要（上一次首字 / 今日次数 / 缓存命中），点「明细 ›」打开同一个弹窗。

## 用量账本

`lib/usage.mjs` 在 adapter 返回给宿主的流上埋点，记每次请求的模型、首字延迟、总耗时、token 与缓存命中，只在本地：**不联网、不上传、不估算积分**（上游按积分计费，没有可读的每 token 单价）。

落盘在 `~/.dsh/.dumate-usage.json`（0600），保留 7 天 / 最多 400 条，写盘节流 2 秒、插件卸载时补刷。

口径上做了三个选择：

- **缓存命中率的分母是 prompt 侧全部 token（含缓存）**，只算新输入会得到恒为 0 的假数；
- **首字同时给中位与平均**：偶发一次十几秒会把平均拉飞，中位才是「平常多快」；
- **失败的请求不计首字但计入请求数**，用户点了停止则单列 `cancelled`，既不进成功也不进失败 —— 否则一次中途停止会把错误率算高。

## 模型

**清单是固定的，只有一个入口：`model-text`** —— 官方 Auto / 智能路由，`context 1,000,000 / output 384,000`，输入 text+image，无思考参数。

不给多个选项的理由：

- `dm-auto-model/text.L0` 与 `model-text` 规格完全相同（1M/384K、text+image、thinking never），很可能是同一个默认档，留两个等于一个入口两个名字；
- `text.L1` / `text.L2` 关闭思考参数后仍稳定 400：L1 被路由到 `qianfan.baidubce.com/v2` 返回 `malformed_json`，L2 到 `tp.sdns.../compatible-mode` 返回 `invalid_parameter_error`。同形态请求在 L0 正常，说明是网关侧对这些上游的协议转换问题，插件无法修复；
- 具体模型 id（`deepseek-v41-flash` 等）会命中 `user_rate_limit_exceeded`，不在个人订阅配额内。

界面的「标准 / Turbo / Ultra」是客户端私有代理才能完整使用的档位，公开接口目前只有默认档可用，「标准/Turbo/Ultra ↔ L0/L1/L2」的映射也未证实（客户端代码里没找到 `choose_mode` → `Lx`）。

### 网关目录只作参考，不进选择器

`GET https://dumate-svc.baidu.com/gateway/apis/v1/models` 确实存在，返回带元数据的目录：

```jsonc
{ "data": [ { "id": "deepseek-v41-flash",
              "limit": {"input": 1000000, "output": 384000},
              "modalities": {"input": ["text"], "output": ["text"]},
              "thinking": {"mode": "never"} } ] }
```

`lib/discovery.mjs` 仍在，但 **`index.mjs` 不再实例化它**：目录里的具体 id 正是会限流的那些，铺进选择器只会让人选到跑不通的东西。相应地 `catalog.setDiscovered()` / `setExtra()` 都退化成不影响 `all()` 的兼容层 —— 这也是为什么老 profile 里残留的 `extraModels` 不会把模型加回来。

`test/discovery.test.mjs` 仍覆盖那套过滤/解析逻辑（内部管线 `llm-mock` / `embedding` / `rerank` / `dumate-image*` / `model-routing` / `ocr` / `asr` / `tts` 要滤掉），但生产路径不用。

**拉取失败不清空选择器**：清单是常量，上游怎么抖动都不影响可选模型。

### 思考开关

不提供。`model-text` 背后是服务端路由，`thinking.mode = never`；附加 `reasoning_effort` 可能被映射到更高档位（Turbo/Ultra）而承担不同配额，暂不启用。

历史结论（只对已撤掉的具体模型成立，保留以免重蹈）：只有 `deepseek-v41-flash` 能真正关思考（发 `thinking:{type:'disabled'}` 后推理 0 字符）；`glm-53` 关不掉（564 字符）、`kimi-k3` 直接 400、`kimi-k31` 完整请求被判 `malformed_json`。教训：**验证要按插件实际发出的请求验，不能只验最少字段** —— 少一个 `tools` 或 `stream_options` 就可能换一条上游分支。

## 请求身份头

每次聊天请求带这些头，与官方客户端抓包一致（来源：`MYCF711/magpie-dumate-plus` 的 `src/chat.mjs`，2026-12-04）：

| 头 | 值 |
|---|---|
| `X-Dumate-Client-Type` | `web` |
| `X-Dumate-Prd-Source` | `personal` |
| `X-Dumate-Api-Protocol` | `openai` |
| `X-Dumate-Account-Id` | 登录态里的 `bceAccountId` |
| `X-Appbuilder-Dumate-Account-Id` | 同上（两处都要） |
| `X-Dumate-Device-Id` | 设备指纹 `1\|windows.<64hex>` |

**设备 ID**（`lib/device.mjs`）：`1|windows.` + `hex(HMAC-SHA256(key=GUID, msg="qianfan"))`。

取值顺序是 **已落盘 → 本机 MachineGuid → 随机 GUID**，落盘在 `~/.dsh/.dumate-device.json`（0600）。

落盘优先于 MachineGuid，是刻意的：

- 不必每次启动都跑 `reg`（同步子进程，会阻塞插件加载）；
- 参考实现的选择也是「每账号独立虚拟设备」优先、本机真实指纹只作可选模式。它的理由是不把使用者本机的真实指纹发给服务端。

代价：把 `~/.dsh` 整个复制到另一台机器会沿用旧设备 ID。

**换账号会自动重建身份头**：`X-Dumate-Account-Id` 是在 profile 构建时算一次的静态字典，所以写入/删除 Cookie 后都会调 `catalog.invalidate()` 让 adapter 重建快照 —— 否则换账号后请求里的账号头还是上一个账号的。

**没有发的东西，以及为什么**：

- `X-Dumate-Request-Id` / `Baggage` / `Traceparent`：参考实现每请求新生成，但 pi-ai 的 profile 头是静态字典（只在目录版本变化时重建），做不到逐请求生成。而 `dumate2api` 的实测代码只发 Authorization + Client-Type + Account-Id 就能聊天，说明这三个非必需。发一个不变化的"请求 id"是错的。
- 自定义 `User-Agent`：参考实现的聊天 UA 是 `Go-http-client/… DumateApp/…`（官方走 Go 后端），但 `dsh-llm-pi-ai` 的 `requestHeaders()` 把 `user-agent` 列为保留头，会先过滤我们的值再填宿主自己的 `deepseek-harness/<ver>`。**任何适配器都改不了 UA。**

**这些头能否改善限流：未验证。** 参考实现自己写「不保证绕过任何风控」。加它们是因为与官方抓包一致。

## 签到

插件启动时与之后每小时各试一次（接口幂等），当天已领就是空操作。也可以手动点卡片上的「领取」。

## 已知限制

- **费用恒为 0，但 token 用量是真的**：套餐按积分计费，没有可读的每 token 单价，所以模型描述里 `cost` 记 0；用量能正常回传（网关卡要 `stream_options.include_usage`，pi-ai 默认就带）。
- **只有一个模型选项**：清单固定为 `model-text`，选择器里没有别的可选。具体模型 id 会命中用户级限流，见「模型」一节。
- **上游按用户突发限流**：短窗口连发就回 `429 user_rate_limit_exceeded`，滚动窗口约 20 分钟恢复。这不是账号被封，日额度按订阅等级计、很充裕。插件把 429 直接抛给你、**不自动重试**（宿主默认会对 `RATE_LIMIT` 重试 5 次，只会把窗口拖长）。
- **设置卡片的 provider 命名空间**：`settingsNs: 'dumate'`，与 lingxi 的写法一致。

## 开发

```bash
# 两组要分开跑：auth.test.mjs 会改 DSH_HOME，同进程会污染别组的路径断言
node --test --test-isolation=none test/catalog.test.mjs test/routes.test.mjs test/model-store.test.mjs test/packs.test.mjs test/usage.test.mjs test/device.test.mjs test/discovery.test.mjs   # 64 个用例
node --test --test-isolation=none test/auth.test.mjs   # 7 个用例
node scripts/smoke.mjs            # 真实链路：列模型 / 流式 / 工具调用（消耗少量积分）
node scripts/smoke.mjs <har>      # 用抓包里的 Cookie 临时登录态
```

`--test-isolation=none`：沙箱里子进程 spawn 会被拒绝，这条命令不派生 worker。

`scripts/smoke.mjs` 里写死的 `TEST_MODEL = 'deepseek-v41-flash'` **已经过时**：按当前结论这条必然 429。要跑冒烟先把它改成 `model-text`。

## 许可

MIT。仅限个人使用自己的账号与订阅；自动化调用订阅额度可能违反服务条款。
