/**
 * 用量弹窗：首字延迟、缓存占比、按模型与最近请求明细。
 *
 * 设置卡片和输入框徽标两处共用同一个组件 —— 差异只在入口按钮，数据源都是
 * 宿主的 `/api/dumate/usage`（本地账本，不联网）。
 *
 * 打开时才拉一次数据，关掉即丢弃：账本是本地内存统计，没必要轮询。
 *
 * @module dsh-dumate-connect/client/UsageModal
 */

import type * as React from 'react'
import { useEffect, useState } from 'react'
import {
  fetchUsage,
  formatMs,
  formatPercent,
  formatStamp,
  formatTokens,
  shortDay,
} from './status.ts'
import type { DumateUsage, DumateUsageEntry } from './status.ts'
import { CSS, ensureStyles } from './styles.ts'

/** 宿主的 `react-dom`（与 DumateCard 同一取法）。 */
declare const require: (id: string) => unknown

const createPortal = (require('react-dom') as {
  createPortal: (children: React.ReactNode, container: Element | DocumentFragment) => React.ReactPortal
}).createPortal

const LABEL_PRIMARY = 'var(--dsw-alias-label-primary, #1f1f1f)'
const LABEL_SECONDARY = 'var(--dsw-alias-label-secondary, #5c5c5c)'
const LABEL_TERTIARY = 'var(--dsw-alias-label-tertiary, #8c8c8c)'
const BORDER = 'var(--dsw-alias-border-l2, #e5e5e5)'
const BG2 = 'var(--dsw-alias-bg-layer-2, #f5f5f5)'
const BRAND = 'var(--dsw-alias-brand-primary, #1677ff)'
const SUCCESS = 'var(--dsw-alias-state-success-primary, #128a4a)'
const DANGER = 'var(--dsw-alias-label-error, #c4314b)'

/** 缓存占比条的三段颜色。顺序固定：缓存命中 → 新输入 → 输出。 */
const SEGMENT = {
  cache: SUCCESS,
  input: BRAND,
  output: 'var(--dsw-alias-state-warn-label, #a85b00)',
} as const

/** 一格概览指标。 */
function Stat({ label, value, hint }: { label: string; value: string; hint?: string }): React.JSX.Element {
  return (
    <div style={{ padding: '8px 10px', borderRadius: '8px', background: BG2 }}>
      <div style={{ fontSize: '11px', color: LABEL_TERTIARY }}>{label}</div>
      <div style={{ fontSize: '15px', fontWeight: 600, marginTop: '2px', color: LABEL_PRIMARY }}>{value}</div>
      {hint === undefined ? null : <div style={{ fontSize: '11px', color: LABEL_TERTIARY }}>{hint}</div>}
    </div>
  )
}

/**
 * 缓存占比条。
 *
 * 分母是 prompt 侧总量 + 输出：缓存命中的 token 也是 prompt 的一部分，
 * 只按「新输入」画会把命中的部分凭空丢掉。
 */
function CacheBar({ usage }: { usage: DumateUsage }): React.JSX.Element | null {
  const stat = usage.today
  if (stat === undefined || stat.requests === 0) return null
  const cache = stat.cacheReadTokens ?? 0
  const input = stat.inputTokens
  const output = stat.outputTokens
  const total = cache + input + output
  if (total <= 0) return null
  const share = (value: number): number => (value / total) * 100
  const parts = [
    { key: 'cache', label: '缓存命中', value: cache, color: SEGMENT.cache },
    { key: 'input', label: '新输入', value: input, color: SEGMENT.input },
    { key: 'output', label: '输出', value: output, color: SEGMENT.output },
  ].filter((part) => part.value > 0)

  return (
    <div>
      <div
        style={{
          display: 'flex',
          height: '10px',
          borderRadius: '5px',
          overflow: 'hidden',
          background: BG2,
        }}
      >
        {parts.map((part) => (
          <div
            key={part.key}
            title={`${part.label} ${formatTokens(part.value)}`}
            style={{ width: `${share(part.value)}%`, background: part.color }}
          />
        ))}
      </div>
      <div style={{ display: 'flex', gap: '14px', marginTop: '6px', fontSize: '11px', color: LABEL_SECONDARY }}>
        {parts.map((part) => (
          <span key={part.key}>
            <span style={{ display: 'inline-block', width: '7px', height: '7px', borderRadius: '2px', background: part.color, marginRight: '4px' }} />
            {part.label} {formatTokens(part.value)}
            {part.key === 'cache' ? `（${formatPercent(stat.cacheHitRatio)}）` : ''}
          </span>
        ))}
      </div>
    </div>
  )
}

