/**
 * dsh-dumate-connect 插件入口。
 *
 * 建 auth 单例、模型目录、注册 pi-ai adapter、挂同源路由供设置卡片和输入框徽标读写。
 * 没有 shim：DuMate 网关是原生 OpenAI 协议，token 走 `resolveApiKey` 逐请求解析。
 *
 * @module dsh-dumate-connect
 */

import Schema from '@deepseek-ai/schemastery'
import { DumateAuth, readStoredAuth } from './lib/auth.mjs'
import { DumateCatalog } from './lib/catalog.mjs'
import { DumateModelStore, dumateModelsPath } from './lib/model-store.mjs'
import { DumateUsageLedger } from './lib/usage.mjs'
import { DumateDiscovery } from './lib/discovery.mjs'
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
 * 这里只留作一次性迁移的来源。
 *
 * `extraModels` 是手工往目录里加模型 id 的入口（只能来自参考清单）。
 * 原先界面上有个「探测可用模型」按钮写这个字段，但它一次要打 22 个请求，
 * 而网关是按用户突发限流的 —— 点一次就可能把自己打进限流窗口，所以按钮删了，
 * 字段保留：真要加模型，改 `cordis.patch.yml` 里的 `extraModels` 即可。
 */
export const Config = Schema.object({
  disabledModels: Schema.array(Schema.string())
    .description('Deprecated: moved to .dumate-models.json (read once for migration)')
    .volatile(),
  extraModels: Schema.array(Schema.string())
    .description('额外加进目录的模型 id（只能来自参考清单 lib/reference.mjs）')
    .default([])
    .volatile(),
})

/** 一个配置字段：要么是裸值，要么是 loader 提交写入的引用。 */
function readField(value) {
  if (value === undefined) return undefined
  const ref = value
  return typeof ref?.get === 'function' ? ref.get() : value
}

export function apply(ctx, config = {}) {
  const auth = new DumateAuth({ logger: ctx.logger })
  const catalog = new DumateCatalog()
  // 本地用量账本：记首字延迟与 token，供设置卡片和徽标弹窗展示。
  // 卸载前把节流中未写盘的那批刷掉，否则最后几次请求会丢。
  const ledger = new DumateUsageLedger({ logger: ctx.logger })
  ctx.effect(() => () => ledger.flush())
  // 运行时模型目录：网关确实有 `/models` 端点（之前误以为没有）。
  // 拉到之后提交给 catalog，选择器里就是网关当前给的东西。
  const discovery = new DumateDiscovery({ catalog, logger: ctx.logger })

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
   * adapter 的 `getModels` 每次调用都读 catalog，所以没有内部快照要重建；
   * 但前端模型选择器监听 `llm/models-updated(provider)`，收到才重新拉
   * `listModels()`。不广播的话界面要手动刷新才看得到。
   */
  const announceModels = () => {
    ctx.events.emit('llm/models-updated', PROVIDER_ID)
  }

  /**
   * 拉一次模型目录并广播。
   *
   * 两处触发：**启动时一次**、卡片上的「刷新模型列表」。
   *
   * ## 为什么不做定时刷新
   *
   * `dsh-codearts-connect` 是启动 + 每小时，但它的理由在这里不成立：那边模型
   * **按账号授予且会变**（账号刚被开通的模型要立刻可见）。DuMate 是个人订阅，
   * 运行期不会突然多出或收回模型 —— 内置清单从 2026-11-16 到 12-05 两周半没变过。
   *
   * 而定时刷新是有代价的：这个网关按用户突发限流，多一次请求多一分风险；
   * `/models` 是否计入限流无法验证（没实际打过）。既然手动刷新按钮就在卡片上，
   * 网关真换了模型点一下即可，没必要每小时去问。
   *
   * 失败也不要紧：目录保留现有内容（冷启动时是内置 15 个），选择器不会变空。
   *
   * 换 token 失败（未登录 / Cookie 过期）时静默跳过 —— 让状态页自己去报那个错。
   */
  const refreshModels = async (force = false) => {
    try {
      const account = readStoredAuth()?.account
      const token = await auth.token()
      const result = await discovery.refresh({
        token,
        ...(typeof account?.id === 'string' ? { accountId: account.id } : {}),
        force,
      })
      if (result !== undefined) announceModels()
      return result
    } catch (error) {
      ctx.logger.debug('dsh-dumate-connect: 刷新模型目录未执行', error?.message ?? error)
      return undefined
    }
  }
  void refreshModels()

  const settings = {
    blockedIds: () => catalog.blockedIds(),
    setBlocked: async (ids) => {
      // 先落盘，成功后再改内存目录：反过来做，写入失败时界面显示「已禁用」但重启就丢。
      await modelStore.save(ids)
      catalog.setBlocked(modelStore.blocked())
      announceModels()
    },
    /** 卡片上的「刷新模型列表」：强制重新拉网关目录（绕过 TTL）。 */
    refreshModels,
    discoveryState: () => ({
      // 已经成功发现过目录
      loaded: catalog.discovered,
      count: catalog.all().length,
      ...(discovery.peek() === undefined ? {} : { at: discovery.peek().at }),
      ...(discovery.lastError === undefined ? {} : { error: discovery.lastError }),
    }),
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
    registerDumateRoutes(webCtx, { auth, catalog, settings, ledger, discovery })
  })

  ctx.logger.info(
    `dsh-dumate-connect: 已注册 ${PROVIDER_ID} 路由（${catalog.current().length}/${MODELS.length} 个模型启用）`,
  )
}
