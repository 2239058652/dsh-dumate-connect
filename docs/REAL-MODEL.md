# 真实模型可见性说明（给分析用）

本文说明一件容易误解的事：**在 DSH 里选 DuMate 模型时，实际到底是哪个模型在回答？**

结论先给：

- 上游（百度 DuMate 网关）**知道**并**在 HTTP 响应头里返回**真实模型；
- 客户端和 DSH 的响应体里**都没有**真实模型，body 的 `model` 字段只是回显请求入口名；
- DSH 核心**不感知**真实模型；
- 本插件读取响应头，把真实模型记录在自己的状态接口、本地账本和设置卡片里，**不改 DSH 的任何参数**。

---

## 1. 入口名 ≠ 真实模型

插件对 DSH 暴露 3 个入口（`lib/models.mjs`）：

| 入口（DSH 里选的名字） | 请求体 `model` | 实测真实模型 | 上下文 |
|---|---|---|---|
| DuMate 官方路由（Auto） | `model-text` | `deepseek-v4.1-flash-low-latency-1017`（DeepSeek-V4.1 Flash） | 1,000,000 |
| DuMate L1 | `dm-auto-model/text.L1` | `kimi-k3.1-pro`（Kimi-K3.1 Pro） | 1,048,576 |
| DuMate L2 | `dm-auto-model/text.L2` | `qwen4-max`（Qwen4-Max） | 983,000 |

请求体里发的是入口名；网关内部按路由/负载选择真实模型，用户无法从请求侧指定。

`dm-auto-model/text.L0` 实测与 `model-text` 同路（都落到 DeepSeek-V4.1 Flash），因此不重复暴露。具体模型 id（`deepseek-v41-flash`、`glm-53` 等）会命中 `user_rate_limit_exceeded`，不在个人订阅配额内，也不暴露。

---

## 2. 真实模型在哪：响应头

每次上游调用（不论流式与否）返回的响应头里都有：

```
X-Dumate-Gw-Realmodel:             deepseek-v4.1-flash-low-latency-1017
X-Dumate-Gw-Realmodel-Displayname: DeepSeek-V4.1 Flash
X-Ratelimit-Limit-Requests:        160060
X-Ratelimit-Remaining-Requests:    157089
X-Ratelimit-Limit-Tokens:          801000000
X-Ratelimit-Remaining-Tokens:      501877092
```

注意：

- `qwen` 系条目可能**没有** Displayname（只有 `X-Dumate-Gw-Realmodel`）；
- 这些头是上游自报，插件不做任何推断或补全；
- 响应头缺失时，插件**不显示**真实模型，不会编造。

响应体里**没有**真实模型：`body.model` 等于请求入口名，例如请求 `dm-auto-model/text.L1` 就返回 `"model": "dm-auto-model/text.L1"`。所以只能靠响应头。

---

## 3. 这条信息最初从哪发现

不是逆向猜的，来自**百度搭子客户端自己的日志**（云电脑上的采集位置，本机装客户端后路径同构）：

```
%APPDATA%\qianfan-desktop-app\log\desktop-main\Gateway.log
```

每条上游调用都有 `LLM out: status=200 ... X-Dumate-Gw-Realmodel:[...]`。对 16 个日志文件统计，170 次命中，出现过两个真实模型：

- `deepseek-v4.1-flash-low-latency-1017`（69 次）
- `n2p5sdmw_qwen35-35b-a3b`（101 次）

说明客户端后端拿得到该头、但 UI 不展示；客户端数据库（`...\data\opencode\opencode.db` 的 `message` 表）只记录入口身份：`modelID=glm-5`、`autoModel=dm-auto-model/text.L0`、`modelSettings.autoModelLevel=L0`。

---

## 4. 插件怎么读、存在哪

### 读取（`lib/adapter.mjs`）

pi-ai 提供 `onResponse(response, model)` 回调，在收到 HTTP 响应、消费响应体之前触发。插件用 `wrapApi()` 包住 API 实现，注入该回调：

```js
merged.onResponse = (response, model) => {
  realModel?.observe(response?.headers, model?.id)
}
```

### 记录（`lib/real-model.mjs`）

- 大小写不敏感读取 `x-dumate-gw-realmodel` / `-displayname` / 剩余额度；
- 每条观测带时间戳；请求结束时按「开始时间之后最早一条未被认领的观测」归属给这次请求；
- 保留最近 50 条，`last` 一条给状态卡片。

### 对外暴露

| 位置 | 内容 |
|---|---|
| `GET /api/dumate/status` 的 `realModel` 字段 | `{id, name, requested, at, remainingRequests?, remainingTokens?}` |
| 设置卡片「模型」区块下方 | 最近一次实际模型 + 请求入口 + 剩余 token |
| 本地账本 `~/.dsh/.dumate-usage.json` | 每条请求记录 `realModel` / `realModelName` |

DSH 侧**没有**新增任何参数、事件或元数据字段；DSH 的模型选择器和会话记录仍然只有入口名。

---

## 5. 验证方式（另一台机器可复现）

1. 打开插件设置卡片，发一句话后看「最近一次实际模型」；
2. 或直接请求状态接口：

   ```
   GET http://127.0.0.1:3080/api/dumate/status
   ```

   看 `realModel`；
3. 或查看本地账本文件 `~/.dsh/.dumate-usage.json` 最近一条的 `realModel`；
4. 独立核对上游头（用自己的账号，仅探测头、不采信 body）：

   ```
   POST https://dumate-svc.baidu.com/gateway/apis/v1/chat/completions
   body: {"model":"model-text","messages":[{"role":"user","content":"hi"}],"max_tokens":8}
   ```

   打印响应头里的 `X-Dumate-Gw-Realmodel`。头存在即说明该机制可用。

---

## 6. 局限与坑（重要）

1. **上游自报**：这不是独立验证。若百度改头名或不再返回，插件静默不显示，不会退化猜测。
2. **归属按时间戳**：并发请求理论上可能错配；该值只用于展示，不参与计费/路由决策。
3. **只显示最近一次**：尚未按会话/按天聚合真实模型分布。
4. **两个 400 的根因（已修）**：
   - 缺少客户端同款 `extra_parameters`（`request_source` / `user_domain_id`）→ L1/L2 400；
   - 工具 schema 里的本地 `$ref`（`#/$defs/...`）被上游拒绝 → 400 `malformed_json`。修法：发请求前内联展开（`lib/schema.mjs`）。
5. **思考参数**：带上 `thinking` / `reasoning_effort` 时上游 400，因此三档均为「不显式思考」模式；实际仍会产出少量 reasoning token。
6. **视频**：运行时目录声明 L1/L2 支持视频输入，但 DSH 只传图片，视频不可用。

---

## 7. 相关文件

| 文件 | 作用 |
|---|---|
| `lib/models.mjs` | 入口清单与上下文/输出规格 |
| `lib/adapter.mjs` | 挂 `onResponse`、注入 `extra_parameters`、包装 API |
| `lib/real-model.mjs` | 解析响应头、时间戳归属、快照 |
| `lib/schema.mjs` | 工具 schema 本地 `$ref` 内联（L1/L2 走千帆 v2 时必需） |
| `lib/web.mjs` | `/api/dumate/status` 返回 `realModel` |
| `lib/usage.mjs` | 账本记录 `realModel` / `realModelName` |
| `src/client/DumateCard.tsx` | 卡片展示「最近一次实际模型」 |

---

*数据采集时间：2026-12-07；账号与登录态不在本包内，另一台机器需自行登录（见 README）。*
