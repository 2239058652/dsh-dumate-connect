/**
 * 设置页卡片：账号状态 + 签到 + 模型开关 + 换 Cookie + 模型探测。
 *
 * 模型列表照 dsh-lingxi-connect 的做法：表头 + 网格行 + 原生 checkbox，
 * 行内只有 7px 上下留白，禁用行整体压到 45% 透明度。
 *
 * 写操作一律等服务端结果回来再重拉 status，不做乐观更新。
 *
 * @module dsh-dumate-connect/client/DumateCard
 */

import type * as React from 'react'
import { useCallback, useEffect, useState } from 'react'
import {
  claimCheckIn,
  fetchPoints,
  fetchStatus,
  formatPoints,
  formatRemaining,
  formatStamp,
  formatWindow,
  packSourceLabel,
  refreshModels,
  samplePoints,
  saveCredential,
  setModelDisabled,
  shortDay,
} from './status.ts'
import type { DumatePack, DumatePoints, DumateStatus } from './status.ts'
import { CSS, ensureStyles } from './styles.ts'
import { UsageModal } from './UsageModal.tsx'

/**
 * 宿主的 `react-dom`。
 *
 * 客户端 bundle 是 CJS，`require('react-dom')` 由 DSH 模块加载器提供（与
 * `dsh-connect-hub` / `dsh-codearts-connect` 同一取法）。弹窗必须挂到 body：
 * 设置卡片在可滚动面板里，祖先一旦带 `transform`/`filter`，`position: fixed`
 * 就会相对那个祖先定位，弹窗会跑出视口。
 */
declare const require: (id: string) => unknown

const createPortal = (require('react-dom') as {
  createPortal: (children: React.ReactNode, container: Element | DocumentFragment) => React.ReactPortal
}).createPortal

/** 表格列宽：id / 名称 / 上下文 / 输出 / 能力 / 启用。 */
const GRID = 'minmax(170px, 1.3fr) minmax(120px, 1fr) 76px 76px 96px 52px'

const ELLIPSIS: React.CSSProperties = {
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
}

const MONO: React.CSSProperties = {
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  fontSize: '11px',
}

/** 与 styles.ts 同名的主题变量，表格用内联样式所以在这里取一次。 */
const CSS_VAR = {
  labelPrimary: 'var(--dsw-alias-label-primary, #1f1f1f)',
  labelSecondary: 'var(--dsw-alias-label-secondary, #5c5c5c)',
  border: 'var(--dsw-alias-border-l2, #e5e5e5)',
  bgLayer2: 'var(--dsw-alias-bg-layer-2, #f5f5f5)',
  brand: 'var(--dsw-alias-brand-primary, #1677ff)',
  danger: 'var(--dsw-alias-label-error, #c4314b)',
} as const

/** 积分包明细表的四列：来源 / 获取时间 / 剩余 / 到期。 */
const PACK_GRID = 'minmax(200px, 1.6fr) minmax(150px, 1fr) minmax(140px, 1fr) minmax(220px, 1.4fr)'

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
 */function PackTable({ packs }: { packs: readonly DumatePack[] }): React.JSX.Element {
  return (
    <div style={{ border: `1px solid ${CSS_VAR.border}`, borderRadius: '8px', overflow: 'hidden' }}>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: PACK_GRID,
          gap: '12px',
          padding: '8px 14px',
          fontSize: '12px',
          fontWeight: 600,
          color: CSS_VAR.labelSecondary,
          borderBottom: `1px solid ${CSS_VAR.border}`,
          background: CSS_VAR.bgLayer2,
          position: 'sticky',
          top: 0,
          zIndex: 1,
        }}
      >
        <span>来源</span>
        <span>获取时间</span>
        <span>剩余</span>
        <span>到期</span>
      </div>
      {packs.map((pack, index) => {
        const left = formatRemaining(pack.expireAt)
        // 快到期（一天内）用错误色：这是唯一需要用户现在就行动的信号。
        const urgent = left !== undefined && (left === '已过期' || left.includes('小时') || left.includes('分钟'))
        return (
          <div
            key={`${pack.kind}:${pack.packageType}:${pack.source}:${pack.expireAt ?? index}:${index}`}
            style={{
              display: 'grid',
              gridTemplateColumns: PACK_GRID,
              gap: '12px',
              padding: '7px 14px',
              fontSize: '12px',
              alignItems: 'center',
              borderBottom: index === packs.length - 1 ? 'none' : `1px solid ${CSS_VAR.border}`,
              opacity: pack.status !== '' && pack.status !== 'active' ? 0.5 : 1,
            }}
          >
            <span style={{ ...ELLIPSIS, color: CSS_VAR.labelPrimary }}>
              {packSourceLabel(pack.source)}
              <span className={CSS.tag}>{pack.packageType || pack.kind}</span>
            </span>
            {/* 上游没给 startDate 时显示 `-`，不要用到期时间冒充 */}
            <span style={{ color: CSS_VAR.labelSecondary }}>{formatStamp(pack.startAt)}</span>
            <span style={{ color: CSS_VAR.labelPrimary }}>
              {formatPoints(pack.remain)} / {formatPoints(pack.total)}
            </span>
            <span style={{ color: urgent ? CSS_VAR.danger : CSS_VAR.labelSecondary }}>
              {formatStamp(pack.expireAt)}
              {left === undefined ? null : `　(${left})`}
            </span>
          </div>
        )
      })}
    </div>
  )
}