/**
 * 首字延迟折线（最近若干次）。
 *
 * 用柱状而不是折线：请求之间时间间隔不均匀，折线会暗示「中间是连续变化的」。
 * 失败的请求画成底部一条红柱 —— 它们没有首字，但不能从图上消失。
 */
function TtftChart({ entries }: { entries: readonly DumateUsageEntry[] }): React.JSX.Element | null {
  const points = [...entries].reverse()
  if (points.length === 0) return null
  const values = points.map((entry) => entry.ttftMs ?? 0)
  const peak = Math.max(...values, 1)
  const failed = points.map((entry) => entry.ok !== true)

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: '3px', height: '56px' }}>
        {points.map((entry, index) => {
          const height = entry.ok === true && entry.ttftMs !== undefined
            ? Math.max(2, Math.round((entry.ttftMs / peak) * 52))
            : 4
          return (
            <div
              key={`${entry.at}:${index}`}
              title={`${formatStamp(entry.at)} · ${entry.model} · ${entry.ok === true ? formatMs(entry.ttftMs) : '失败'}`}
              style={{
                flex: 1,
                minWidth: '3px',
                height: `${height}px`,
                borderRadius: '2px',
                background: failed[index] ? DANGER : BRAND,
                opacity: failed[index] ? 0.7 : 0.85,
              }}
            />
          )
        })}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: LABEL_TERTIARY, marginTop: '4px' }}>
        <span>最早</span>
        <span>峰值 {formatMs(peak)}</span>
        <span>最近</span>
      </div>
    </div>
  )
}

/** 最近 7 天 token 柱状。 */
function DailyChart({ usage }: { usage: DumateUsage }): React.JSX.Element | null {
  const days = usage.days ?? []
  if (days.length === 0) return null
  const peak = Math.max(...days.map((day) => day.totalTokens), 1)
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: '8px', height: '64px' }}>
      {days.map((day) => (
        <div key={day.date} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px', height: '100%', justifyContent: 'flex-end' }}>
          <div
            title={`${day.date} · ${day.requests} 次 · ${formatTokens(day.totalTokens)} tokens · 首字中位 ${formatMs(day.medianTtftMs)}`}
            style={{
              width: '100%',
              height: `${Math.max(2, Math.round((day.totalTokens / peak) * 44))}px`,
              borderRadius: '3px 3px 0 0',
              background: day.errors > 0 && day.ok === 0 ? DANGER : BRAND,
              opacity: 0.8,
            }}
          />
          <div style={{ fontSize: '10px', color: LABEL_TERTIARY }}>{shortDay(day.date)}</div>
        </div>
      ))}
    </div>
  )
}

const CELL_GRID = 'minmax(120px, 1.4fr) 78px 78px 74px 74px 66px'

