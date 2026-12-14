/**
 * dsh-dumate-connect 插件入口。
 *
 * 建 auth 单例、模型清单、注册 pi-ai adapter、挂同源路由供设置卡片和输入框徽标读写。
 * 没有 shim：DuMate 网关是原生 OpenAI 协议，token 走 `resolveApiKey` 逐请求解析。
 *
 * @module dsh-dumate-connect
 */

import Schema from '@deepseek-ai/schemastery'
import { DumateAuth } from './lib/auth.mjs'
import { DumateCatalog } from './lib/catalog.mjs'
import { DumateModelStore, dumateModelsPath } from './lib/model-store.mjs'
import { DumateUsageLedger } from './lib/usage.mjs'
import { DumatePointsLedger } from './lib/points.mjs'
import { RealModelTracker } from './lib/real-model.mjs'
import { createDumateAdapter } from './lib/adapter.mjs'
import { registerDumateRoutes } from './lib/web.mjs'
import { MODELS, PROVIDER_ID } from './lib/models.mjs'

/** Cordis 插件名（与 package.json / cordis.patch.yml 的 entry id 对齐）。 */
export const name = 'llm-dumate'

/** 注册 adapter 之前必须先有 llm 服务。 */
export const inject = ['llm']

/**
 * 插件只公开官方路由模型。
 *
 * `disabledModels` 只剩兼容作用：老 profile 里还留着这个字段，删掉 schema 会让
 * 那份配置解析失败。现在它的内容没人读 —— 清单只剩 `model-text` 一项，而旧配置里
 * 记的都是已经被移除的具体模型 id，搬过来也一个都匹配不上。
 */
export const Config = Schema.object({
  disabledModels: Schema.array(Schema.string())
    .description('Deprecated: 已不再读取；禁用清单在 .dumate-models.json')
    .volatile(),
})

export function apply(ctx) {
  const auth = new DumateAuth({ logger: ctx.logger })
  const catalog = new DumateCatalog()
  // 本地用量账本：记首字延迟与 token，供设置卡片和徽标弹窗展示。
  // 卸载前把节流中未写盘的那批刷掉，否则最后几次请求会丢。
  const ledger = new DumateUsageLedger({ logger: ctx.logger })
  ctx.effect(() => () => ledger.flush())
  // 上游真实模型探针：智能路由的入口名不代表实际模型，响应头里才有（见 lib/real-model.mjs）。
  const realModel = new RealModelTracker()
  /**
   * 积分消耗推算账本。
   *
   * 上游没有「每次请求扣多少积分」，只能采样余额算差值（见 lib/points.mjs 里的局限说明）。
   * 采样接在用量账本每次 `record()` 之后：一次对话结束就取一次余额，
   * 但按 `MIN_SAMPLE_INTERVAL_MS` 节流，避免连续工具调用把控制台打爆。
   *
   * 读取失败一律静默：积分统计是附加信息，不该影响聊天。
   */
  const points = new DumatePointsLedger({ logger: ctx.logger })
  points.loadSync()
  ctx.effect(() => () => points.flush())
  /**
   * 采一次余额。
   *
   * `throttle` 只对自动采样（记账后触发）为 true：手动点「立即采样」时不节流，
   * 否则用户刚点完发现数字没变。
   */
  const samplePointsQuietly = (throttle) => {
    void auth
      .quotaSnapshot()
      .then((snapshot) => {
        if (snapshot !== undefined) points.observe(snapshot, { throttle })
      })
      .catch(() => {})
  }
  // 每次请求记账后采一次余额（节流）。放这里而不是 adapter 里：
  // 「请求结束后采余额」只跟记账这个动作有关，adapter 不该同时知道两个账本。
  ledger.onRecord = () => samplePointsQuietly(true)
  // 启动时先采一次，建立当天的基准：否则第一条消耗要等到第二次采样才算得出来。
  // 只读控制台一次，不涉及模型配额。
  samplePointsQuietly(false)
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
   * 读**插件自己的文件**（内存副本），不读 settings —— settings 文档被重置时
   * 整条 entry 会消失，schema 默认值（空数组 = 全部启用）会把用户的禁用静默抹掉。
   *
   * 必须**同步**读、且在注册 adapter 之前读完：否则第一次选择器查询会拿到空清单
   * （空清单 = 全部启用），禁用看起来像没生效。
   */
  const modelStore = new DumateModelStore(dumateModelsPath())
  modelStore.loadSync()
  catalog.setBlocked(modelStore.blocked())

  /**
   * 广播模型清单已变化，让宿主模型选择器重读一次。
   *
   * adapter 的 `getModels` 每次调用都读 catalog，所以没有内部快照要重建；
   * 但前端模型选择器靠 llm 服务的事件重新拉 `listModels()`，不广播的话界面要手动
   * 刷新才看得到。
   *
   * 事件名：0.2.x 只有 `llm/models-updated`，0.3.0 新增了 `llm/adapters-updated`，
   * 且**两个都仍然有效** —— 客户端（`ui-model-selection` 的 `service.ts` 第 54、55 行）
   * 对两者各订阅一次、各自触发 `catalog.refresh()`。
   *
   * 所以只发 `llm/adapters-updated`：它是 0.3.0 起的正式拓扑事件，
   * 两个都发会让模型列表刷新两次。
   *
   * 代价是这个插件现在要求 DSH >= 0.3.0（package.json 的 peerDependencies
   * 与 devDependencies 都已是 0.3.0-rc.1）。要重新支持 0.2.x 得按版本二选一。
   */
  const announceModels = () => {
    ctx.events.emit('llm/adapters-updated')
  }

  const settings = {
    blockedIds: () => catalog.blockedIds(),
    setBlocked: async (ids) => {
      // 先落盘，成功后再改内存目录：反过来做，写入失败时界面显示「已禁用」但重启就丢。
      await modelStore.save(ids)
      catalog.setBlocked(modelStore.blocked())
      announceModels()
    },
    /** 立即采一次积分余额（手动，不节流）。 */
    samplePoints: async () => {
      // 不复用 samplePointsQuietly：那个吞掉异常，手动采样要把失败告诉用户。
      const snapshot = await auth.quotaSnapshot()
      if (snapshot === undefined) throw new Error('读不到积分余额（登录态失效或控制台无响应）')
      points.observe(snapshot)
    },
    /**
     * 卡片上的「刷新模型列表」：只广播，不访问上游。
     *
     * 清单是固定的（三个路由入口），没有"目录"可刷。保留这个入口是因为
     * 卡上按钮和路由都在，删掉要连带改前端；它的实际作用就是让选择器重读一次。
     */
    refreshModels: async () => {
      announceModels()
    },
  }

  const { adapter } = createDumateAdapter({
    auth,
    catalog,
    ledger,
    realModel,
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
    registerDumateRoutes(webCtx, { auth, catalog, settings, ledger, realModel, points })
  })

  ctx.logger.info(
    `dsh-dumate-connect: 已注册 ${PROVIDER_ID} 路由（${catalog.current().length}/${MODELS.length} 个模型启用）`,
  )
}
