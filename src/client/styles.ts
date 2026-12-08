/**
 * 客户端样式。
 *
 * 一个 `<style>` 标签注入一次，类名统一 `dmt-` 前缀避免和宿主/其它插件撞车。
 * 颜色全部走 DSH 主题变量 `--dsw-alias-*`，每个都带 HTML 默认值兜底，
 * 深浅色主题下都不会掉成透明或纯黑。
 *
 * @module dsh-dumate-connect/client/styles
 */

const STYLE_ID = 'dsh-dumate-connect-styles'

export const CSS = {
  card: 'dmt-card',
  head: 'dmt-head',
  headActions: 'dmt-head-actions',
  title: 'dmt-title',
  sub: 'dmt-sub',
  state: 'dmt-state',
  stateOk: 'dmt-state-ok',
  stateBad: 'dmt-state-bad',
  grid: 'dmt-grid',
  cell: 'dmt-cell',
  cellLabel: 'dmt-cell-label',
  cellValue: 'dmt-cell-value',
  section: 'dmt-section',
  sectionHead: 'dmt-section-head',
  count: 'dmt-count',
  checkin: 'dmt-checkin',
  checkinText: 'dmt-checkin-text',
  checkinButton: 'dmt-checkin-button',
  tools: 'dmt-tools',
  editor: 'dmt-editor',
  textarea: 'dmt-textarea',
  tag: 'dmt-extra-tag',
  hint: 'dmt-hint',
  error: 'dmt-error',
  loading: 'dmt-loading',
  // 积分明细弹窗
  mask: 'dmt-mask',
  modal: 'dmt-modal',
  modalHead: 'dmt-modal-head',
  modalTitle: 'dmt-modal-title',
  modalBody: 'dmt-modal-body',
  modalSummary: 'dmt-modal-summary',
  // 输入框徽标
  badgeRoot: 'dmt-badge-root',
  badgeButton: 'dmt-badge-button',
  badgeButtonOpen: 'dmt-badge-button-open',
  panel: 'dmt-panel',
  panelHead: 'dmt-panel-head',
  panelTitle: 'dmt-panel-title',
  close: 'dmt-close',
  row: 'dmt-row',
  rowLabel: 'dmt-row-label',
  rowValue: 'dmt-row-value',
  panelFoot: 'dmt-panel-foot',
  modelBox: 'dmt-model-box',
  modelName: 'dmt-model-name',
  modelMeta: 'dmt-model-meta',
  group: 'dmt-group',
  usageBox: 'dmt-usage-box',
  usageHead: 'dmt-usage-head',
  usageLink: 'dmt-usage-link',
  usageLine: 'dmt-usage-line',
  usageValue: 'dmt-usage-value',
  usageReal: 'dmt-usage-real',
  usageDim: 'dmt-usage-dim',
  usageBad: 'dmt-usage-bad',
  usageEmpty: 'dmt-usage-empty',
  pointsBox: 'dmt-points-box',
  pointsHead: 'dmt-points-head',
  pointsChart: 'dmt-points-chart',
  pointsBar: 'dmt-points-bar',
  pointsBarFill: 'dmt-points-fill',
  pointsBarValue: 'dmt-points-val',
  pointsBarLabel: 'dmt-points-day',
} as const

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
.dmt-points-box {
  display: flex; flex-direction: column; gap: 8px;
  padding: 10px 12px; margin-bottom: 12px;
  border: 1px solid var(--dsw-alias-border-l2, #e5e5e5); border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, #fafafa);
}
.dmt-points-head {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-primary, #1f1f1f);
}
.dmt-points-chart { display: flex; align-items: flex-end; gap: 6px; height: 62px; }
.dmt-points-bar { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; gap: 2px; }
.dmt-points-fill { width: 100%; border-radius: 3px 3px 0 0; background: var(--dsw-alias-brand, #4d6bfe); opacity: .8; }
.dmt-points-val { font-size: 9px; color: var(--dsw-alias-label-tertiary, #8c8c8c); }
.dmt-points-day { font-size: 9px; color: var(--dsw-alias-label-tertiary, #8c8c8c); }
`

let injected = false

/** 注入一次样式；重复调用无副作用。 */
export function ensureStyles(): void {
  if (injected) return
  if (typeof document === 'undefined') return
  if (document.getElementById(STYLE_ID) !== null) {
    injected = true
    return
  }
  const element = document.createElement('style')
  element.id = STYLE_ID
  element.textContent = RULES
  document.head.appendChild(element)
  injected = true
}
