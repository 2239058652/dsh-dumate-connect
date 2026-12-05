# dsh-dumate-connect

把**百度搭子 DuMate** 的模型接进 DeepSeek Harness：Cookie 登录、直连官方网关、逐个模型开关、每日签到。

不走 `model-text` 智能路由 —— 请求里直接写真实模型 id，响应也会回显这个 id，能据此确认没被路由。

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

**模型列表是从网关接口实时拉的。**

`GET https://dumate-svc.baidu.com/gateway/apis/v1/models` 返回带完整元数据的目录：

```jsonc
{ "data": [ { "id": "deepseek-v41-flash",
              "limit": {"input": 1000000, "output": 384000},
              "modalities": {"input": ["text"], "output": ["text"]},
              "thinking": {"mode": "never"} } ] }
```

`lib/discovery.mjs` 拉它，`lib/catalog.mjs` 收下。触发点有三个：

- 插件启动一次
- 卡片上的「刷新模型列表」按钮（`POST /api/dumate/refresh-models`）
- 保存新 Cookie 之后（换账号可能换出一批不同的可用模型）

**不做定时刷新。** `dsh-codearts-connect` 是启动 + 每小时，但它的模型**按账号授予且会变**（账号刚被开通的模型要立刻可见）。DuMate 是个人订阅，运行期不会突然多出或收回模型 —— 内置那份清单从 2026-11-16 到 12-05 两周半没变过。而这个网关按用户突发限流，多问一次就多一分风险，`/models` 是否计入限流又无法验证。手动按钮就在卡片上，真变了点一下即可。

`status` 路由**不触发**目录拉取（打开卡片不等于向上游发请求），只读已有结果。

`lib/models.mjs` 那 15 个不再是"目录"，而是三件事：

1. **冷启动兜底** —— 第一次发现完成前先有东西可选；
2. **元数据兜底** —— 目录某行缺 `limit` 时用它补；
3. **人工判定兜底** —— `reasoning` / `vision` 这类目录不可信的字段以它为准；
4. **并集成员** —— 见下。

### 目录与内置表是并集，不是替换

三层并集，优先级从高到低：**网关目录 → 内置实测表 → 手动 `extraModels`**。

同名 id 以目录的元数据为准；目录没返回的内置模型**保留**。

这是踩过的坑：最早写的是"目录说什么就是什么"。那有个实际问题 —— 目录只要返回得少（上游抖动、部分接口故障、账号权限受限只下发几条），内置 15 个里没被返回的会全部消失，选择器从 15 个突然塌到 2–3 个。

代价是百度下线的模型仍留在选择器里。但选它会得到上游的明确报错（不是静默跑错模型），而反过来的代价是一次网络抖动就清空目录——两者不对称，选危害小的。

这与 `dsh-codearts-connect` 的 `CodeArtsCatalog` 同一取向（那边从空目录起步、静态表只补参数）。

**过滤规则**（目录有 50+ 条，混着内部件）：

- 内部管线：`llm-mock` / `embedding` / `rerank` / `dumate-image*` / `model-routing` / `ocr` / `asr` / `tts`
- 路由档位：`model-text` 与 `dm-auto-model/*.L{0,1,2}`（服务端二次路由，不是具体模型）—— 见 `EXCLUDED_IDS`
- 没有上下文/输出上限、或输入模态不含 `text` 的行

**拉取失败不清空目录**：网络失败、3xx 跳转、空列表都只是保留现有目录。让选择器瞬间变空比"目录里有个已下线的模型"糟得多。失败原因在 status 的 `discoveryState()` 里。

**加模型靠改配置，不靠点按钮**：参考清单（22 个，`lib/reference.mjs`）里有、但内置清单没有的 id，写进 `cordis.patch.yml` 的 `extraModels: [...]` 即可。早先有个「探测可用模型」按钮做这件事，已删除 —— 它一次要打 22 个请求，而这个网关按**用户突发**限流（`user_rate_limit_exceeded`，滚动窗口约 20 分钟恢复），点一次就可能把自己打进限流窗口。

思考开关：**只有 `deepseek-v41-flash`** 一个。选「off」时 pi-ai 发 `thinking: {type:'disabled'}`，上游真的不产出推理内容（实测 0 字符）；选 low/high/max 时发 `thinking: {type:'enabled'}` + `reasoning_effort`。只发 `reasoning_effort: "none"` 是关不掉的 —— 这一点和 magpie 的处理一致。

其余模型都不标思考能力，各有原因：

- `glm-53`：发 `disabled` 仍产出推理（实测 564 字符），关了关不掉；
- `kimi-k3`：发 `disabled` 直接被后端拒（HTTP 400）；
- `kimi-k31`：单发 `thinking` 字段能通，但**插件实际发出的完整请求**（带 tools / stream_options）被 `qianfan.baidubce.com/v2` 判 `malformed_json`（HTTP 400）。当时只验了最少字段就上线，是验证不足；现已撤回标记，退回「一个字节都不改写」；
- `glm-53-flash`：未测到（当时网关一直 429），没有证据就不标。

教训：**验证要按插件实际发出的请求验，不能只验最少字段** —— 少一个 `tools` 或 `stream_options` 就可能换一条上游分支。

## 请求身份头

每次聊天请求带这些头，与官方客户端抓包一致（来源：`MYCF711/magpie-dumate-plus` 的 `src/chat.mjs`，2026-12-04）：

| 头 | 值 |
|---|---|
| `X-Dumate-Client-Type` | `web` |
| `X-Dumate-Prd-Source` | `personal` |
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
- **模型目录依赖网关接口**：拉不到时沿用上一次（冷启动时是内置 15 个），不会清空。
- **上游按用户突发限流**：短窗口连发就回 `429 user_rate_limit_exceeded`，滚动窗口约 20 分钟恢复。这不是账号被封，日额度按订阅等级计、很充裕。插件把 429 直接抛给你、**不自动重试**（宿主默认会对 `RATE_LIMIT` 重试 5 次，只会把窗口拖长）。
- **设置卡片的 provider 命名空间**：`settingsNs: 'dumate'`，与 lingxi 的写法一致。

## 开发

```bash
node --test --test-isolation=none test/catalog.test.mjs test/routes.test.mjs test/model-store.test.mjs test/packs.test.mjs test/usage.test.mjs test/device.test.mjs test/discovery.test.mjs   # 71 个用例
node scripts/smoke.mjs            # 真实链路：列模型 / 流式 / 工具调用（消耗少量积分）
node scripts/smoke.mjs <har>      # 用抓包里的 Cookie 临时登录态
```

`--test-isolation=none`：沙箱里子进程 spawn 会被拒绝，这条命令不派生 worker。

## 许可

MIT。仅限个人使用自己的账号与订阅；自动化调用订阅额度可能违反服务条款。