/**
 * 积分明细弹窗。
 *
 * 明细有 21 个包起步（每天签到各一笔），铺在设置卡片里会把整页拉长到要滚屏，
 * 而日常真正要看的只有「还剩多少」这一行 —— 所以明细收进弹窗，卡片上只留余额与入口。
 *
 * Esc 与点遮罩都能关；打开时锁 body 滚动，避免背景跟着滚。
 */
function PacksModal({
  packs,
  balance,
  onClose,
}: {
  packs: readonly DumatePack[]
  balance: string | undefined
  onClose: () => void
}): React.JSX.Element {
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

  // 到期最早的排最前（上游已排过一次，这里兜底，顺序变了也照样先看快的）
  const sorted = [...packs].sort((a, b) => (a.expireAt ?? Infinity) - (b.expireAt ?? Infinity))

  return createPortal(
    <div
      className={CSS.mask}
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className={CSS.modal} role="dialog" aria-modal="true" aria-label="积分明细">
        <div className={CSS.modalHead}>
          <div>
            <div className={CSS.modalTitle}>积分明细</div>
            <div className={CSS.modalSummary}>
              {balance === undefined ? `${sorted.length} 个包` : `剩余 ${balance} · ${sorted.length} 个包`}
            </div>
          </div>
          <button type="button" className={CSS.close} aria-label="关闭" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className={CSS.modalBody}>
          <PointsSection onSampled={() => { /* 采样后包表不变，无需刷新卡片 */ }} />
          <PackTable packs={sorted} />
        </div>
      </div>
    </div>,
    document.body,
  )
}

/**
 * 积分消耗推算：每天用了多少。
 *
 * 上游没有按次积分账目（`quota_overview` 只给每个包的累计已用），所以这里的数字
 * 是「相邻两次余额采样的差值」。卡片上标明「推算」并给出采样时间点，
 * 不当精确账目展示。
 */
