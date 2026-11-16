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

## 界面

- **设置 → 插件 → dsh-dumate-connect**：账号、积分、每日签到、模型开关、换 Cookie、探测可用模型。
- **Connect Hub → DuMate**：同一个卡片。
- **输入框右侧「搭子」徽标**：只在当前模型走 `dumate` 路由时出现，点开看账号、积分、签到、当前模型的上下文与能力。

## 模型

内置 15 个已验证可用的 id（`lib/models.mjs`）。网关**没有 `/models` 端点**，所以清单是静态的；参考清单（22 个，`lib/reference.mjs`）里有、但内置清单没有的 id，可以点「探测可用模型」确认后「加入」。

探测对 22 个 id 各发一次 8 token 的请求，约 20 秒、消耗 1 积分以内。

思考档位：`deepseek-v41-flash` 选「off」时 pi-ai 发 `thinking: {type:'disabled'}`，上游真的不产出推理内容（实测 0 字符）；选 low/high/max 时发 `thinking: {type:'enabled'}` + `reasoning_effort`。只发 `reasoning_effort: "none"` 是关不掉的 —— 这一点和 magpie 的处理一致。

## 签到

插件启动时与之后每小时各试一次（接口幂等），当天已领就是空操作。也可以手动点卡片上的「领取」。

## 已知限制

- **费用恒为 0，但 token 用量是真的**：套餐按积分计费，没有可读的每 token 单价，所以模型描述里 `cost` 记 0；用量能正常回传（网关卡要 `stream_options.include_usage`，pi-ai 默认就带）。
- **没有 `/models` 端点**：id 清单靠内置 + 探测维护，百度改名后需要重新探测。
- **设置卡片的 provider 命名空间**：`settingsNs: 'dumate'`，与 lingxi 的写法一致。

## 开发

```bash
node --test --test-isolation=none test/catalog.test.mjs test/routes.test.mjs   # 17 个用例
node scripts/smoke.mjs            # 真实链路：列模型 / 流式 / 工具调用（消耗少量积分）
node scripts/smoke.mjs <har>      # 用抓包里的 Cookie 临时登录态
```

`--test-isolation=none`：沙箱里子进程 spawn 会被拒绝，这条命令不派生 worker。

## 许可

MIT。仅限个人使用自己的账号与订阅；自动化调用订阅额度可能违反服务条款。
