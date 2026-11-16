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
		const EXTRA_PATH = "/api/dumate/extra";
		const CREDENTIAL_PATH = "/api/dumate/credential";
		const CHECK_IN_PATH = "/api/dumate/check-in";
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
		/** 把参考清单里的模型加进/移出目录。 */
		async function setExtraModel(modelId, add) {
			return postJson(EXTRA_PATH, {
				modelId,
				add
			});
		}
		/** 校验并保存一份新 Cookie。 */
		async function saveCredential(cookie) {
			return postJson(CREDENTIAL_PATH, { cookie });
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
		/** 探测参考清单里每个 id 现在还能不能用（22 次极小请求，人工触发）。 */
		async function probeModels() {
			return (await postJson("/api/dumate/probe", {})).results ?? [];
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
			modelMeta: "dmt-model-meta"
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

.dmt-badge-root { position: relative; display: inline-flex; }
.dmt-badge-button {
  display: inline-flex; align-items: center; justify-content: center; gap: 4px;
  height: 28px; padding: 0 8px; border-radius: 6px; cursor: pointer;
  border: 1px solid var(--dsw-alias-border-l2, #d9d9d9);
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
		//#region src/client/DumateCard.tsx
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
			labelTertiary: "var(--dsw-alias-label-tertiary, #8c8c8c)",
			border: "var(--dsw-alias-border-l2, #e5e5e5)",
			bgLayer2: "var(--dsw-alias-bg-layer-2, #f5f5f5)",
			brand: "var(--dsw-alias-brand-primary, #1677ff)",
			success: "var(--dsw-alias-state-success-primary, #128a4a)",
			danger: "var(--dsw-alias-label-error, #c4314b)"
		};
		const VERDICT_COLOR = {
			ok: CSS_VAR.success,
			signin: CSS_VAR.danger,
			"bad-id": CSS_VAR.danger,
			"no-access": CSS_VAR.labelTertiary,
			error: CSS_VAR.danger
		};
		function DumateCard() {
			const [status, setStatus] = (0, react.useState)(void 0);
			const [error, setError] = (0, react.useState)(void 0);
			const [busyId, setBusyId] = (0, react.useState)(void 0);
			const [busyCheckIn, setBusyCheckIn] = (0, react.useState)(false);
			const [cookieOpen, setCookieOpen] = (0, react.useState)(false);
			const [cookieText, setCookieText] = (0, react.useState)("");
			const [saving, setSaving] = (0, react.useState)(false);
			const [probing, setProbing] = (0, react.useState)(false);
			const [probeRows, setProbeRows] = (0, react.useState)(null);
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
			const runProbe = async () => {
				setProbing(true);
				setError(void 0);
				try {
					setProbeRows(await probeModels());
				} catch (failure) {
					setError(failure instanceof Error ? failure.message : String(failure));
				} finally {
					setProbing(false);
				}
			};
			const addExtra = async (id, add) => {
				try {
					await setExtraModel(id, add);
					setProbeRows((rows) => rows?.map((row) => row.id === id ? {
						...row,
						known: add,
						extra: add
					} : row) ?? rows);
					await load(void 0, true);
				} catch (failure) {
					setError(failure instanceof Error ? failure.message : String(failure));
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
							children: "官方网关直连 · 不走 model-text 智能路由 · 计费按搭子积分"
						})] }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: CSS.headActions,
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: CSS.checkinButton,
								"aria-label": "刷新状态",
								title: "刷新状态（跳过 30 秒缓存）",
								onClick: () => void load(void 0, true),
								children: "↻"
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: `${CSS.state} ${signedIn ? CSS.stateOk : CSS.stateBad}`,
								children: status === void 0 ? "读取中" : signedIn ? "已登录" : "未登录"
							})]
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
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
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
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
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
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
										style: {
											...ELLIPSIS,
											color: CSS_VAR.labelPrimary
										},
										title: model.name,
										children: [model.name, model.extra ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											className: CSS.tag,
											children: "额外"
										}) : null]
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
						})]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: CSS.tools,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: CSS.checkinButton,
							onClick: () => setCookieOpen((open) => !open),
							children: cookieOpen ? "取消更换 Cookie" : "更换 Cookie"
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: CSS.checkinButton,
							disabled: probing || !signedIn,
							onClick: () => void runProbe(),
							children: probing ? "探测中…（22 个）" : "探测可用模型"
						})]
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
					}) : null,
					probeRows !== null ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: CSS.section,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: CSS.sectionHead,
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: "探测结果" }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
								className: CSS.count,
								children: [
									"可用 ",
									probeRows.filter((row) => row.verdict === "ok").length,
									" / ",
									probeRows.length
								]
							})]
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							style: {
								border: `1px solid ${CSS_VAR.border}`,
								borderRadius: "8px",
								overflow: "hidden"
							},
							children: probeRows.map((row, index) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								style: {
									display: "grid",
									gridTemplateColumns: "minmax(180px, 1.4fr) 92px minmax(120px, 1fr) 84px",
									gap: "12px",
									alignItems: "center",
									padding: "6px 14px",
									fontSize: "12px",
									borderBottom: index === probeRows.length - 1 ? "none" : `1px solid ${CSS_VAR.border}`
								},
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", {
										style: {
											...MONO,
											...ELLIPSIS,
											color: CSS_VAR.labelPrimary
										},
										title: row.id,
										children: row.id
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										style: { color: VERDICT_COLOR[row.verdict] ?? CSS_VAR.labelSecondary },
										children: row.label
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										style: {
											...ELLIPSIS,
											color: CSS_VAR.labelTertiary
										},
										title: row.detail,
										children: row.detail || "—"
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: row.verdict === "ok" && !row.known ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: CSS.checkinButton,
										onClick: () => void addExtra(row.id, true),
										children: "加入"
									}) : row.extra ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: CSS.checkinButton,
										onClick: () => void addExtra(row.id, false),
										children: "移除"
									}) : null })
								]
							}, row.id))
						})]
					}) : null
				]
			});
		}
		//#endregion
		//#region src/client/DumateComposerBadge.tsx
		/** 本插件注册的 provider 路由。 */
		const PROVIDER_ROUTE = "dumate";
		function DumateComposerBadge({ locked, directoryFor, sessionId }) {
			const [open, setOpen] = (0, react.useState)(false);
			const [status, setStatus] = (0, react.useState)(void 0);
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
					const value = await fetchStatus(signal);
					if (signal?.aborted === true) return;
					setStatus(value);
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
					if (root.current !== null && !root.current.contains(event.target)) setOpen(false);
				};
				const onKeyDown = (event) => {
					if (event.key === "Escape") setOpen(false);
				};
				document.addEventListener("pointerdown", onPointerDown);
				document.addEventListener("keydown", onKeyDown);
				return () => {
					document.removeEventListener("pointerdown", onPointerDown);
					document.removeEventListener("keydown", onKeyDown);
				};
			}, [open]);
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
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
					type: "button",
					className: open ? `${CSS.badgeButton} ${CSS.badgeButtonOpen}` : CSS.badgeButton,
					"aria-label": "百度搭子状态",
					"aria-expanded": open,
					"aria-controls": open ? panelId : void 0,
					title: "百度搭子 · 账号与积分",
					disabled: locked === true,
					onClick: () => setOpen((value) => !value),
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
						width: "14",
						height: "14",
						viewBox: "0 0 16 16",
						"aria-hidden": "true",
						focusable: "false",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
								d: "M2.5 4.2c0-.94.76-1.7 1.7-1.7h7.6c.94 0 1.7.76 1.7 1.7v4.6c0 .94-.76 1.7-1.7 1.7H7.3L5 12.6v-2.1H4.2c-.94 0-1.7-.76-1.7-1.7V4.2Z",
								fill: "none",
								stroke: "currentColor",
								strokeWidth: "1.2",
								strokeLinejoin: "round"
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
								cx: "5.9",
								cy: "6.6",
								r: ".9",
								fill: "currentColor"
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
								cx: "8",
								cy: "6.6",
								r: ".9",
								fill: "currentColor"
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
								cx: "10.1",
								cy: "6.6",
								r: ".9",
								fill: "currentColor"
							})
						]
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: "搭子" })]
				}), open ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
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
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										className: CSS.modelMeta,
										children: modelId ?? "-"
									}),
									model === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: CSS.modelMeta,
										children: [
											"上下文 ",
											formatWindow(model.contextWindow),
											" · 输出 ",
											formatWindow(model.maxTokens),
											model.vision ? " · 图片" : "",
											model.reasoning ? " · 思考" : ""
										]
									})
								]
							}),
							signedIn ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: CSS.panelFoot,
								children: "未登录：运行 node scripts/login.mjs 写入登录态。"
							})
						] }),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: CSS.panelFoot,
							children: "直连官方网关 · 消耗搭子积分 · 不走智能路由"
						})
					]
				}) : null]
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
		exports.DumateCard = DumateCard;
		exports.DumatePluginCard = DumateCard;
		exports.apply = apply;
		exports.inject = inject;
		exports.name = name;
		return module.exports;
	}
});
