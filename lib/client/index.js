window.__ModuleLoader__.load({
	id: "dsh-dumate-connect",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let react = require("react");
		let react_jsx_runtime = require("react/jsx-runtime");
		//#region src/client/status.ts
		/**
		* 浏览器侧的数据入口：都走同源路由，不直接碰凭据。
		*
		* @module dsh-dumate-connect/client/status
		*/
		const STATUS_PATH = "/api/dumate/status";
		const MODELS_PATH = "/api/dumate/models";
		const CREDENTIAL_PATH = "/api/dumate/credential";
		const CHECK_IN_PATH = "/api/dumate/check-in";
		const USAGE_PATH = "/api/dumate/usage";
		const POINTS_PATH = "/api/dumate/points";
		const REFRESH_MODELS_PATH = "/api/dumate/refresh-models";
		async function fetchStatus(signal, options = {}) {
			const response = await fetch(options.fresh === true ? `${STATUS_PATH}?refresh=1` : STATUS_PATH, {
				headers: { accept: "application/json" },
				credentials: "same-origin",
				cache: "no-store",
				...signal === void 0 ? {} : { signal }
			});
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			const value = await response.json();
			if (value === void 0) throw new Error("空的响应");
			return value;
		}
		async function postJson(path, body) {
			const response = await fetch(path, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					accept: "application/json"
				},
				credentials: "same-origin",
				body: JSON.stringify(body ?? {})
			});
			const value = await response.json().catch(() => void 0);
			if (!response.ok || value?.ok !== true) throw new Error(value?.error ?? `HTTP ${response.status}`);
			return value;
		}
		async function setModelDisabled(modelId, disabled) {
			await postJson(MODELS_PATH, {
				modelId,
				disabled
			});
		}
		/** 校验并保存一份新 Cookie。 */
		async function saveCredential(cookie) {
			return postJson(CREDENTIAL_PATH, { cookie });
		}
		async function refreshModels() {
			const value = await postJson(REFRESH_MODELS_PATH, {});
			return {
				total: Number(value.total ?? 0),
				enabledCount: Number(value.enabledCount ?? 0)
			};
		}
		/** 领今天的签到积分。接口幂等：今天领过就是空操作。 */
		async function claimCheckIn() {
			const value = await postJson(CHECK_IN_PATH, {});
			return {
				claimedToday: value.claimedToday === true,
				justClaimed: value.justClaimed === true,
				gained: Number(value.gained ?? 0),
				days: Number(value.days ?? 0),
				points: Number(value.points ?? 0)
			};
		}
		/** 本地用量账本（宿主内存统计，不联网）。 */
		async function fetchUsage(signal) {
			const response = await fetch(USAGE_PATH, {
				headers: { accept: "application/json" },
				credentials: "same-origin",
				cache: "no-store",
				...signal === void 0 ? {} : { signal }
			});
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			const value = await response.json();
			if (value === void 0) throw new Error("空的响应");
			return value;
		}
		/** 上下文/输出窗口的紧凑写法：1_000_000 → 1M。 */
		function formatWindow(tokens) {
			if (!Number.isFinite(tokens) || tokens <= 0) return "-";
			if (tokens >= 1e6) {
				const millions = tokens / 1e6;
				return `${millions >= 10 ? Math.round(millions) : Number(millions.toFixed(1))}M`;
			}
			if (tokens >= 1e3) return `${Math.round(tokens / 1e3)}K`;
			return String(tokens);
		}
		function formatPoints(value) {
			if (value === void 0 || !Number.isFinite(value)) return "-";
			return new Intl.NumberFormat(void 0, { maximumFractionDigits: 0 }).format(value);
		}
		/** 时间戳 → `2026-12-15 22:51`；无效值返回 `-`。 */
		function formatStamp(ms) {
			if (ms === void 0 || !Number.isFinite(ms) || ms <= 0) return "-";
			const date = new Date(ms);
			const pad = (n) => String(n).padStart(2, "0");
			return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
		}
		/**
		* 还有多久到期，给人读的粗略值：`22 天` / `3 小时` / `已过期`。
		*
		* 用「天/小时」而不是精确到分：这张表的用途是判断「需不需要现在花掉」，
		* 精确到分钟只会制造噪音。
		*/
		function formatRemaining(ms, now = Date.now()) {
			if (ms === void 0 || !Number.isFinite(ms) || ms <= 0) return void 0;
			const left = ms - now;
			if (left <= 0) return "已过期";
			const hours = left / 36e5;
			if (hours < 1) return `${Math.max(1, Math.round(left / 6e4))} 分钟`;
			if (hours < 24) return `${Math.round(hours)} 小时`;
			return `${Math.round(hours / 24)} 天`;
		}
		/** 积分包来源的中文名；未知来源原样返回。 */
		function packSourceLabel(source) {
			switch (source) {
				case "operation_redeem": return "订阅兑换";
				case "daily_login_grant": return "每日登录赠送";
				case "login_bonus": return "签到奖励";
				default: return source === "" ? "其他" : source;
			}
		}
		/** 毫秒 → `1.24s` / `840ms`；没值返回 `-`。 */
		function formatMs(ms) {
			if (ms === void 0 || !Number.isFinite(ms) || ms < 0) return "-";
			if (ms < 1e3) return `${Math.round(ms)}ms`;
			return `${(ms / 1e3).toFixed(ms < 1e4 ? 2 : 1)}s`;
		}
		/** token 数 → `12.3K` / `1.2M`，比裸数字好读。 */
		function formatTokens(value) {
			if (value === void 0 || !Number.isFinite(value)) return "-";
			if (value >= 1e6) return `${(value / 1e6).toFixed(1)}M`;
			if (value >= 1e4) return `${(value / 1e3).toFixed(1)}K`;
			return new Intl.NumberFormat(void 0, { maximumFractionDigits: 0 }).format(value);
		}
		/**
		* 积分消耗（推算）。
		*
		* 上游没有按次积分账目，这里的数字来自余额采样差值，所以只做展示、
		* 不参与任何计费判断。
		*/
		async function fetchPoints(signal) {
			const response = await fetch(POINTS_PATH, {
				headers: { accept: "application/json" },
				credentials: "same-origin",
				cache: "no-store",
				...signal === void 0 ? {} : { signal }
			});
			if (!response.ok) {
				const body = await response.json().catch(() => void 0);
				throw new Error(body?.error ?? `HTTP ${response.status}`);
			}
			const value = await response.json();
			if (value === void 0) throw new Error("空的响应");
			return value;
		}
		/** 立即采一次余额（不节流）。 */
		async function samplePoints() {
			const response = await fetch(POINTS_PATH, {
				method: "POST",
				headers: { accept: "application/json" },
				credentials: "same-origin",
				cache: "no-store"
			});
			if (response.ok) return;
			const body = await response.json().catch(() => void 0);
			throw new Error(body?.error ?? `HTTP ${response.status}`);
		}
		/** 比例（0~1）→ `68%`。 */
		function formatPercent(ratio) {
			if (ratio === void 0 || !Number.isFinite(ratio)) return "-";
			return `${Math.round(ratio * 100)}%`;
		}
		/** `2026-12-04` → `12-04`，图表横轴用。 */
		function shortDay(date) {
			return date.length >= 10 ? date.slice(5) : date;
		}
		//#endregion
		//#region src/client/styles.ts
		/**
		* 客户端样式。
		*
		* 一个 `<style>` 标签注入一次，类名统一 `dmt-` 前缀避免和宿主/其它插件撞车。
		* 颜色全部走 DSH 主题变量 `--dsw-alias-*`，每个都带 HTML 默认值兜底，
		* 深浅色主题下都不会掉成透明或纯黑。
		*
		* @module dsh-dumate-connect/client/styles
		*/
		const STYLE_ID = "dsh-dumate-connect-styles";
		const CSS = {
			card: "dmt-card",
			head: "dmt-head",
			headActions: "dmt-head-actions",
			title: "dmt-title",
			sub: "dmt-sub",
			state: "dmt-state",
			stateOk: "dmt-state-ok",
			stateBad: "dmt-state-bad",
			grid: "dmt-grid",
			cell: "dmt-cell",
			cellLabel: "dmt-cell-label",
			cellValue: "dmt-cell-value",
			section: "dmt-section",
			sectionHead: "dmt-section-head",
			count: "dmt-count",
			checkin: "dmt-checkin",
			checkinText: "dmt-checkin-text",
			checkinButton: "dmt-checkin-button",
			tools: "dmt-tools",
			editor: "dmt-editor",
			textarea: "dmt-textarea",
			tag: "dmt-extra-tag",
			hint: "dmt-hint",
			error: "dmt-error",
			loading: "dmt-loading",
			mask: "dmt-mask",
			modal: "dmt-modal",
			modalHead: "dmt-modal-head",
			modalTitle: "dmt-modal-title",
			modalBody: "dmt-modal-body",
			modalSummary: "dmt-modal-summary",
			badgeRoot: "dmt-badge-root",
			badgeButton: "dmt-badge-button",
			badgeButtonOpen: "dmt-badge-button-open",
			panel: "dmt-panel",
			panelHead: "dmt-panel-head",
			panelTitle: "dmt-panel-title",
			close: "dmt-close",
			row: "dmt-row",
			rowLabel: "dmt-row-label",
			rowValue: "dmt-row-value",
			panelFoot: "dmt-panel-foot",
			modelBox: "dmt-model-box",
			modelName: "dmt-model-name",
			modelMeta: "dmt-model-meta",
			group: "dmt-group",
			usageBox: "dmt-usage-box",
			usageHead: "dmt-usage-head",
			usageLink: "dmt-usage-link",
			usageLine: "dmt-usage-line",
			usageValue: "dmt-usage-value",
			usageReal: "dmt-usage-real",
			usageDim: "dmt-usage-dim",
			usageBad: "dmt-usage-bad",
			usageEmpty: "dmt-usage-empty",
			pointsSample: "dmt-points-sample"
		};
		const RULES = `
.dmt-card {
  display: flex; flex-direction: column; gap: 14px;
  padding: 16px; border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1, #ffffff);
  border: 1px solid var(--dsw-alias-border-l2, #e5e5e5);
  color: var(--dsw-alias-label-primary, #1f1f1f);
  font-size: 13px; line-height: 1.5;
}
.dmt-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.dmt-head-actions { display: flex; align-items: center; gap: 8px; flex: none; }
.dmt-title { font-size: 15px; font-weight: 600; color: var(--dsw-alias-label-primary, #1f1f1f); }
.dmt-sub { font-size: 12px; color: var(--dsw-alias-label-tertiary, #8c8c8c); margin-top: 2px; }
.dmt-state { font-size: 12px; padding: 2px 8px; border-radius: 999px; white-space: nowrap; }
.dmt-state-ok {
  color: var(--dsw-alias-state-success-primary, #128a4a);
  background: var(--dsw-alias-state-success-subtle, #e8f7ee);
}
.dmt-state-bad {
  color: var(--dsw-alias-state-warn-label, #a85b00);
  background: var(--dsw-alias-bg-layer-3, #f0f0f0);
}
.dmt-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 8px; }
.dmt-cell { padding: 8px 10px; border-radius: 8px; background: var(--dsw-alias-bg-layer-2, #f5f5f5); }
.dmt-cell-label { font-size: 12px; color: var(--dsw-alias-label-tertiary, #8c8c8c); }
.dmt-cell-value { font-size: 13px; font-weight: 600; margin-top: 2px; color: var(--dsw-alias-label-primary, #1f1f1f); }
.dmt-section { display: flex; flex-direction: column; gap: 8px; }
.dmt-section-head { display: flex; align-items: baseline; justify-content: space-between; color: var(--dsw-alias-label-primary, #1f1f1f); }
.dmt-section-head > span:first-child { font-weight: 600; }
.dmt-count { font-size: 12px; color: var(--dsw-alias-label-tertiary, #8c8c8c); }
.dmt-checkin {
  display: flex; align-items: center; gap: 10px;
  padding: 8px 12px; border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, #f5f5f5);
  font-size: 12px;
}
.dmt-checkin-text { flex: 1; color: var(--dsw-alias-label-secondary, #5c5c5c); }
.dmt-checkin-button {
  height: 24px; padding: 0 10px; border-radius: 6px; cursor: pointer;
  border: 1px solid var(--dsw-alias-border-l2, #d9d9d9);
  background: var(--dsw-alias-bg-layer-1, #fff);
  color: var(--dsw-alias-label-primary, #1f1f1f);
  font-size: 12px;
}
.dmt-checkin-button:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, #f0f0f0); }
.dmt-checkin-button:disabled { opacity: .55; cursor: default; }
.dmt-tools { display: flex; flex-wrap: wrap; gap: 8px; }
.dmt-editor { display: flex; flex-direction: column; gap: 8px; }
.dmt-textarea {
  width: 100%; box-sizing: border-box; resize: vertical;
  padding: 8px 10px; border-radius: 6px; font-size: 12px; line-height: 1.5;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  border: 1px solid var(--dsw-alias-border-l2, #d9d9d9);
  background: var(--dsw-alias-bg-layer-2, #f5f5f5);
  color: var(--dsw-alias-label-primary, #1f1f1f);
}
.dmt-extra-tag {
  margin-left: 6px; padding: 0 5px; border-radius: 4px; font-size: 10px;
  color: var(--dsw-alias-label-secondary, #5c5c5c);
  background: var(--dsw-alias-bg-layer-3, #f0f0f0);
}
.dmt-hint { font-size: 12px; color: var(--dsw-alias-label-tertiary, #8c8c8c); }
.dmt-error { font-size: 12px; color: var(--dsw-alias-label-error, #c4314b); }
.dmt-loading { font-size: 12px; color: var(--dsw-alias-label-tertiary, #8c8c8c); }

.dmt-mask {
  position: fixed; inset: 0; z-index: 1000;
  display: flex; align-items: center; justify-content: center; padding: 40px 24px;
  background: rgba(0, 0, 0, .45);
}
.dmt-modal {
  display: flex; flex-direction: column; width: min(880px, 100%); max-height: 100%;
  border-radius: 10px; overflow: hidden;
  background: var(--dsw-alias-bg-layer-1, #ffffff);
  border: 1px solid var(--dsw-alias-border-l2, #e5e5e5);
  box-shadow: 0 16px 48px rgba(0, 0, 0, .4);
  color: var(--dsw-alias-label-primary, #1f1f1f);
  font-size: 12px;
}
.dmt-modal-head {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 12px 16px; border-bottom: 1px solid var(--dsw-alias-border-l2, #e5e5e5);
}
.dmt-modal-title { font-size: 14px; font-weight: 600; }
.dmt-modal-summary { font-size: 12px; color: var(--dsw-alias-label-tertiary, #8c8c8c); }
.dmt-modal-body { padding: 12px 16px 16px; overflow: auto; }

.dmt-badge-root { position: relative; display: inline-flex; }
.dmt-badge-button {
  display: inline-flex; align-items: center; justify-content: center;
  height: 24px; width: 24px; padding: 0; border-radius: 5px; cursor: pointer;
  border: none;
  background: transparent; color: var(--dsw-alias-label-secondary, #5c5c5c);
  font-size: 12px;
}
.dmt-badge-button:hover { background: var(--dsw-alias-interactive-bg-hover, #f5f5f5); }
.dmt-badge-button-open {
  background: var(--dsw-alias-bg-layer-3, #f0f0f0);
  color: var(--dsw-alias-label-primary, #1f1f1f);
}
.dmt-badge-button:disabled { opacity: .5; cursor: default; }
.dmt-panel {
  position: absolute; bottom: calc(100% + 8px); right: 0; z-index: 40;
  width: 300px; padding: 12px; border-radius: 10px;
  background: var(--dsw-alias-bg-layer-2, #ffffff);
  border: 1px solid var(--dsw-alias-border-l2, #e5e5e5);
  box-shadow: 0 8px 24px rgba(0,0,0,.28);
  color: var(--dsw-alias-label-primary, #1f1f1f);
  font-size: 12px; line-height: 1.5;
}
.dmt-panel-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
.dmt-panel-title { font-size: 13px; font-weight: 600; color: var(--dsw-alias-label-primary, #1f1f1f); }
.dmt-close {
  border: none; background: transparent; cursor: pointer; padding: 2px 4px; border-radius: 4px;
  color: var(--dsw-alias-label-tertiary, #8c8c8c); font-size: 14px; line-height: 1;
}
.dmt-close:hover { background: var(--dsw-alias-interactive-bg-hover, #f5f5f5); }
.dmt-row { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; padding: 3px 0; }
.dmt-row-label { color: var(--dsw-alias-label-tertiary, #8c8c8c); }
.dmt-row-value { font-weight: 600; text-align: right; word-break: break-all; color: var(--dsw-alias-label-primary, #1f1f1f); }
.dmt-model-box {
  margin-top: 8px; padding: 8px 10px; border-radius: 8px;
  background: var(--dsw-alias-bg-layer-3, #f5f5f5);
}
.dmt-model-name { font-weight: 600; color: var(--dsw-alias-label-primary, #1f1f1f); }
.dmt-model-meta { font-size: 11px; color: var(--dsw-alias-label-tertiary, #8c8c8c); margin-top: 2px; }
.dmt-panel-foot { margin-top: 8px; font-size: 11px; color: var(--dsw-alias-label-tertiary, #8c8c8c); }

.dmt-group { display: flex; flex-direction: column; }
.dmt-usage-box {
  margin-top: 8px; padding: 8px 10px; border-radius: 8px;
  background: var(--dsw-alias-bg-layer-3, #f5f5f5);
}
.dmt-usage-head {
  display: flex; align-items: baseline; justify-content: space-between;
  font-size: 11px; font-weight: 600; color: var(--dsw-alias-label-secondary, #5c5c5c);
  margin-bottom: 4px;
}
.dmt-usage-link {
  border: none; background: transparent; cursor: pointer; padding: 0;
  font-size: 11px; color: var(--dsw-alias-brand-primary, #1677ff);
}
.dmt-usage-link:hover { text-decoration: underline; }
.dmt-usage-line {
  display: flex; align-items: baseline; justify-content: space-between; gap: 8px;
  padding: 2px 0; font-size: 11px;
}
.dmt-usage-value { font-weight: 600; color: var(--dsw-alias-label-primary, #1f1f1f); }
.dmt-usage-real {
  font-weight: 600; color: var(--dsw-alias-label-primary, #1f1f1f);
  min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.dmt-usage-dim { font-weight: 400; color: var(--dsw-alias-label-tertiary, #8c8c8c); }
.dmt-usage-bad { font-weight: 400; color: var(--dsw-alias-label-error, #c4314b); }
.dmt-usage-empty { margin: 0; font-size: 11px; color: var(--dsw-alias-label-tertiary, #8c8c8c); }
.dmt-points-sample {
  padding: 3px 8px; font-size: 11px; border-radius: 6px; cursor: pointer;
  border: 1px solid var(--dsw-alias-border-l2, #e5e5e5);
  background: transparent; color: var(--dsw-alias-label-primary, #1f1f1f);
}
.dmt-points-sample:disabled { opacity: .5; cursor: default; }
`;
		let injected = false;
		/** 注入一次样式；重复调用无副作用。 */
		function ensureStyles() {
			if (injected) return;
			if (typeof document === "undefined") return;
			if (document.getElementById(STYLE_ID) !== null) {
				injected = true;
				return;
			}
			const element = document.createElement("style");
			element.id = STYLE_ID;
			element.textContent = RULES;
			document.head.appendChild(element);
			injected = true;
		}
		//#endregion
		//#region src/client/UsageModal.tsx
		const createPortal$1 = require("react-dom").createPortal;
		const LABEL_PRIMARY = "var(--dsw-alias-label-primary, #1f1f1f)";
		const LABEL_SECONDARY = "var(--dsw-alias-label-secondary, #5c5c5c)";
		const LABEL_TERTIARY = "var(--dsw-alias-label-tertiary, #8c8c8c)";
		const BORDER = "var(--dsw-alias-border-l2, #e5e5e5)";
		const BG2 = "var(--dsw-alias-bg-layer-2, #f5f5f5)";
		const BRAND = "var(--dsw-alias-brand-primary, #1677ff)";
		const SUCCESS = "var(--dsw-alias-state-success-primary, #128a4a)";
		const DANGER = "var(--dsw-alias-label-error, #c4314b)";
		/** 缓存占比条的三段颜色。顺序固定：缓存命中 → 新输入 → 输出。 */
		const SEGMENT = {
			cache: SUCCESS,
			input: BRAND,
			output: "var(--dsw-alias-state-warn-label, #a85b00)"
		};
		/** 一格概览指标。 */
		function Stat({ label, value, hint }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				style: {
					padding: "8px 10px",
					borderRadius: "8px",
					background: BG2
				},
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						style: {
							fontSize: "11px",
							color: LABEL_TERTIARY
						},
						children: label
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						style: {
							fontSize: "15px",
							fontWeight: 600,
							marginTop: "2px",
							color: LABEL_PRIMARY
						},
						children: value
					}),
					hint === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						style: {
							fontSize: "11px",
							color: LABEL_TERTIARY
						},
						children: hint
					})
				]
			});
		}
		/**
		* 缓存占比条。
		*
		* 分母是 prompt 侧总量 + 输出：缓存命中的 token 也是 prompt 的一部分，
		* 只按「新输入」画会把命中的部分凭空丢掉。
		*/
		function CacheBar({ usage }) {
			const stat = usage.today;
			if (stat === void 0 || stat.requests === 0) return null;
			const cache = stat.cacheReadTokens ?? 0;
			const input = stat.inputTokens;
			const output = stat.outputTokens;
			const total = cache + input + output;
			if (total <= 0) return null;
			const share = (value) => value / total * 100;
			const parts = [
				{
					key: "cache",
					label: "缓存命中",
					value: cache,
					color: SEGMENT.cache
				},
				{
					key: "input",
					label: "新输入",
					value: input,
					color: SEGMENT.input
				},
				{
					key: "output",
					label: "输出",
					value: output,
					color: SEGMENT.output
				}
			].filter((part) => part.value > 0);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				style: {
					display: "flex",
					height: "10px",
					borderRadius: "5px",
					overflow: "hidden",
					background: BG2
				},
				children: parts.map((part) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					title: `${part.label} ${formatTokens(part.value)}`,
					style: {
						width: `${share(part.value)}%`,
						background: part.color
					}
				}, part.key))
			}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				style: {
					display: "flex",
					gap: "14px",
					marginTop: "6px",
					fontSize: "11px",
					color: LABEL_SECONDARY
				},
				children: parts.map((part) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", { children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { style: {
						display: "inline-block",
						width: "7px",
						height: "7px",
						borderRadius: "2px",
						background: part.color,
						marginRight: "4px"
					} }),
					part.label,
					" ",
					formatTokens(part.value),
					part.key === "cache" ? `（${formatPercent(stat.cacheHitRatio)}）` : ""
				] }, part.key))
			})] });
		}
		/**
		* 首字延迟折线（最近若干次）。
		*
		* 用柱状而不是折线：请求之间时间间隔不均匀，折线会暗示「中间是连续变化的」。
		* 失败的请求画成底部一条红柱 —— 它们没有首字，但不能从图上消失。
		*/
		function TtftChart({ entries }) {
			const points = [...entries].reverse();
			if (points.length === 0) return null;
			const values = points.map((entry) => entry.ttftMs ?? 0);
			const peak = Math.max(...values, 1);
			const failed = points.map((entry) => entry.ok !== true);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				style: {
					display: "flex",
					alignItems: "flex-end",
					gap: "3px",
					height: "56px"
				},
				children: points.map((entry, index) => {
					const height = entry.ok === true && entry.ttftMs !== void 0 ? Math.max(2, Math.round(entry.ttftMs / peak * 52)) : 4;
					return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						title: `${formatStamp(entry.at)} · ${entry.model} · ${entry.ok === true ? formatMs(entry.ttftMs) : "失败"}`,
						style: {
							flex: 1,
							minWidth: "3px",
							height: `${height}px`,
							borderRadius: "2px",
							background: failed[index] ? DANGER : BRAND,
							opacity: failed[index] ? .7 : .85
						}
					}, `${entry.at}:${index}`);
				})
			}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				style: {
					display: "flex",
					justifyContent: "space-between",
					fontSize: "11px",
					color: LABEL_TERTIARY,
					marginTop: "4px"
				},
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: "最早" }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", { children: ["峰值 ", formatMs(peak)] }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: "最近" })
				]
			})] });
		}
		/** 最近 7 天 token 柱状。 */
		function DailyChart({ usage }) {
			const days = usage.days ?? [];
			if (days.length === 0) return null;
			const peak = Math.max(...days.map((day) => day.totalTokens), 1);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				style: {
					display: "flex",
					alignItems: "flex-end",
					gap: "8px",
					height: "64px"
				},
				children: days.map((day) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					style: {
						flex: 1,
						display: "flex",
						flexDirection: "column",
						alignItems: "center",
						gap: "4px",
						height: "100%",
						justifyContent: "flex-end"
					},
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						title: `${day.date} · ${day.requests} 次 · ${formatTokens(day.totalTokens)} tokens · 首字中位 ${formatMs(day.medianTtftMs)}`,
						style: {
							width: "100%",
							height: `${Math.max(2, Math.round(day.totalTokens / peak * 44))}px`,
							borderRadius: "3px 3px 0 0",
							background: day.errors > 0 && day.ok === 0 ? DANGER : BRAND,
							opacity: .8
						}
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						style: {
							fontSize: "10px",
							color: LABEL_TERTIARY
						},
						children: shortDay(day.date)
					})]
				}, day.date))
			});
		}
		const CELL_GRID = "76px minmax(120px, 1.2fr) minmax(130px, 1.2fr) 66px 66px 62px 62px 56px";
		/** 最近请求明细表。 */
		function RecentTable({ entries }) {
			if (entries.length === 0) return null;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				style: {
					border: `1px solid ${BORDER}`,
					borderRadius: "8px",
					overflow: "hidden"
				},
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					style: {
						display: "grid",
						gridTemplateColumns: CELL_GRID,
						gap: "10px",
						padding: "7px 12px",
						fontSize: "11px",
						fontWeight: 600,
						color: LABEL_SECONDARY,
						background: BG2,
						borderBottom: `1px solid ${BORDER}`
					},
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: "时间" }),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: "入口" }),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: "实际模型" }),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: "首字" }),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: "耗时" }),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: "输入" }),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: "输出" }),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: "缓存" })
					]
				}), entries.map((entry, index) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					style: {
						display: "grid",
						gridTemplateColumns: CELL_GRID,
						gap: "10px",
						alignItems: "center",
						padding: "6px 12px",
						fontSize: "11px",
						borderBottom: index === entries.length - 1 ? "none" : `1px solid ${BORDER}`
					},
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							style: {
								color: LABEL_SECONDARY,
								whiteSpace: "nowrap"
							},
							title: formatStamp(entry.at),
							children: formatStamp(entry.at).slice(5)
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							style: {
								overflow: "hidden",
								textOverflow: "ellipsis",
								whiteSpace: "nowrap",
								color: LABEL_PRIMARY
							},
							title: entry.model,
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", {
								style: { fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" },
								children: entry.model || "-"
							}), entry.ok === true ? null : entry.cancelled === true ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								style: {
									color: LABEL_TERTIARY,
									marginLeft: "6px"
								},
								children: "已停止"
							}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								style: {
									color: DANGER,
									marginLeft: "6px"
								},
								children: "失败"
							})]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							style: {
								overflow: "hidden",
								textOverflow: "ellipsis",
								whiteSpace: "nowrap",
								color: entry.realModel === void 0 ? LABEL_TERTIARY : LABEL_SECONDARY
							},
							title: entry.realModel === void 0 ? "这条没有记录到上游响应头" : `${entry.realModel}${entry.realModelName === void 0 || entry.realModelName === "" ? "" : `（${entry.realModelName}）`}`,
							children: entry.realModel === void 0 ? "—" : entry.realModelName !== void 0 && entry.realModelName !== "" ? entry.realModelName : entry.realModel
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							style: { color: entry.ok === true ? LABEL_SECONDARY : DANGER },
							children: entry.ok === true ? formatMs(entry.ttftMs) : "—"
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							style: { color: LABEL_SECONDARY },
							children: formatMs(entry.totalMs)
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							style: { color: LABEL_SECONDARY },
							children: formatTokens(entry.inputTokens)
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							style: { color: LABEL_SECONDARY },
							children: formatTokens(entry.outputTokens)
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							style: { color: LABEL_SECONDARY },
							children: formatTokens(entry.cacheReadTokens)
						})
					]
				}, `${entry.at}:${index}`))]
			});
		}
		/**
		* 每日积分消耗（推算）。
		*
		* 上游没有按次积分账单（`quota_overview` 只给每个包的累计已用），这里的数字是
		* 「相邻两次余额采样的差值」。所以标题写「推算」，底部把偏差来源讲清楚，
		* 不当精确账目展示。
		*
		* 放在用量弹窗而不是「积分明细」：那张表是各积分包的到期时间，而「今天花了多少」
		* 属于用量视角，两者放一起会被当成同一件事。
		*/
		function PointsChart() {
			const [points, setPoints] = (0, react.useState)(void 0);
			const [sampling, setSampling] = (0, react.useState)(false);
			const [error, setError] = (0, react.useState)(void 0);
			(0, react.useEffect)(() => {
				const controller = new AbortController();
				fetchPoints(controller.signal).then((value) => {
					if (!controller.signal.aborted) setPoints(value);
				}).catch((failure) => {
					if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : String(failure));
				});
				return () => controller.abort();
			}, []);
			const runSample = async () => {
				setSampling(true);
				setError(void 0);
				try {
					await samplePoints();
					setPoints(await fetchPoints());
				} catch (failure) {
					setError(failure instanceof Error ? failure.message : String(failure));
				} finally {
					setSampling(false);
				}
			};
			if (points !== void 0 && points.enabled !== true) return null;
			const days = points?.days ?? [];
			const peak = Math.max(1, ...days.map((day) => day.spent));
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [
				/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					style: {
						display: "flex",
						alignItems: "center",
						justifyContent: "space-between",
						marginBottom: "6px"
					},
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						style: {
							fontSize: "12px",
							fontWeight: 600,
							color: LABEL_PRIMARY
						},
						children: "每日积分消耗（推算）"
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
						type: "button",
						className: CSS.pointsSample,
						disabled: sampling,
						onClick: () => void runSample(),
						children: sampling === true ? "采样中…" : "立即采样"
					})]
				}),
				error === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
					style: {
						margin: "0 0 6px",
						fontSize: "11px",
						color: DANGER
					},
					children: error
				}),
				points === void 0 && error === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
					style: {
						margin: 0,
						fontSize: "11px",
						color: LABEL_TERTIARY
					},
					children: "读取中…"
				}) : null,
				points === void 0 ? null : days.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
					style: {
						margin: 0,
						fontSize: "11px",
						color: LABEL_TERTIARY
					},
					children: "还没有采样记录。发一条消息，或点「立即采样」建立基准。"
				}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						style: {
							display: "flex",
							alignItems: "flex-end",
							gap: "8px",
							height: "64px"
						},
						children: days.map((day) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							style: {
								flex: 1,
								display: "flex",
								flexDirection: "column",
								alignItems: "center",
								justifyContent: "flex-end",
								gap: "2px",
								height: "100%"
							},
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									style: {
										fontSize: "9px",
										color: LABEL_TERTIARY
									},
									children: day.spent > 0 ? day.spent : ""
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									title: `${day.date} · 消耗 ${day.spent} · 获得 ${day.gained}${day.expired > 0 ? ` · 过期 ${day.expired}` : ""} · 采样 ${day.samples} 次`,
									style: {
										width: "100%",
										height: `${Math.max(2, Math.round(day.spent / peak * 40))}px`,
										borderRadius: "3px 3px 0 0",
										background: BRAND,
										opacity: .8
									}
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									style: {
										fontSize: "10px",
										color: LABEL_TERTIARY
									},
									children: shortDay(day.date)
								})
							]
						}, day.date))
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						style: {
							margin: "6px 0 0",
							fontSize: "11px",
							color: LABEL_SECONDARY
						},
						children: points.window === void 0 ? null : `近 7 天合计：消耗 ${formatPoints(points.window.spent)} · 获得 ${formatPoints(points.window.gained)}` + (points.window.expired > 0 ? ` · 过期 ${formatPoints(points.window.expired)}` : "")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
						style: {
							margin: "2px 0 0",
							fontSize: "10px",
							color: LABEL_TERTIARY
						},
						children: ["上游只给余额、没有按次账单，这里是相邻两次余额采样的差值：间隔内的消耗算在后一次， 并发请求无法拆分，积分包到期单独记为「过期」不计消耗。", points.current === void 0 ? "" : ` 最近采样 ${formatStamp(points.current.at)}。`]
					})
				] })
			] });
		}
		function UsageModal({ onClose }) {
			const [usage, setUsage] = (0, react.useState)(void 0);
			const [error, setError] = (0, react.useState)(void 0);
			(0, react.useEffect)(() => {
				ensureStyles();
			}, []);
			(0, react.useEffect)(() => {
				const controller = new AbortController();
				(async () => {
					try {
						const value = await fetchUsage(controller.signal);
						if (controller.signal.aborted) return;
						setUsage(value);
					} catch (failure) {
						if (controller.signal.aborted) return;
						setError(failure instanceof Error ? failure.message : String(failure));
					}
				})();
				return () => {
					controller.abort();
				};
			}, []);
			(0, react.useEffect)(() => {
				const onKeyDown = (event) => {
					if (event.key === "Escape") onClose();
				};
				document.addEventListener("keydown", onKeyDown);
				const previous = document.body.style.overflow;
				document.body.style.overflow = "hidden";
				return () => {
					document.removeEventListener("keydown", onKeyDown);
					document.body.style.overflow = previous;
				};
			}, [onClose]);
			const today = usage?.today;
			const empty = today === void 0 || today.requests === 0;
			return createPortal$1(/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				className: CSS.mask,
				role: "presentation",
				onMouseDown: (event) => {
					if (event.target === event.currentTarget) onClose();
				},
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: CSS.modal,
					role: "dialog",
					"aria-modal": "true",
					"aria-label": "用量",
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: CSS.modalHead,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: CSS.modalTitle,
							children: "用量与延迟"
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: CSS.modalSummary,
							children: "只统计本机经 dsh-dumate-connect 发出的请求 · 保留 7 天 · 不上传"
						})] }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: CSS.close,
							"aria-label": "关闭",
							onClick: onClose,
							children: "✕"
						})]
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: CSS.modalBody,
						children: [
							error !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: CSS.error,
								children: error
							}) : null,
							usage === void 0 && error === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: CSS.loading,
								children: "读取中…"
							}) : null,
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								style: { marginBottom: "14px" },
								children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(PointsChart, {})
							}),
							usage?.enabled === false ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: CSS.hint,
								children: "宿主没有提供用量账本（插件版本过旧）。"
							}) : null,
							usage !== void 0 && usage.enabled !== false && empty ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: CSS.hint,
								children: "还没有记录：用搭子模型发一条消息后再打开这里。"
							}) : null,
							usage !== void 0 && today !== void 0 && !empty ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								style: {
									display: "flex",
									flexDirection: "column",
									gap: "14px"
								},
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										style: {
											fontSize: "12px",
											fontWeight: 600,
											color: LABEL_PRIMARY,
											marginBottom: "6px"
										},
										children: "今日"
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										style: {
											display: "grid",
											gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))",
											gap: "8px"
										},
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Stat, {
												label: "请求",
												value: String(today.requests),
												hint: [today.errors > 0 ? `${today.errors} 次失败` : "全部成功", today.cancelled === void 0 ? null : `${today.cancelled} 次已停止`].filter(Boolean).join(" · ")
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Stat, {
												label: "首字延迟",
												value: formatMs(today.medianTtftMs),
												hint: today.avgTtftMs === void 0 ? void 0 : `平均 ${formatMs(today.avgTtftMs)}`
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Stat, {
												label: "缓存命中",
												value: formatPercent(today.cacheHitRatio),
												hint: today.cacheReadTokens === void 0 ? "无缓存命中" : `${formatTokens(today.cacheReadTokens)} tokens`
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Stat, {
												label: "Token",
												value: formatTokens(today.totalTokens),
												hint: `入 ${formatTokens(today.inputTokens)} · 出 ${formatTokens(today.outputTokens)}`
											})
										]
									})] }),
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										style: {
											fontSize: "12px",
											fontWeight: 600,
											color: LABEL_PRIMARY,
											marginBottom: "6px"
										},
										children: "今日 token 构成"
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(CacheBar, { usage })] }),
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										style: {
											fontSize: "12px",
											fontWeight: 600,
											color: LABEL_PRIMARY,
											marginBottom: "6px"
										},
										children: "最近请求的首字延迟"
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(TtftChart, { entries: usage.recent ?? [] })] }),
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										style: {
											fontSize: "12px",
											fontWeight: 600,
											color: LABEL_PRIMARY,
											marginBottom: "6px"
										},
										children: "最近 7 天 token 用量"
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(DailyChart, { usage })] }),
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										style: {
											fontSize: "12px",
											fontWeight: 600,
											color: LABEL_PRIMARY,
											marginBottom: "6px"
										},
										children: "最近请求"
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(RecentTable, { entries: usage.recent ?? [] })] })
								]
							}) : null
						]
					})]
				})
			}), document.body);
		}
		//#endregion
		//#region src/client/DumateCard.tsx
		const createPortal = require("react-dom").createPortal;
		/** 表格列宽：id / 名称 / 上下文 / 输出 / 能力 / 启用。 */
		const GRID = "minmax(170px, 1.3fr) minmax(120px, 1fr) 76px 76px 96px 52px";
		const ELLIPSIS = {
			overflow: "hidden",
			textOverflow: "ellipsis",
			whiteSpace: "nowrap"
		};
		const MONO = {
			fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
			fontSize: "11px"
		};
		/** 与 styles.ts 同名的主题变量，表格用内联样式所以在这里取一次。 */
		const CSS_VAR = {
			labelPrimary: "var(--dsw-alias-label-primary, #1f1f1f)",
			labelSecondary: "var(--dsw-alias-label-secondary, #5c5c5c)",
			border: "var(--dsw-alias-border-l2, #e5e5e5)",
			bgLayer2: "var(--dsw-alias-bg-layer-2, #f5f5f5)",
			brand: "var(--dsw-alias-brand-primary, #1677ff)",
			danger: "var(--dsw-alias-label-error, #c4314b)"
		};
		/** 积分包明细表的四列：来源 / 获取时间 / 剩余 / 到期。 */
		const PACK_GRID = "minmax(200px, 1.6fr) minmax(150px, 1fr) minmax(140px, 1fr) minmax(220px, 1.4fr)";
		/**
		* 积分包明细表。
		*
		* ## 为什么按包逐行列，而不是只显示一个「最近到期」
		*
		* 一个账号同时挂着订阅包与多个赠送包，到期时间各不相同（实测订阅 12-15、
		* 每日赠送次日 00:00、签到奖励 12-15~12-22 各一天）。只显示其中一个日期会让
		* 用户误判「全部积分哪天清零」，而实际是分批过期。
		*
		* ## 为什么要「获取时间」这一列
		*
		* 签到奖励是有时效的赠品（一笔 500 分、到期日逐日递增），只看「到期」无法区分
		* 「哪天签到得来的」；两列并排就能看出每笔的存活期是一天还是一周。
		*/ function PackTable({ packs }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				style: {
					border: `1px solid ${CSS_VAR.border}`,
					borderRadius: "8px",
					overflow: "hidden"
				},
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					style: {
						display: "grid",
						gridTemplateColumns: PACK_GRID,
						gap: "12px",
						padding: "8px 14px",
						fontSize: "12px",
						fontWeight: 600,
						color: CSS_VAR.labelSecondary,
						borderBottom: `1px solid ${CSS_VAR.border}`,
						background: CSS_VAR.bgLayer2,
						position: "sticky",
						top: 0,
						zIndex: 1
					},
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: "来源" }),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: "获取时间" }),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: "剩余" }),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: "到期" })
					]
				}), packs.map((pack, index) => {
					const left = formatRemaining(pack.expireAt);
					const urgent = left !== void 0 && (left === "已过期" || left.includes("小时") || left.includes("分钟"));
					return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						style: {
							display: "grid",
							gridTemplateColumns: PACK_GRID,
							gap: "12px",
							padding: "7px 14px",
							fontSize: "12px",
							alignItems: "center",
							borderBottom: index === packs.length - 1 ? "none" : `1px solid ${CSS_VAR.border}`,
							opacity: pack.status !== "" && pack.status !== "active" ? .5 : 1
						},
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
								style: {
									...ELLIPSIS,
									color: CSS_VAR.labelPrimary
								},
								children: [packSourceLabel(pack.source), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: CSS.tag,
									children: pack.packageType || pack.kind
								})]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								style: { color: CSS_VAR.labelSecondary },
								children: formatStamp(pack.startAt)
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
								style: { color: CSS_VAR.labelPrimary },
								children: [
									formatPoints(pack.remain),
									" / ",
									formatPoints(pack.total)
								]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
								style: { color: urgent ? CSS_VAR.danger : CSS_VAR.labelSecondary },
								children: [formatStamp(pack.expireAt), left === void 0 ? null : `　(${left})`]
							})
						]
					}, `${pack.kind}:${pack.packageType}:${pack.source}:${pack.expireAt ?? index}:${index}`);
				})]
			});
		}
		/**
		* 积分明细弹窗。
		*
		* 明细有 21 个包起步（每天签到各一笔），铺在设置卡片里会把整页拉长到要滚屏，
		* 而日常真正要看的只有「还剩多少」这一行 —— 所以明细收进弹窗，卡片上只留余额与入口。
		*
		* Esc 与点遮罩都能关；打开时锁 body 滚动，避免背景跟着滚。
		*/
		function PacksModal({ packs, balance, onClose }) {
			(0, react.useEffect)(() => {
				const onKeyDown = (event) => {
					if (event.key === "Escape") onClose();
				};
				document.addEventListener("keydown", onKeyDown);
				const previous = document.body.style.overflow;
				document.body.style.overflow = "hidden";
				return () => {
					document.removeEventListener("keydown", onKeyDown);
					document.body.style.overflow = previous;
				};
			}, [onClose]);
			const sorted = [...packs].sort((a, b) => (a.expireAt ?? Infinity) - (b.expireAt ?? Infinity));
			return createPortal(/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				className: CSS.mask,
				role: "presentation",
				onMouseDown: (event) => {
					if (event.target === event.currentTarget) onClose();
				},
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: CSS.modal,
					role: "dialog",
					"aria-modal": "true",
					"aria-label": "积分明细",
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: CSS.modalHead,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: CSS.modalTitle,
							children: "积分明细"
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: CSS.modalSummary,
							children: balance === void 0 ? `${sorted.length} 个包` : `剩余 ${balance} · ${sorted.length} 个包`
						})] }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: CSS.close,
							"aria-label": "关闭",
							onClick: onClose,
							children: "✕"
						})]
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: CSS.modalBody,
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(PackTable, { packs: sorted })
					})]
				})
			}), document.body);
		}
		function DumateCard() {
			const [status, setStatus] = (0, react.useState)(void 0);
			const [error, setError] = (0, react.useState)(void 0);
			const [busyId, setBusyId] = (0, react.useState)(void 0);
			const [busyCheckIn, setBusyCheckIn] = (0, react.useState)(false);
			const [cookieOpen, setCookieOpen] = (0, react.useState)(false);
			const [cookieText, setCookieText] = (0, react.useState)("");
			const [saving, setSaving] = (0, react.useState)(false);
			const [packsOpen, setPacksOpen] = (0, react.useState)(false);
			const [usageOpen, setUsageOpen] = (0, react.useState)(false);
			const [refreshing, setRefreshing] = (0, react.useState)(false);
			(0, react.useEffect)(() => {
				ensureStyles();
			}, []);
			const load = (0, react.useCallback)(async (signal, fresh = false) => {
				try {
					const value = await fetchStatus(signal, { fresh });
					if (signal?.aborted === true) return;
					setStatus(value);
					setError(void 0);
				} catch (failure) {
					if (signal?.aborted === true) return;
					setError(failure instanceof Error ? failure.message : String(failure));
				}
			}, []);
			(0, react.useEffect)(() => {
				const controller = new AbortController();
				load(controller.signal);
				return () => {
					controller.abort();
				};
			}, [load]);
			const run = (0, react.useCallback)(async (key, action, after) => {
				setError(void 0);
				setBusyId(key);
				try {
					await action();
					after?.();
					await load(void 0, true);
				} catch (failure) {
					setError(failure instanceof Error ? failure.message : String(failure));
				} finally {
					setBusyId(void 0);
				}
			}, [load]);
			const checkIn = status?.checkIn;
			const checkedToday = checkIn?.claimedToday === true;
			const signedIn = status?.signedIn === true;
			const models = status?.models ?? [];
			const pending = busyId !== void 0;
			const checkInNow = async () => {
				setBusyCheckIn(true);
				setError(void 0);
				try {
					await claimCheckIn();
					await load(void 0, true);
				} catch (failure) {
					setError(failure instanceof Error ? failure.message : String(failure));
				} finally {
					setBusyCheckIn(false);
				}
			};
			const saveCookie = async () => {
				setSaving(true);
				setError(void 0);
				try {
					await saveCredential(cookieText);
					setCookieText("");
					setCookieOpen(false);
					await load(void 0, true);
				} catch (failure) {
					setError(failure instanceof Error ? failure.message : String(failure));
				} finally {
					setSaving(false);
				}
			};
			/** 让宿主模型选择器重读一次清单。清单固定，这一步不访问上游。 */
			const runRefreshModels = async () => {
				setRefreshing(true);
				setError(void 0);
				try {
					await refreshModels();
					await load(void 0, true);
				} catch (failure) {
					setError(failure instanceof Error ? failure.message : String(failure));
				} finally {
					setRefreshing(false);
				}
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: CSS.card,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: CSS.head,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: CSS.title,
							children: "百度搭子 DuMate"
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: CSS.sub,
							children: "官方路由（Auto / L1 / L2）· 实际模型见下方 · 计费按搭子积分"
						})] }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: CSS.headActions,
							children: [
								status?.packs === void 0 || status.packs.length === 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: CSS.checkinButton,
									onClick: () => setPacksOpen(true),
									title: "积分分池明细：每个包的来源、剩余与到期",
									children: `积分明细 ${status.packs.length}`
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: CSS.checkinButton,
									onClick: () => setUsageOpen(true),
									title: "首字延迟、缓存占比与本地用量账本",
									children: "用量"
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: CSS.checkinButton,
									"aria-label": "刷新状态",
									title: "刷新状态（跳过 30 秒缓存）",
									onClick: () => void load(void 0, true),
									children: "↻"
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: `${CSS.state} ${signedIn ? CSS.stateOk : CSS.stateBad}`,
									children: status === void 0 ? "读取中" : signedIn ? "已登录" : "未登录"
								})
							]
						})]
					}),
					status === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: CSS.loading,
						children: "正在读取登录态与积分…"
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: CSS.grid,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: CSS.cell,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: CSS.cellLabel,
									children: "账号"
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: CSS.cellValue,
									children: status.account?.name ?? "-"
								})]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: CSS.cell,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: CSS.cellLabel,
									children: "订阅"
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: CSS.cellValue,
									children: status.subscribed === true ? "已开通" : "-"
								})]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: CSS.cell,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: CSS.cellLabel,
									children: "剩余积分"
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: CSS.cellValue,
									children: status.points === void 0 ? "-" : `${formatPoints(status.points.balance)} / ${formatPoints(status.points.total)}`
								})]
							})
						]
					}),
					packsOpen && status?.packs !== void 0 && status.packs.length > 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(PacksModal, {
						packs: status.packs,
						balance: status.points === void 0 ? void 0 : formatPoints(status.points.balance),
						onClose: () => setPacksOpen(false)
					}) : null,
					usageOpen ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(UsageModal, { onClose: () => setUsageOpen(false) }) : null,
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: CSS.checkin,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: "每日签到" }),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: CSS.checkinText,
								children: checkIn === void 0 ? "—" : `累计 ${checkIn.days} 天 · ${formatPoints(checkIn.points)} 积分${checkedToday ? " · 今日已领" : ""}`
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: CSS.checkinButton,
								disabled: !signedIn || busyCheckIn || checkedToday,
								onClick: () => void checkInNow(),
								children: checkedToday ? "今日已领取" : busyCheckIn ? "领取中…" : "领取"
							})
						]
					}),
					error !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: CSS.error,
						children: error
					}) : null,
					status?.error !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: CSS.error,
						children: status.error
					}) : null,
					signedIn === false && status?.error !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: CSS.hint,
						children: "登录态失效或未登录：点下面「更换 Cookie」，粘贴 console.bce.baidu.com 请求头里的 Cookie 即可，不用重启。"
					}) : null,
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: CSS.section,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: CSS.sectionHead,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: "模型" }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
									className: CSS.count,
									children: [
										status?.enabledCount ?? 0,
										" / ",
										status?.totalModelCount ?? 0,
										" 启用"
									]
								})]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: CSS.tools,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: CSS.checkinButton,
									disabled: refreshing || !signedIn,
									onClick: () => void runRefreshModels(),
									title: "模型列表固定为三个官方路由入口；此按钮让宿主模型选择器重读一次",
									children: refreshing ? "刷新中…" : "刷新模型列表"
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: CSS.hint,
									children: "入口名 ≠ 实际模型：网关按路由在内部挑模型，结果在响应头里，见下方「最近一次实际模型」。"
								})]
							}),
							status?.realModel === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
								className: CSS.hint,
								children: [
									"最近一次实际模型：",
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("strong", { children: status.realModel.name !== "" ? status.realModel.name : status.realModel.id }),
									status.realModel.name !== "" ? `（${status.realModel.id}）` : "",
									` ← 请求入口 ${status.realModel.requested}`,
									status.realModel.remainingTokens === void 0 ? "" : ` · 剩余额度 ${(status.realModel.remainingTokens / 1e6).toFixed(1)}M tokens`
								]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								style: {
									border: `1px solid ${CSS_VAR.border}`,
									borderRadius: "8px",
									overflow: "hidden"
								},
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									style: {
										display: "grid",
										gridTemplateColumns: GRID,
										gap: "12px",
										padding: "8px 14px",
										fontSize: "12px",
										fontWeight: 600,
										color: CSS_VAR.labelSecondary,
										borderBottom: `1px solid ${CSS_VAR.border}`,
										background: CSS_VAR.bgLayer2
									},
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: "模型 id" }),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: "名称" }),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: "上下文" }),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: "输出" }),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: "能力" }),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											style: { textAlign: "center" },
											children: "启用"
										})
									]
								}), models.map((model, index) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									style: {
										display: "grid",
										gridTemplateColumns: GRID,
										gap: "12px",
										padding: "7px 14px",
										fontSize: "12px",
										borderBottom: index === models.length - 1 ? "none" : `1px solid ${CSS_VAR.border}`,
										alignItems: "center",
										opacity: model.disabled ? .45 : 1
									},
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", {
											style: {
												...MONO,
												...ELLIPSIS,
												color: CSS_VAR.labelPrimary
											},
											title: model.id,
											children: model.id
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											style: {
												...ELLIPSIS,
												color: CSS_VAR.labelPrimary
											},
											title: model.name,
											children: model.name
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											style: { color: CSS_VAR.labelSecondary },
											children: formatWindow(model.contextWindow)
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											style: { color: CSS_VAR.labelSecondary },
											children: formatWindow(model.maxTokens)
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											style: { color: CSS_VAR.labelSecondary },
											children: [model.vision ? "图片" : null, model.reasoning ? "思考" : null].filter(Boolean).join(" · ") || "—"
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											style: {
												display: "flex",
												justifyContent: "center"
											},
											children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
												type: "checkbox",
												checked: !model.disabled,
												disabled: pending,
												onChange: (event) => void run(model.id, () => setModelDisabled(model.id, !event.target.checked)),
												title: model.disabled ? "已从模型选择器隐藏" : "在模型选择器中显示",
												style: {
													cursor: pending ? "wait" : "pointer",
													width: "15px",
													height: "15px",
													accentColor: CSS_VAR.brand
												}
											})
										})
									]
								}, model.id))]
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: CSS.tools,
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: CSS.checkinButton,
							onClick: () => setCookieOpen((open) => !open),
							children: cookieOpen ? "取消更换 Cookie" : "更换 Cookie"
						})
					}),
					cookieOpen ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: CSS.editor,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("textarea", {
							className: CSS.textarea,
							rows: 4,
							spellCheck: false,
							placeholder: "粘贴 console.bce.baidu.com 请求头里的 Cookie 整行（需含 bce-sessionid）",
							value: cookieText,
							onChange: (event) => setCookieText(event.target.value)
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: CSS.tools,
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: CSS.checkinButton,
								disabled: saving || cookieText.trim() === "",
								onClick: () => void saveCookie(),
								children: saving ? "验证中…" : "验证并保存"
							})
						})]
					}) : null
				]
			});
		}
		//#endregion
		//#region src/client/dumate-icon.ts
		/**
		* 百度搭子 DuMate 的官方图标（64×64 PNG，data URI）。
		*
		* 取自百度智能云静态资源 `now.bdstatic.com/.../logo.*.png`：蓝色圆角对话框 +
		* 黑色笑脸。
		*
		* ⚠ 生成方式（重做这张图时照这个来，别退回「逐像素白底反算」）：
		*
		* 源图是调色板 PNG + 不透明白底，图标外围还有一圈近白色的柔光/投影。
		*
		* **错误做法**（v1 踩过）：对每个像素做 alpha 反算 `a = 1 - min(r,g,b)/255`。
		* 图标主体是浅蓝 `#8B9EF0`，反算会把它当成「45% 透明的白」—— 结果整块图标
		* 只剩 157 个不透明像素，贴在深色输入框上就是一片发暗的半透明块（用户报的
		* 「深色背景下有点怪」）。反算的前提是「像素 = 图标色 × a + 白 × (1-a)」，
		* 只对**边缘那一圈**成立，对纯色主体不成立。
		*
		* **正确做法**（v2）：按形状做掩膜 ——
		*   1. 饱和度高或足够暗 → 图标像素；近白且低饱和 → 背景/柔光；
		*   2. 从中心做 4 连通填充，只留图标本体，外圈柔光整体丢弃；
		*   3. 本体内部 α=255、颜色原样；只有边界一圈用白底反算拿抗锯齿。
		*
		* 结果：3134 个不透明像素 + 73 个边缘像素，深色底上是饱满的蓝，不再发灰。
		*/
		const DUMATE_ICON_DATA_URI = "data:image/png;base64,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";
		//#endregion
		//#region src/client/DumateComposerBadge.tsx
		/** 本插件注册的 provider 路由。 */
		const PROVIDER_ROUTE = "dumate";
		function DumateComposerBadge({ locked, directoryFor, sessionId }) {
			const [open, setOpen] = (0, react.useState)(false);
			const [status, setStatus] = (0, react.useState)(void 0);
			const [usage, setUsage] = (0, react.useState)(void 0);
			const [usageOpen, setUsageOpen] = (0, react.useState)(false);
			const [busy, setBusy] = (0, react.useState)(false);
			const [busyCheckIn, setBusyCheckIn] = (0, react.useState)(false);
			const [error, setError] = (0, react.useState)(void 0);
			const root = (0, react.useRef)(null);
			const panelId = (0, react.useId)();
			(0, react.useEffect)(() => {
				ensureStyles();
			}, []);
			const directory = sessionId === void 0 ? void 0 : directoryFor?.(sessionId);
			const current = (0, react.useSyncExternalStore)((0, react.useCallback)((listener) => directory?.subscribe(listener) ?? (() => void 0), [directory]), (0, react.useCallback)(() => directory?.getSnapshot()?.current ?? null, [directory]));
			const mine = current?.provider === PROVIDER_ROUTE;
			(0, react.useEffect)(() => {
				if (!mine) setOpen(false);
			}, [mine]);
			const load = (0, react.useCallback)(async (signal) => {
				setBusy(true);
				setError(void 0);
				try {
					const [value, usageValue] = await Promise.all([fetchStatus(signal), fetchUsage(signal).catch(() => void 0)]);
					if (signal?.aborted === true) return;
					setStatus(value);
					setUsage(usageValue);
				} catch (failure) {
					if (signal?.aborted === true) return;
					setError(failure instanceof Error ? failure.message : String(failure));
				} finally {
					if (signal?.aborted !== true) setBusy(false);
				}
			}, []);
			(0, react.useEffect)(() => {
				if (!open) return;
				const controller = new AbortController();
				load(controller.signal);
				return () => {
					controller.abort();
				};
			}, [open, load]);
			(0, react.useEffect)(() => {
				if (!open) return;
				const onPointerDown = (event) => {
					if (usageOpen) return;
					if (root.current !== null && !root.current.contains(event.target)) setOpen(false);
				};
				const onKeyDown = (event) => {
					if (event.key === "Escape" && !usageOpen) setOpen(false);
				};
				document.addEventListener("pointerdown", onPointerDown);
				document.addEventListener("keydown", onKeyDown);
				return () => {
					document.removeEventListener("pointerdown", onPointerDown);
					document.removeEventListener("keydown", onKeyDown);
				};
			}, [open, usageOpen]);
			if (!mine) return null;
			const modelId = current?.model;
			const model = status?.models.find((item) => item.id === modelId);
			const signedIn = status?.signedIn === true;
			const checkIn = status?.checkIn;
			const checkedToday = checkIn?.claimedToday === true;
			const checkInNow = async () => {
				setBusyCheckIn(true);
				setError(void 0);
				try {
					await claimCheckIn();
					await load();
				} catch (failure) {
					setError(failure instanceof Error ? failure.message : String(failure));
				} finally {
					setBusyCheckIn(false);
				}
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: CSS.badgeRoot,
				ref: root,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
						type: "button",
						className: open ? `${CSS.badgeButton} ${CSS.badgeButtonOpen}` : CSS.badgeButton,
						"aria-label": "百度搭子状态",
						"aria-expanded": open,
						"aria-controls": open ? panelId : void 0,
						title: "百度搭子 · 账号与积分",
						disabled: locked === true,
						onClick: () => setOpen((value) => !value),
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("img", {
							src: DUMATE_ICON_DATA_URI,
							alt: "",
							"aria-hidden": "true",
							style: {
								width: 14,
								height: 14,
								display: "block",
								flex: "none"
							}
						})
					}),
					open ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: CSS.panel,
						id: panelId,
						role: "dialog",
						"aria-label": "百度搭子状态",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: CSS.panelHead,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: CSS.panelTitle,
									children: "百度搭子 DuMate"
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: CSS.close,
									"aria-label": "刷新",
									title: "刷新",
									disabled: busy,
									onClick: () => void load(),
									children: busy ? "…" : "↻"
								})]
							}),
							error !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: CSS.error,
								children: error
							}) : null,
							status === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: CSS.loading,
								children: "读取中…"
							}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: CSS.group,
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
											className: CSS.row,
											children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: CSS.rowLabel,
												children: "账号"
											}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: CSS.rowValue,
												children: status.account?.name ?? "-"
											})]
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
											className: CSS.row,
											children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: CSS.rowLabel,
												children: "订阅"
											}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: CSS.rowValue,
												children: status.subscribed === true ? "已开通（积分计费）" : "-"
											})]
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
											className: CSS.row,
											children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: CSS.rowLabel,
												children: "积分"
											}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: CSS.rowValue,
												children: status.points === void 0 ? "-" : `${formatPoints(status.points.balance)} / ${formatPoints(status.points.total)}`
											})]
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
											className: CSS.row,
											children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: CSS.rowLabel,
												children: "签到"
											}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: CSS.rowValue,
												children: checkIn === void 0 ? "-" : `累计 ${checkIn.days} 天 · ${formatPoints(checkIn.points)} 积分`
											})]
										})
									]
								}),
								checkIn !== void 0 && !checkedToday ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: CSS.checkinButton,
									disabled: busyCheckIn || !signedIn,
									onClick: () => void checkInNow(),
									children: busyCheckIn ? "领取中…" : "领取今日签到积分"
								}) : null,
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: CSS.modelBox,
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
											className: CSS.modelName,
											children: model?.name ?? modelId ?? "未知模型"
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
											className: CSS.modelMeta,
											children: [
												modelId ?? "-",
												" · 上下文 ",
												formatWindow(model?.contextWindow ?? 0),
												" · 输出 ",
												formatWindow(model?.maxTokens ?? 0)
											]
										}),
										model === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
											className: CSS.modelMeta,
											children: [model.vision ? "支持图片" : "纯文本", model.reasoning ? "可关思考" : "无思考开关"].join(" · ")
										})
									]
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(UsageBlock, {
									usage,
									onOpen: () => setUsageOpen(true)
								}),
								signedIn ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									className: CSS.panelFoot,
									children: "未登录：运行 node scripts/login.mjs 写入登录态。"
								})
							] }),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: CSS.panelFoot,
								children: "直连官方网关 · 消耗搭子积分 · 走官方 Auto 路由"
							})
						]
					}) : null,
					usageOpen ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(UsageModal, { onClose: () => setUsageOpen(false) }) : null
				]
			});
		}
		/**
		* 弹窗里的用量块：只看「这一次」和「今天」，其余细节交给完整弹窗。
		*
		* 为什么单独抽出来：徽标弹窗宽 300px，塞图表会挤成一团；这里只回答两个问题
		* ——上一次多慢、今天花了多少。
		*/
		function UsageBlock({ usage, onOpen }) {
			const last = usage?.last;
			const today = usage?.today;
			const hasAny = last !== void 0 || today !== void 0 && today.requests > 0;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: CSS.usageBox,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: CSS.usageHead,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: "用量" }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
						type: "button",
						className: CSS.usageLink,
						onClick: onOpen,
						children: "明细 ›"
					})]
				}), hasAny ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
					last === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: CSS.usageLine,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: CSS.rowLabel,
							children: "上一次"
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							className: CSS.usageValue,
							children: [last.ok === true ? formatMs(last.ttftMs) : last.cancelled === true ? "已停止" : "失败", /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: CSS.usageDim,
								children: ` 首字 · 共 ${formatMs(last.totalMs)}`
							})]
						})]
					}),
					last?.realModel === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: CSS.usageLine,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: CSS.rowLabel,
							children: "实际模型"
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: CSS.usageReal,
							title: last.realModel,
							children: last.realModelName !== void 0 && last.realModelName !== "" ? last.realModelName : last.realModel
						})]
					}),
					today === void 0 || today.requests === 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: CSS.usageLine,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: CSS.rowLabel,
							children: "今日"
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							className: CSS.usageValue,
							children: [
								`${today.requests} 次`,
								today.errors > 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: CSS.usageBad,
									children: ` · ${today.errors} 败`
								}) : null,
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: CSS.usageDim,
									children: ` · ${formatTokens(today.totalTokens)} tokens`
								})
							]
						})]
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: CSS.usageLine,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: CSS.rowLabel,
							children: "缓存"
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							className: CSS.usageValue,
							children: [formatPercent(today.cacheHitRatio), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: CSS.usageDim,
								children: ` 命中 · 首字中位 ${formatMs(today.medianTtftMs)}`
							})]
						})]
					})] })
				] }) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
					className: CSS.usageEmpty,
					children: "还没有记录，发一条消息后再看。"
				})]
			});
		}
		//#endregion
		//#region src/client/index.tsx
		/**
		* 浏览器半身。
		*
		* 两处挂载：
		* - `plugins.bundle.config`：插件页里的设置卡片（账号 + 模型开关），key 用包名；
		* - `conversation.input.right`：输入框右侧的「搭子」徽标，只在当前模型走 `dumate`
		*   路由时出现，点开显示账号、积分与当前模型。
		*
		* 组件同时对外导出，供 `dsh-connect-hub` 通过 `dsh.client.external` 复用，
		* 这样 hub 的 tab 和本插件自己的卡片是同一个实现。
		*
		* @module dsh-dumate-connect/client
		*/
		/** 包名：设置卡片的 key，也是 hub 复用时认的名字。 */
		const PACKAGE = "dsh-dumate-connect";
		/** 浏览器插件名。 */
		const name = "dsh-dumate-connect-client";
		/** 需要的客户端服务。 */
		const inject = ["slots"];
		function apply(ctx) {
			const scope = ctx;
			ensureStyles();
			try {
				scope.slots.inject("plugins.bundle.config", () => scope.slots.register({
					name: "plugins.bundle.config",
					key: PACKAGE
				}, DumateCard));
			} catch (error) {
				console.error("[dsh-dumate-connect] 设置卡片加载失败:", error);
			}
			try {
				scope.inject(["slots", "modelDirectories"], (inner) => {
					const directories = inner.modelDirectories;
					inner.slots.inject("conversation.input.right", () => inner.slots.register({
						name: "conversation.input.right",
						id: "dsh-dumate-connect:status",
						order: 110,
						inject: () => ({ ...directories === void 0 ? {} : { directoryFor: (sessionId) => directories.directoryFor(sessionId).store } })
					}, DumateComposerBadge));
				});
			} catch (error) {
				console.error("[dsh-dumate-connect] 输入框徽标加载失败:", error);
			}
		}
		//#endregion
		exports.DUMATE_ICON_DATA_URI = DUMATE_ICON_DATA_URI;
		exports.DumateCard = DumateCard;
		exports.DumatePluginCard = DumateCard;
		exports.apply = apply;
		exports.inject = inject;
		exports.name = name;
		return module.exports;
	}
});
