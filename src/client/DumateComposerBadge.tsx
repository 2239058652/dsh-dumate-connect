/**
 * 输入框右侧徽标：选中 `dumate` 路由的模型时才出现，点开显示账号、积分与当前模型。
 *
 * 不轮询：只有弹窗打开时才请求一次；关掉就丢弃读数，下次打开重新取。
 *
 * @module dsh-dumate-connect/client/DumateComposerBadge
 */

import type * as React from 'react'
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { claimCheckIn, fetchStatus, formatPoints, formatWindow } from './status.ts'
import type { DumateStatus } from './status.ts'
import { CSS, ensureStyles } from './styles.ts'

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
      const value = await fetchStatus(signal)
      if (signal?.aborted === true) return
      setStatus(value)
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
      if (root.current !== null && !root.current.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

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
        <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
          <path
            d="M2.5 4.2c0-.94.76-1.7 1.7-1.7h7.6c.94 0 1.7.76 1.7 1.7v4.6c0 .94-.76 1.7-1.7 1.7H7.3L5 12.6v-2.1H4.2c-.94 0-1.7-.76-1.7-1.7V4.2Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          <circle cx="5.9" cy="6.6" r=".9" fill="currentColor" />
          <circle cx="8" cy="6.6" r=".9" fill="currentColor" />
          <circle cx="10.1" cy="6.6" r=".9" fill="currentColor" />
        </svg>
        <span>搭子</span>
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
                    <div className={CSS.modelMeta}>{modelId ?? '-'}</div>
                    {model === undefined
                      ? null
                      : (
                        <div className={CSS.modelMeta}>
                          上下文 {formatWindow(model.contextWindow)} · 输出 {formatWindow(model.maxTokens)}
                          {model.vision ? ' · 图片' : ''}
                          {model.reasoning ? ' · 思考' : ''}
                        </div>
                      )}
                  </div>

                  {signedIn ? null : <p className={CSS.panelFoot}>未登录：运行 node scripts/login.mjs 写入登录态。</p>}
                </>
              )}

            <p className={CSS.panelFoot}>直连官方网关 · 消耗搭子积分 · 不走智能路由</p>
          </div>
        )
        : null}
    </div>
  )
}
