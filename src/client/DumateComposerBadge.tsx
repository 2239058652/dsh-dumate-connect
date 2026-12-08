/**
 * 输入框右侧徽标：选中 `dumate` 路由的模型时才出现，点开显示账号、积分与当前模型。
 *
 * 不轮询：只有弹窗打开时才请求一次；关掉就丢弃读数，下次打开重新取。
 *
 * @module dsh-dumate-connect/client/DumateComposerBadge
 */

import type * as React from 'react'
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { claimCheckIn, fetchStatus, fetchUsage, formatMs, formatPercent, formatPoints, formatTokens, formatWindow } from './status.ts'
import type { DumateStatus, DumateUsage } from './status.ts'
import { CSS, ensureStyles } from './styles.ts'
import { DUMATE_ICON_DATA_URI } from './dumate-icon.ts'
import { UsageModal } from './UsageModal.tsx'

/** 只读模型选择目录里本徽标用到的两个方法，避免为一个字段引入整包依赖。 */
export interface ModelSelectionStore {
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => { current: { provider: string; model?: string } | null } | undefined
}

export interface DumateComposerBadgeProps {
  /** 输入框当前是否禁止交互（宿主注入的标准槽位属性）。 */
  locked?: boolean
  /** 告诉工具栏这个控件要不要占满一行（弹窗式控件永远 false）。 */
  onActiveChange?: (active: boolean) => void
  /** 当前会话 id（标准槽位属性）。 */
  sessionId?: string
  directoryFor?: (sessionId: string) => ModelSelectionStore | undefined
}

/** 本插件注册的 provider 路由。 */
const PROVIDER_ROUTE = 'dumate'

export function DumateComposerBadge({ locked, directoryFor, sessionId }: DumateComposerBadgeProps): React.JSX.Element | null {
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<DumateStatus | undefined>(undefined)
  const [usage, setUsage] = useState<DumateUsage | undefined>(undefined)
  const [usageOpen, setUsageOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [busyCheckIn, setBusyCheckIn] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const root = useRef<HTMLDivElement | null>(null)
  const panelId = useId()

  useEffect(() => {
    ensureStyles()
  }, [])

  const directory = sessionId === undefined ? undefined : directoryFor?.(sessionId)
  const current = useSyncExternalStore(
    useCallback((listener: () => void) => directory?.subscribe(listener) ?? (() => undefined), [directory]),
    useCallback(() => directory?.getSnapshot()?.current ?? null, [directory]),
  )
  const mine = current?.provider === PROVIDER_ROUTE

  // 切走模型时关掉弹窗，避免它描述一个已经不在使用的模型。
  useEffect(() => {
    if (!mine) setOpen(false)
  }, [mine])

  const load = useCallback(async (signal?: AbortSignal): Promise<void> => {
    setBusy(true)
    setError(undefined)
    try {
      const [value, usageValue] = await Promise.all([
        fetchStatus(signal),
        fetchUsage(signal).catch(() => undefined),
      ])
      if (signal?.aborted === true) return
      setStatus(value)
      setUsage(usageValue)
    } catch (failure: unknown) {
      if (signal?.aborted === true) return
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      if (signal?.aborted !== true) setBusy(false)
    }
  }, [])

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    void load(controller.signal)
    return () => {
      controller.abort()
    }
  }, [open, load])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      // 用量明细是 portal 出去的独立弹窗：点它不该顺带关掉这一层
      if (usageOpen) return
      if (root.current !== null && !root.current.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !usageOpen) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open, usageOpen])

  if (!mine) return null

  const modelId = current?.model
  const model = status?.models.find((item) => item.id === modelId)
  const signedIn = status?.signedIn === true
  const checkIn = status?.checkIn
  const checkedToday = checkIn?.claimedToday === true

  const checkInNow = async (): Promise<void> => {
    setBusyCheckIn(true)
    setError(undefined)
    try {
      await claimCheckIn()
      await load()
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusyCheckIn(false)
    }
  }

  return (
    <div className={CSS.badgeRoot} ref={root}>
      <button
        type="button"
        className={open ? `${CSS.badgeButton} ${CSS.badgeButtonOpen}` : CSS.badgeButton}
        aria-label="百度搭子状态"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        title="百度搭子 · 账号与积分"
        disabled={locked === true}
        onClick={() => setOpen((value) => !value)}
      >
        {/* 百度搭子官方图标；内联 data URI，跨域拉 now.bdstatic.com 会被浏览器拦。 */}
        <img
          src={DUMATE_ICON_DATA_URI}
          alt=""
          aria-hidden="true"
          style={{ width: 14, height: 14, display: 'block', flex: 'none' }}
        />
      </button>

      {open
        ? (
          <div className={CSS.panel} id={panelId} role="dialog" aria-label="百度搭子状态">
            <div className={CSS.panelHead}>
              <span className={CSS.panelTitle}>百度搭子 DuMate</span>
              <button
                type="button"
                className={CSS.close}
                aria-label="刷新"
                title="刷新"
                disabled={busy}
                onClick={() => void load()}
              >
                {busy ? '…' : '↻'}
              </button>
            </div>

            {error !== undefined ? <p className={CSS.error}>{error}</p> : null}

            {status === undefined
              ? <p className={CSS.loading}>读取中…</p>
              : (
                <>
                  <div className={CSS.group}>
                    <div className={CSS.row}>
                      <span className={CSS.rowLabel}>账号</span>
                      <span className={CSS.rowValue}>{status.account?.name ?? '-'}</span>
                    </div>
                    <div className={CSS.row}>
                      <span className={CSS.rowLabel}>订阅</span>
                      <span className={CSS.rowValue}>{status.subscribed === true ? '已开通（积分计费）' : '-'}</span>
                    </div>
                    <div className={CSS.row}>
                      <span className={CSS.rowLabel}>积分</span>
                      <span className={CSS.rowValue}>
                        {status.points === undefined
                          ? '-'
                          : `${formatPoints(status.points.balance)} / ${formatPoints(status.points.total)}`}
                      </span>
                    </div>
                    <div className={CSS.row}>
                      <span className={CSS.rowLabel}>签到</span>
                      <span className={CSS.rowValue}>
                        {checkIn === undefined
                          ? '-'
                          : `累计 ${checkIn.days} 天 · ${formatPoints(checkIn.points)} 积分`}
                      </span>
                    </div>
                  </div>

                  {checkIn !== undefined && !checkedToday
                    ? (
                      <button
                        type="button"
                        className={CSS.checkinButton}
                        disabled={busyCheckIn || !signedIn}
                        onClick={() => void checkInNow()}
                      >
                        {busyCheckIn ? '领取中…' : '领取今日签到积分'}
                      </button>
                    )
                    : null}

                  <div className={CSS.modelBox}>
                    <div className={CSS.modelName}>{model?.name ?? modelId ?? '未知模型'}</div>
                    <div className={CSS.modelMeta}>
                      {modelId ?? '-'}
                      {' · 上下文 '}
                      {formatWindow(model?.contextWindow ?? 0)}
                      {' · 输出 '}
                      {formatWindow(model?.maxTokens ?? 0)}
                    </div>
                    {model === undefined
                      ? null
                      : (
                        <div className={CSS.modelMeta}>
                          {[model.vision ? '支持图片' : '纯文本', model.reasoning ? '可关思考' : '无思考开关'].join(' · ')}
                        </div>
                      )}
                  </div>

                  <UsageBlock usage={usage} onOpen={() => setUsageOpen(true)} />

                  {signedIn ? null : <p className={CSS.panelFoot}>未登录：运行 node scripts/login.mjs 写入登录态。</p>}
                </>
              )}

            <p className={CSS.panelFoot}>直连官方网关 · 消耗搭子积分 · 走官方 Auto 路由</p>
          </div>
        )
        : null}

      {usageOpen ? <UsageModal onClose={() => setUsageOpen(false)} /> : null}
    </div>
  )
}

