/**
 * dsh-dumate-connect 插件入口。
 *
 * 建 auth 单例、模型目录、注册 pi-ai adapter、挂同源路由供设置卡片和输入框徽标读写。
 * 没有 shim：DuMate 网关是原生 OpenAI 协议，token 走 `resolveApiKey` 逐请求解析。
 *
 * @module dsh-dumate-connect
 */

import Schema from '@deepseek-ai/schemastery'
import { DumateAuth } from './lib/auth.mjs'
import { DumateCatalog } from './lib/catalog.mjs'
import { createDumateAdapter } from './lib/adapter.mjs'
import { registerDumateRoutes } from './lib/web.mjs'
import { MODELS, PROVIDER_ID } from './lib/models.mjs'

/** Cordis 插件名（与 package.json / cordis.patch.yml 的 entry id 对齐）。 */
export const name = 'llm-dumate'

/** 注册 adapter 之前必须先有 llm 服务。 */
export const inject = ['llm']

/**
 * 插件配置。
 *
 * 只有一个字段：用户关掉的模型 id。存进 profile 的 `cordis.patch.yml`，
 * 重启后保持；卡片上的开关直接写这里。
 */
export const Config = Schema.object({
  disabledModels: Schema.array(Schema.string())
    .description('从 DSH 模型选择器里隐藏的模型 id；在插件页切换')
    .default([])
    .volatile(),
  extraModels: Schema.array(Schema.string())
    .description('通过探测额外加进目录的模型 id（只能来自参考清单）')
    .default([])
    .volatile(),
})

/** 一个配置字段：要么是裸值，要么是 loader 提交写入的引用。 */
function readField(value) {
  if (value === undefined) return undefined
  const ref = value
  return typeof ref?.get === 'function' ? ref.get() : value
}

/**
 * 写配置时用的 entry id。
 *
 * `settings.update(ns, ...)` 的 `ns` 是 cordis.patch.yml 里的 entry id，
 * 不是 settings namespace —— 传错会报 `No configurable plugin entry`。
 */
function resolveEntryId(ctx) {
  const fiber = ctx.fiber
  return fiber?.entry?.options?.id ?? 'llm-dumate'
}

export function apply(ctx, config = {}) {
  const auth = new DumateAuth({ logger: ctx.logger })
  const catalog = new DumateCatalog()

  // 每天领一次签到积分。接口对「今天已领」幂等，所以启动时试一次、之后每小时再看一眼
  // —— DSH 可能连着开好几天，只在启动时领会漏签。不阻塞加载，失败只记 debug 日志。
  const claimDailyBonus = () => {
    void auth
      .checkIn()
      .then((result) => {
        if (!result.justClaimed) return
        ctx.logger.info(
          `dsh-dumate-connect: 签到成功 +${result.gained} 积分（累计 ${result.days} 天 / ${result.points} 积分）`,
        )
      })
      .catch((error) => ctx.logger.debug('dsh-dumate-connect: 自动签到未执行', error?.message ?? error))
  }
  claimDailyBonus()
  const checkInTimer = setInterval(claimDailyBonus, 60 * 60 * 1000)
  checkInTimer.unref?.()
  ctx.effect(() => () => clearInterval(checkInTimer))

  const disabledModels = () => {
    const value = readField(config?.disabledModels)
    if (!Array.isArray(value)) return []
    return value.filter((id) => typeof id === 'string' && id !== '')
  }
  const extraModels = () => {
    const value = readField(config?.extraModels)
    if (!Array.isArray(value)) return []
    return value.filter((id) => typeof id === 'string' && id !== '')
  }
  catalog.setExtra(extraModels())
  catalog.setBlocked(disabledModels())

  const settings = {
    blockedIds: () => catalog.blockedIds(),
    setBlocked: async (ids) => {
      const service = ctx.get('settings')
      if (service?.update === undefined) throw new Error('settings 服务不可用')
      // 先落配置，成功后再改内存目录：反过来做，写入失败时界面显示「已禁用」但重启就丢。
      await service.update(resolveEntryId(ctx), { disabledModels: ids })
      catalog.setBlocked(ids)
    },
    extraIds: () => catalog.extraIds(),
    setExtra: async (ids) => {
      const service = ctx.get('settings')
      if (service?.update === undefined) throw new Error('settings 服务不可用')
      await service.update(resolveEntryId(ctx), { extraModels: ids })
      catalog.setExtra(ids)
    },
  }

  // 配置被改写（插件页开关、热重载、手改 cordis.patch.yml）时同步一次。
  ctx.effect(() =>
    ctx.on('loader/volatile-update', (paths) => {
      if (!Array.isArray(paths) || paths.length === 0) return
      catalog.setExtra(extraModels())
      catalog.setBlocked(disabledModels())
    }),
  )

  const { adapter } = createDumateAdapter({
    auth,
    catalog,
    // 不传这个，pi-ai 遇到图片会在出网前直接抛
    resolveAttachments: () => ctx.get('attachments'),
  })

  const releaseAdapter = ctx.llm.registerAdapter([PROVIDER_ID], adapter)
  const releaseDirectory = ctx.llm.registerConfigurableProviders([
    {
      provider: PROVIDER_ID,
      displayName: '百度搭子',
      settingsNs: 'dumate',
      settingsPath: [],
      declared: false,
    },
  ])

  ctx.effect(() => () => {
    releaseAdapter()
    releaseDirectory()
  })

  ctx.inject(['webServer'], (webCtx) => {
    registerDumateRoutes(webCtx, { auth, catalog, settings })
  })

  ctx.logger.info(
    `dsh-dumate-connect: 已注册 ${PROVIDER_ID} 路由（${catalog.current().length}/${MODELS.length} 个模型启用）`,
  )
}