/** 最近请求明细表。 */
function RecentTable({ entries }: { entries: readonly DumateUsageEntry[] }): React.JSX.Element | null {
  if (entries.length === 0) return null
  return (
    <div style={{ border: `1px solid ${BORDER}`, borderRadius: '8px', overflow: 'hidden' }}>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: CELL_GRID,
          gap: '10px',
          padding: '7px 12px',
          fontSize: '11px',
          fontWeight: 600,
          color: LABEL_SECONDARY,
          background: BG2,
          borderBottom: `1px solid ${BORDER}`,
        }}
      >
        <span>时间 · 模型</span>
        <span>首字</span>
        <span>耗时</span>
        <span>输入</span>
        <span>输出</span>
        <span>缓存</span>
      </div>
      {entries.map((entry, index) => (
        <div
          key={`${entry.at}:${index}`}
          style={{
            display: 'grid',
            gridTemplateColumns: CELL_GRID,
            gap: '10px',
            // 第一列可能有两行（入口 + 真实模型），顶部对齐才不会被第二行拉偏
            alignItems: 'start',
            padding: '6px 12px',
            fontSize: '11px',
            borderBottom: index === entries.length - 1 ? 'none' : `1px solid ${BORDER}`,
          }}
        >
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: LABEL_PRIMARY }} title={`${formatStamp(entry.at)} ${entry.model}${entry.realModel === undefined ? '' : ` → ${entry.realModel}`}`}>
            {formatStamp(entry.at).slice(11)}
            {' · '}
            <code style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>{entry.model || '-'}</code>
            {entry.ok === true
              ? null
              : entry.cancelled === true
                ? <span style={{ color: LABEL_TERTIARY, marginLeft: '6px' }}>已停止</span>
                : <span style={{ color: DANGER, marginLeft: '6px' }}>失败</span>}
            {entry.realModel === undefined
              ? null
              : (
                <span style={{ display: 'block', color: LABEL_TERTIARY, fontSize: '10px', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {entry.realModelName !== undefined && entry.realModelName !== '' ? entry.realModelName : entry.realModel}
                </span>
              )}
          </span>
          <span style={{ color: entry.ok === true ? LABEL_SECONDARY : DANGER }}>{entry.ok === true ? formatMs(entry.ttftMs) : '—'}</span>
          <span style={{ color: LABEL_SECONDARY }}>{formatMs(entry.totalMs)}</span>
          <span style={{ color: LABEL_SECONDARY }}>{formatTokens(entry.inputTokens)}</span>
          <span style={{ color: LABEL_SECONDARY }}>{formatTokens(entry.outputTokens)}</span>
          <span style={{ color: LABEL_SECONDARY }}>{formatTokens(entry.cacheReadTokens)}</span>
        </div>
      ))}
    </div>
  )
}

const MODEL_GRID = 'minmax(150px, 1.6fr) 66px 84px 84px 84px 64px'

/** 按模型汇总表。 */
function ModelTable({ usage }: { usage: DumateUsage }): React.JSX.Element | null {
  const models = usage.models ?? []
  if (models.length === 0) return null
  return (
    <div style={{ border: `1px solid ${BORDER}`, borderRadius: '8px', overflow: 'hidden' }}>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: MODEL_GRID,
          gap: '10px',
          padding: '7px 12px',
          fontSize: '11px',
          fontWeight: 600,
          color: LABEL_SECONDARY,
          background: BG2,
          borderBottom: `1px solid ${BORDER}`,
        }}
      >
        <span>入口</span>
        <span>次数</span>
        <span>首字中位</span>
        <span>输入</span>
        <span>输出</span>
        <span>缓存率</span>
      </div>
      {models.map((model, index) => (
        <div
          key={model.id}
          style={{
            display: 'grid',
            gridTemplateColumns: MODEL_GRID,
            gap: '10px',
            alignItems: 'center',
            padding: '6px 12px',
            fontSize: '11px',
            borderBottom: index === models.length - 1 ? 'none' : `1px solid ${BORDER}`,
          }}
        >
          <code style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', color: LABEL_PRIMARY }} title={model.id}>
            {model.id}
          </code>
          <span style={{ color: LABEL_SECONDARY }}>
            {model.requests}
            {model.errors > 0 ? <span style={{ color: DANGER }}>{` (${model.errors} 败)`}</span> : null}
          </span>
          <span style={{ color: LABEL_SECONDARY }}>{formatMs(model.medianTtftMs)}</span>
          <span style={{ color: LABEL_SECONDARY }}>{formatTokens(model.inputTokens)}</span>
          <span style={{ color: LABEL_SECONDARY }}>{formatTokens(model.outputTokens)}</span>
          <span style={{ color: LABEL_SECONDARY }}>{formatPercent(model.cacheHitRatio)}</span>
        </div>
      ))}
    </div>
  )
}