/**
 * 弹窗里的用量块：只看「这一次」和「今天」，其余细节交给完整弹窗。
 *
 * 为什么单独抽出来：徽标弹窗宽 300px，塞图表会挤成一团；这里只回答两个问题
 * ——上一次多慢、今天花了多少。
 */
function UsageBlock({ usage, onOpen }: { usage: DumateUsage | undefined; onOpen: () => void }): React.JSX.Element {
  const last = usage?.last
  const today = usage?.today
  const hasAny = last !== undefined || (today !== undefined && today.requests > 0)

  return (
    <div className={CSS.usageBox}>
      <div className={CSS.usageHead}>
        <span>用量</span>
        <button type="button" className={CSS.usageLink} onClick={onOpen}>
          明细 ›
        </button>
      </div>

      {hasAny
        ? (
          <>
            {last === undefined
              ? null
              : (
                <div className={CSS.usageLine}>
                  <span className={CSS.rowLabel}>上一次</span>
                  <span className={CSS.usageValue}>
                    {last.ok === true
                      ? formatMs(last.ttftMs)
                      : last.cancelled === true
                        ? '已停止'
                        : '失败'}
                    <span className={CSS.usageDim}>{` 首字 · 共 ${formatMs(last.totalMs)}`}</span>
                  </span>
                </div>
              )}
            {last?.realModel === undefined
              ? null
              : (
                <div className={CSS.usageLine}>
                  <span className={CSS.rowLabel}>实际模型</span>
                  <span className={CSS.usageReal} title={last.realModel}>
                    {last.realModelName !== undefined && last.realModelName !== ''
                      ? last.realModelName
                      : last.realModel}
                  </span>
                </div>
              )}
            {today === undefined || today.requests === 0
              ? null
              : (
                <>
                  <div className={CSS.usageLine}>
                    <span className={CSS.rowLabel}>今日</span>
                    <span className={CSS.usageValue}>
                      {`${today.requests} 次`}
                      {today.errors > 0 ? <span className={CSS.usageBad}>{` · ${today.errors} 败`}</span> : null}
                      <span className={CSS.usageDim}>{` · ${formatTokens(today.totalTokens)} tokens`}</span>
                    </span>
                  </div>
                  <div className={CSS.usageLine}>
                    <span className={CSS.rowLabel}>缓存</span>
                    <span className={CSS.usageValue}>
                      {formatPercent(today.cacheHitRatio)}
                      <span className={CSS.usageDim}>{` 命中 · 首字中位 ${formatMs(today.medianTtftMs)}`}</span>
                    </span>
                  </div>
                </>
              )}
          </>
        )
        : <p className={CSS.usageEmpty}>还没有记录，发一条消息后再看。</p>}
    </div>
  )
}