function PointsSection({ onSampled }: { onSampled: () => void }): React.JSX.Element {
  const [points, setPoints] = useState<DumatePoints | undefined>(undefined)
  const [sampling, setSampling] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)

  useEffect(() => {
    const controller = new AbortController()
    void fetchPoints(controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setPoints(value)
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : String(failure))
      })
    return () => controller.abort()
  }, [])

  const runSample = async (): Promise<void> => {
    setSampling(true)
    setError(undefined)
    try {
      await samplePoints()
      setPoints(await fetchPoints())
      onSampled()
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setSampling(false)
    }
  }

  const days = points?.days ?? []
  const peak = Math.max(1, ...days.map((day) => day.spent))

  return (
    <div className={CSS.pointsBox}>
      <div className={CSS.pointsHead}>
        <span>每日消耗（推算）</span>
        <button type="button" className={CSS.checkinButton} disabled={sampling} onClick={() => void runSample()}>
          {sampling ? '采样中…' : '立即采样'}
        </button>
      </div>

      {error === undefined ? null : <p className={CSS.error}>{error}</p>}

      {points === undefined
        ? <p className={CSS.hint}>读取中…</p>
        : points.enabled !== true
          ? <p className={CSS.hint}>未启用</p>
          : (
            <>
              {days.length === 0
                ? <p className={CSS.hint}>还没有采样记录。发一条消息，或点「立即采样」建立基准。</p>
                : (
                  <div className={CSS.pointsChart}>
                    {days.map((day) => (
                      <div key={day.date} className={CSS.pointsBar}>
                        <span className={CSS.pointsBarValue}>{day.spent > 0 ? day.spent : ''}</span>
                        <div
                          className={CSS.pointsBarFill}
                          style={{ height: `${Math.max(2, Math.round((day.spent / peak) * 40))}px` }}
                          title={`${day.date} · 消耗 ${day.spent} · 获得 ${day.gained}`
                            + `${day.expired > 0 ? ` · 过期 ${day.expired}` : ''} · 采样 ${day.samples} 次`}
                        />
                        <span className={CSS.pointsBarLabel}>{shortDay(day.date)}</span>
                      </div>
                    ))}
                  </div>
                )}

              <p className={CSS.hint}>
                {points.window === undefined
                  ? null
                  : `近 7 天合计：消耗 ${formatPoints(points.window.spent)}`
                    + ` · 获得 ${formatPoints(points.window.gained)}`
                    + (points.window.expired > 0 ? ` · 过期 ${formatPoints(points.window.expired)}` : '')}
              </p>
              <p className={CSS.hint}>
                上游只给余额、没有按次账单，这里是相邻两次余额采样的差值：间隔内的消耗会算在后一次，
                并发请求无法拆分，积分包到期单独记为「过期」不计消耗。
                {points.current === undefined ? '' : ` 最近采样 ${formatStamp(points.current.at)}。`}
              </p>
            </>
          )}
    </div>
  )
}

