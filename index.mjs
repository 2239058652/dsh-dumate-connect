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
import { DumateModelStore, dumateModelsPath } from './lib/model-store.mjs'
import { DumateUsageLedger } from './lib/usage.mjs'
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
 * `disabledModels` 已搬到 `.dumate-models.json`（见 `DumateModelStore`），
 * 这里只留作一次性迁移的来源；`extraModels` 仍然是普通配置。
 */
export const Config = Schema.object({
  disabledModels: Schema.array(Schema.string())
    .description('Deprecated: moved to .dumate-models.json (read once for migration)')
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
  // 本地用量账本：记首字延迟与 token，供设置卡片和徽标弹窗展示。
  // 卸载前把节流中未写盘的那批刷掉，否则最后几次请求会丢。
  const ledger = new DumateUsageLedger({ logger: ctx.logger })
  ctx.effect(() => () => ledger.flush())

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

  /**
   * 模型禁用清单。
   *
   * 读**插件自己的文件**（内存副本），不再读 settings —— settings 文档被重置时
   * 整条 entry 会消失，schema 默认值（空数组 = 全部启用）会把用户的禁用静默抹掉。
   */
  const modelStore = new DumateModelStore(dumateModelsPath())
  const disabledModels = () => modelStore.blocked()
  const extraModels = () => {
    const value = readField(config?.extraModels)
    if (!Array.isArray(value)) return []
    return value.filter((id) => typeof id === 'string' && id !== '')
  }
  // 先把清单读进内存、搬一次旧配置，再建目录快照：否则第一次选择器查询会把
  // 全部模型发出去（空清单 = 全部启用），禁用看起来像没生效。
  modelStore.loadSync()
  // 老版本把清单存在 profile 的 `disabledModels` 里。搬一次，否则升级后
  // 用户会看到所有模型又回来了。只在文件还不存在时搬：文件存在但清单为空，
  // 说明用户后来把模型全启用了，再搬旧的会把他的选择改回去。
  if (!modelStore.hasFile()) {
    const legacy = readField(config?.disabledModels)
    if (Array.isArray(legacy) && legacy.length > 0) {
      void modelStore
        .save(legacy)
        .then(() => {
          catalog.setBlocked(modelStore.blocked())
          ctx.logger.info(
            `dsh-dumate-connect: migrated ${legacy.length} disabled model(s) from settings to ${dumateModelsPath()}`,
          )
        })
        .catch((error) => ctx.logger.warn('dsh-dumate-connect: 迁移模型禁用清单失败', error))
    }
  }
  catalog.setExtra(extraModels())
  catalog.setBlocked(disabledModels())

  /**
   * 目录变了之后必须做的一件事。
   *
   * dumate 的 adapter 直接读 `catalog`（`getModels` 每次调用都重算），所以没有
   * 内部快照要重建；但前端模型选择器监听 `llm/models-updated(provider)`，
   * 收到才重新拉 `listModels()`。不广播的话界面要手动刷新才看得到。
   */
  const announceModels = () => {
    ctx.events.emit('llm/models-updated', PROVIDER_ID)
  }

  const settings = {
    blockedIds: () => catalog.blockedIds(),
    setBlocked: async (ids) => {
      // 先落盘，成功后再改内存目录：反过来做，写入失败时界面显示「已禁用」但重启就丢。
      await modelStore.save(ids)
      catalog.setBlocked(modelStore.blocked())
      announceModels()
    },
    extraIds: () => catalog.extraIds(),
    setExtra: async (ids) => {
      const service = ctx.get('settings')
      if (service?.update === undefined) throw new Error('settings 服务不可用')
      await service.update(resolveEntryId(ctx), { extraModels: ids })
      catalog.setExtra(ids)
    },
  }

  // 配置被改写（热重载、手改 cordis.patch.yml）时同步一次。禁用清单已搬到
  // 插件自己的文件，这里的 volatile 字段只剩一次性迁移的来源。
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
    ledger,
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
    registerDumateRoutes(webCtx, { auth, catalog, settings, ledger })
  })

  ctx.logger.info(
    `dsh-dumate-connect: 已注册 ${PROVIDER_ID} 路由（${catalog.current().length}/${MODELS.length} 个模型启用）`,
  )
}