export function UsageModal({ onClose }: { onClose: () => void }): React.JSX.Element {
  const [usage, setUsage] = useState<DumateUsage | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)

  useEffect(() => {
    ensureStyles()
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      try {
        const value = await fetchUsage(controller.signal)
        if (controller.signal.aborted) return
        setUsage(value)
      } catch (failure: unknown) {
        if (controller.signal.aborted) return
        setError(failure instanceof Error ? failure.message : String(failure))
      }
    })()
    return () => {
      controller.abort()
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = previous
    }
  }, [onClose])

  const today = usage?.today
  const empty = today === undefined || today.requests === 0

  return createPortal(
    <div
      className={CSS.mask}
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className={CSS.modal} role="dialog" aria-modal="true" aria-label="用量">
        <div className={CSS.modalHead}>
          <div>
            <div className={CSS.modalTitle}>用量与延迟</div>
            <div className={CSS.modalSummary}>
              只统计本机经 dsh-dumate-connect 发出的请求 · 保留 7 天 · 不上传
            </div>
          </div>
          <button type="button" className={CSS.close} aria-label="关闭" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className={CSS.modalBody}>
          {error !== undefined ? <p className={CSS.error}>{error}</p> : null}
          {usage === undefined && error === undefined ? <p className={CSS.loading}>读取中…</p> : null}

          {usage?.enabled === false
            ? <p className={CSS.hint}>宿主没有提供用量账本（插件版本过旧）。</p>
            : null}

          {usage !== undefined && usage.enabled !== false && empty
            ? <p className={CSS.hint}>还没有记录：用搭子模型发一条消息后再打开这里。</p>
            : null}

          {usage !== undefined && today !== undefined && !empty
            ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div>
                  <div style={{ fontSize: '12px', fontWeight: 600, color: LABEL_PRIMARY, marginBottom: '6px' }}>今日</div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: '8px' }}>
                    <Stat label="请求" value={String(today.requests)} hint={
                      [
                        today.errors > 0 ? `${today.errors} 次失败` : '全部成功',
                        today.cancelled === undefined ? null : `${today.cancelled} 次已停止`,
                      ].filter(Boolean).join(' · ')
                    } />
                    <Stat label="首字延迟" value={formatMs(today.medianTtftMs)} hint={today.avgTtftMs === undefined ? undefined : `平均 ${formatMs(today.avgTtftMs)}`} />
                    <Stat label="缓存命中" value={formatPercent(today.cacheHitRatio)} hint={today.cacheReadTokens === undefined ? '无缓存命中' : `${formatTokens(today.cacheReadTokens)} tokens`} />
                    <Stat label="Token" value={formatTokens(today.totalTokens)} hint={`入 ${formatTokens(today.inputTokens)} · 出 ${formatTokens(today.outputTokens)}`} />
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: '12px', fontWeight: 600, color: LABEL_PRIMARY, marginBottom: '6px' }}>今日 token 构成</div>
                  <CacheBar usage={usage} />
                </div>

                <div>
                  <div style={{ fontSize: '12px', fontWeight: 600, color: LABEL_PRIMARY, marginBottom: '6px' }}>最近请求的首字延迟</div>
                  <TtftChart entries={usage.recent ?? []} />
                </div>

                <div>
                  <div style={{ fontSize: '12px', fontWeight: 600, color: LABEL_PRIMARY, marginBottom: '6px' }}>最近 7 天 token 用量</div>
                  <DailyChart usage={usage} />
                </div>

                <div>
                  <div style={{ fontSize: '12px', fontWeight: 600, color: LABEL_PRIMARY, marginBottom: '6px' }}>按入口</div>
                  <ModelTable usage={usage} />
                  <div style={{ fontSize: '10px', color: LABEL_TERTIARY, marginTop: '4px' }}>
                    这里按你选的入口汇总；网关实际挑了谁，见下方「最近请求」每行第二行小字。
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: '12px', fontWeight: 600, color: LABEL_PRIMARY, marginBottom: '6px' }}>最近请求</div>
                  <RecentTable entries={usage.recent ?? []} />
                </div>
              </div>
            )
            : null}
        </div>
      </div>
    </div>,
    document.body,
  )
}