export function DumateCard(): React.JSX.Element {
  const [status, setStatus] = useState<DumateStatus | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const [busyId, setBusyId] = useState<string | undefined>(undefined)
  const [busyCheckIn, setBusyCheckIn] = useState(false)
  const [cookieOpen, setCookieOpen] = useState(false)
  const [cookieText, setCookieText] = useState('')
  const [saving, setSaving] = useState(false)
  const [packsOpen, setPacksOpen] = useState(false)
  const [usageOpen, setUsageOpen] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  useEffect(() => {
    ensureStyles()
  }, [])

  const load = useCallback(async (signal?: AbortSignal, fresh = false): Promise<void> => {
    try {
      const value = await fetchStatus(signal, { fresh })
      if (signal?.aborted === true) return
      setStatus(value)
      setError(undefined)
    } catch (failure: unknown) {
      if (signal?.aborted === true) return
      setError(failure instanceof Error ? failure.message : String(failure))
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => {
      controller.abort()
    }
  }, [load])

  const run = useCallback(
    async (key: string, action: () => Promise<unknown>, after?: () => void): Promise<void> => {
      setError(undefined)
      setBusyId(key)
      try {
        await action()
        after?.()
        await load(undefined, true)
      } catch (failure: unknown) {
        setError(failure instanceof Error ? failure.message : String(failure))
      } finally {
        setBusyId(undefined)
      }
    },
    [load],
  )

  const checkIn = status?.checkIn
  const checkedToday = checkIn?.claimedToday === true
  const signedIn = status?.signedIn === true
  const models = status?.models ?? []
  const pending = busyId !== undefined

  const checkInNow = async (): Promise<void> => {
    setBusyCheckIn(true)
    setError(undefined)
    try {
      await claimCheckIn()
      await load(undefined, true)
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusyCheckIn(false)
    }
  }

  const saveCookie = async (): Promise<void> => {
    setSaving(true)
    setError(undefined)
    try {
      await saveCredential(cookieText)
      setCookieText('')
      setCookieOpen(false)
      await load(undefined, true)
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setSaving(false)
    }
  }

  /** 让宿主模型选择器重读一次清单。清单固定，这一步不访问上游。 */
  const runRefreshModels = async (): Promise<void> => {
    setRefreshing(true)
    setError(undefined)
    try {
      await refreshModels()
      await load(undefined, true)
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <div className={CSS.card}>
      <div className={CSS.head}>
        <div>
          <div className={CSS.title}>百度搭子 DuMate</div>
          <div className={CSS.sub}>
            官方路由（Auto / L1 / L2）· 实际模型见下方 · 计费按搭子积分
          </div>
        </div>
        <div className={CSS.headActions}>
          {status?.packs === undefined || status.packs.length === 0
            ? null
            : (
              <button
                type="button"
                className={CSS.checkinButton}
                onClick={() => setPacksOpen(true)}
                title="积分分池明细：每个包的来源、剩余与到期"
              >
                {`积分明细 ${status.packs.length}`}
              </button>
            )}
          <button
            type="button"
            className={CSS.checkinButton}
            onClick={() => setUsageOpen(true)}
            title="首字延迟、缓存占比与本地用量账本"
          >
            用量
          </button>
          <button
            type="button"
            className={CSS.checkinButton}
            aria-label="刷新状态"
            title="刷新状态（跳过 30 秒缓存）"
            onClick={() => void load(undefined, true)}
          >
            ↻
          </button>
          <span className={`${CSS.state} ${signedIn ? CSS.stateOk : CSS.stateBad}`}>
            {status === undefined ? '读取中' : signedIn ? '已登录' : '未登录'}
          </span>
        </div>
      </div>

      {status === undefined
        ? <p className={CSS.loading}>正在读取登录态与积分…</p>
        : (
          <div className={CSS.grid}>
            <div className={CSS.cell}>
              <div className={CSS.cellLabel}>账号</div>
              <div className={CSS.cellValue}>{status.account?.name ?? '-'}</div>
            </div>
            <div className={CSS.cell}>
              <div className={CSS.cellLabel}>订阅</div>
              <div className={CSS.cellValue}>{status.subscribed === true ? '已开通' : '-'}</div>
            </div>
            <div className={CSS.cell}>
              <div className={CSS.cellLabel}>剩余积分</div>
              <div className={CSS.cellValue}>
                {status.points === undefined ? '-' : `${formatPoints(status.points.balance)} / ${formatPoints(status.points.total)}`}
              </div>
            </div>
          </div>
        )}

      {packsOpen && status?.packs !== undefined && status.packs.length > 0
        ? (
          <PacksModal
            packs={status.packs}
            balance={status.points === undefined ? undefined : formatPoints(status.points.balance)}
            onClose={() => setPacksOpen(false)}
          />
        )
        : null}

      {usageOpen ? <UsageModal onClose={() => setUsageOpen(false)} /> : null}

      <div className={CSS.checkin}>
        <span>每日签到</span>
        <span className={CSS.checkinText}>
          {checkIn === undefined
            ? '—'
            : `累计 ${checkIn.days} 天 · ${formatPoints(checkIn.points)} 积分${checkedToday ? ' · 今日已领' : ''}`}
        </span>
        <button
          type="button"
          className={CSS.checkinButton}
          disabled={!signedIn || busyCheckIn || checkedToday}
          onClick={() => void checkInNow()}
        >
          {checkedToday ? '今日已领取' : busyCheckIn ? '领取中…' : '领取'}
        </button>
      </div>

      {error !== undefined ? <p className={CSS.error}>{error}</p> : null}
      {status?.error !== undefined ? <p className={CSS.error}>{status.error}</p> : null}
      {signedIn === false && status?.error !== undefined
        ? (
          <p className={CSS.hint}>
            登录态失效或未登录：点下面「更换 Cookie」，粘贴 console.bce.baidu.com 请求头里的 Cookie 即可，不用重启。
          </p>
        )
        : null}

      <div className={CSS.section}>
        <div className={CSS.sectionHead}>
          <span>模型</span>
          <span className={CSS.count}>
            {status?.enabledCount ?? 0} / {status?.totalModelCount ?? 0} 启用
          </span>
        </div>

        <div className={CSS.tools}>
          <button
            type="button"
            className={CSS.checkinButton}
            disabled={refreshing || !signedIn}
            onClick={() => void runRefreshModels()}
            title="模型列表固定为三个官方路由入口；此按钮让宿主模型选择器重读一次"
          >
            {refreshing ? '刷新中…' : '刷新模型列表'}
          </button>
          <span className={CSS.hint}>
            入口名 ≠ 实际模型：网关按路由在内部挑模型，结果在响应头里，见下方「最近一次实际模型」。
          </span>
        </div>

        {status?.realModel === undefined
          ? null
          : (
            <p className={CSS.hint}>
              {'最近一次实际模型：'}
              <strong>{status.realModel.name !== '' ? status.realModel.name : status.realModel.id}</strong>
              {status.realModel.name !== '' ? `（${status.realModel.id}）` : ''}
              {` ← 请求入口 ${status.realModel.requested}`}
              {status.realModel.remainingTokens === undefined
                ? ''
                : ` · 剩余额度 ${(status.realModel.remainingTokens / 1_000_000).toFixed(1)}M tokens`}
            </p>
          )}

        <div style={{ border: `1px solid ${CSS_VAR.border}`, borderRadius: '8px', overflow: 'hidden' }}>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: GRID,
              gap: '12px',
              padding: '8px 14px',
              fontSize: '12px',
              fontWeight: 600,
              color: CSS_VAR.labelSecondary,
              borderBottom: `1px solid ${CSS_VAR.border}`,
              background: CSS_VAR.bgLayer2,
            }}
          >
            <span>模型 id</span>
            <span>名称</span>
            <span>上下文</span>
            <span>输出</span>
            <span>能力</span>
            <span style={{ textAlign: 'center' }}>启用</span>
          </div>

          {models.map((model, index) => (
            <div
              key={model.id}
              style={{
                display: 'grid',
                gridTemplateColumns: GRID,
                gap: '12px',
                padding: '7px 14px',
                fontSize: '12px',
                borderBottom: index === models.length - 1 ? 'none' : `1px solid ${CSS_VAR.border}`,
                alignItems: 'center',
                opacity: model.disabled ? 0.45 : 1,
              }}
            >
              <code style={{ ...MONO, ...ELLIPSIS, color: CSS_VAR.labelPrimary }} title={model.id}>
                {model.id}
              </code>
              <span style={{ ...ELLIPSIS, color: CSS_VAR.labelPrimary }} title={model.name}>
                {model.name}
              </span>
              <span style={{ color: CSS_VAR.labelSecondary }}>{formatWindow(model.contextWindow)}</span>
              <span style={{ color: CSS_VAR.labelSecondary }}>{formatWindow(model.maxTokens)}</span>
              <span style={{ color: CSS_VAR.labelSecondary }}>
                {[model.vision ? '图片' : null, model.reasoning ? '思考' : null].filter(Boolean).join(' · ') || '—'}
              </span>
              <span style={{ display: 'flex', justifyContent: 'center' }}>
                <input
                  type="checkbox"
                  checked={!model.disabled}
                  disabled={pending}
                  onChange={(event) => void run(model.id, () => setModelDisabled(model.id, !event.target.checked))}
                  title={model.disabled ? '已从模型选择器隐藏' : '在模型选择器中显示'}
                  style={{ cursor: pending ? 'wait' : 'pointer', width: '15px', height: '15px', accentColor: CSS_VAR.brand }}
                />
              </span>
            </div>
          ))}
        </div>
      </div>

      <div className={CSS.tools}>
        <button type="button" className={CSS.checkinButton} onClick={() => setCookieOpen((open) => !open)}>
          {cookieOpen ? '取消更换 Cookie' : '更换 Cookie'}
        </button>
      </div>

      {cookieOpen
        ? (
          <div className={CSS.editor}>
            <textarea
              className={CSS.textarea}
              rows={4}
              spellCheck={false}
              placeholder="粘贴 console.bce.baidu.com 请求头里的 Cookie 整行（需含 bce-sessionid）"
              value={cookieText}
              onChange={(event) => setCookieText(event.target.value)}
            />
            <div className={CSS.tools}>
              <button
                type="button"
                className={CSS.checkinButton}
                disabled={saving || cookieText.trim() === ''}
                onClick={() => void saveCookie()}
              >
                {saving ? '验证中…' : '验证并保存'}
              </button>
            </div>
          </div>
        )
        : null}
    </div>
  )
}
