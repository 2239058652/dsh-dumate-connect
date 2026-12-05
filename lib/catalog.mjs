/**
 * 模型目录与启用/禁用状态。
 *
 * ## 目录是动态的
 *
 * 主来源是网关的 `GET /models`（见 `lib/discovery.mjs`）：拉到之后调
 * `setDiscovered()`，选择器里就是网关**当前**给的东西。
 *
 * `models.mjs` 那 15 个不再"就是目录"，而是：
 *
 * 1. 冷启动兜底（第一次发现完成前先有东西可选）；
 * 2. 元数据兜底（目录某行缺 `limit` 时用它补）；
 * 3. 人工判定兜底（`reasoning` / `vision` 这类目录不可信的字段）。
 *
 * 这与 `dsh-codearts-connect` 的 `CodeArtsCatalog` 同一取向：那边从空目录起步、
 * 静态表只用来补参数。这里保留"发现完成前用静态表"是因为 DuMate 的目录带完整
 * 元数据，静态表本身就是实测过的，扔掉反而让首次启动没模型可选。
 *
 * ## 三重来源的优先级
 *
 * `discovered`（网关目录）> `MODELS`（内置实测表）> `extraModels`（手动补充）
 *
 * 前两者按 id 去重、前者覆盖后者；`extraModels` 只补前者都没有的 id。
 *
 * @module dsh-dumate-connect/catalog
 */

import { MODELS } from './models.mjs'
import { referenceModel } from './reference.mjs'

/** 合并两组模型：`primary` 优先，`fallback` 只补 primary 没有的 id。 */
function mergeModels(primary, fallback) {
  const seen = new Set(primary.map((model) => model.id))
  return [...primary, ...fallback.filter((model) => !seen.has(model.id))]
}

export class DumateCatalog {
  /** 网关目录的当前内容；`undefined` 表示还没成功发现过。 */
  #discovered
  #blocked = new Set()
  #extra = []
  #version = 0

  /** 版本号：目录/blocked/extra/凭证变化时自增，adapter 靠它重建 provider 快照。 */
  get version() {
    return this.#version
  }

  /**
   * 让 adapter 重建 profile 快照。
   *
   * **登录态变化也必须调用**：身份头（`X-Dumate-Account-Id` 等）是在
   * `buildProfile()` 里算一次的静态字典，不重建就会一直带着旧账号的 id ——
   * 用户换了 Cookie 之后，请求里的账号头还是上一个账号，服务端看到的就是
   * "用 A 的凭证声称自己是 B"。换上发现结果（`setDiscovered`）同理。
   */
  invalidate() {
    this.#version += 1
  }

  /**
   * 提交一次运行时发现的结果。
   *
   * 失败时不要调用 —— 调用方（`DumateDiscovery`）拿不到结果就什么都不做，
   * 目录保持原样。
   *
   * ## 为什么是与内置表"并集"，不是整份替换
   *
   * 最早写的是整份替换（目录说什么就是什么）。那有个实际问题：目录只要返回得少
   * ——上游抖动、部分接口故障、或权限受限只下发几条——内置 15 个里没被返回的
   * 会**全部消失**，选择器从 15 个突然缩到 2-3 个。
   *
   * DuMate 的目录带完整元数据、且能覆盖我们不知道的新模型，但"目录暂时没返回"
   * 不等于"这个模型不能用"。所以：
   *
   * - 目录给出的条目**优先**（元数据以它为准）；
   * - 内置表里目录没给的，**保留**（元数据用内置实测值）；
   * - 两边并集才是选择器看到的目录。
   *
   * 代价是"百度下线的模型仍留在选择器里"。但选它会得到上游的明确报错
   * （不是静默跑错模型），而反过来的代价是被一次网络抖动清空目录 ——
   * 两者不对称，选危害小的那个。
   *
   * ## 不动禁用清单
   *
   * 曾经这里写着「新目录：旧禁用清单里的 id 可能已不存在」于是整份清空 ——
   * 那是个真 bug：启动顺序是「先应用落盘的禁用清单，再拉目录」，清空等于
   * **每次启动都把用户的禁用设置全部撤销**。
   *
   * 现在一个都不动。理由：`current()` 本来就把「不在目录里的 id」自然过滤掉，
   * 保留它零成本；而如果按目录过滤，目录**临时缺某个模型**（上游抖动、账号
   * 权限波动）时，那个 id 会从内存清单消失，用户下次点任何开关都会把它
   * 永久写没 —— 那是数据丢失，不是清理。
   *
   * @param {readonly {id: string, name: string, context: number, output: number,
   *   vision: boolean, reasoning: boolean}[]} models
   */
  setDiscovered(models) {
    if (!Array.isArray(models) || models.length === 0) return
    const seen = new Set()
    const next = []
    for (const model of models) {
      const id = typeof model?.id === 'string' ? model.id.trim() : ''
      if (id === '' || seen.has(id)) continue
      if (!Number.isFinite(model.context) || model.context <= 0) continue
      if (!Number.isFinite(model.output) || model.output <= 0) continue
      seen.add(id)
      next.push({
        id,
        name: typeof model.name === 'string' && model.name !== '' ? model.name : id,
        context: model.context,
        output: model.output,
        vision: model.vision === true,
        reasoning: model.reasoning === true,
      })
    }
    if (next.length === 0) return
    const same = this.#discovered !== undefined
      && next.length === this.#discovered.length
      && next.every((model, index) => model.id === this.#discovered[index]?.id
        && model.context === this.#discovered[index]?.context
        && model.output === this.#discovered[index]?.output)
    if (same) return
    this.#discovered = next
    this.#version += 1
  }

  /** 是否已经成功发现过目录。 */
  get discovered() {
    return this.#discovered !== undefined
  }

  /**
   * 全部模型（含已禁用、含额外加入的）。
   *
   * 三层并集，优先级从高到低：目录 → 内置实测表 → 手动 `extraModels`。
   * 见 `setDiscovered` 里的说明：只有并集才不会因为目录返回得少就把内置模型丢掉。
   */
  all() {
    if (this.#discovered === undefined) {
      return this.#extra.length === 0 ? MODELS : mergeModels(MODELS, this.#extra)
    }
    return mergeModels(mergeModels(this.#discovered, MODELS), this.#extra)
  }

  /** 当前对 DSH 可见的模型。 */
  current() {
    return this.all().filter((model) => !this.#blocked.has(model.id))
  }

  get(id) {
    return this.all().find((model) => model.id === id)
  }

  isBlocked(id) {
    return this.#blocked.has(id)
  }

  blockedIds() {
    return [...this.#blocked]
  }

  /** 额外加入的模型 id（配置里存的那份）。 */
  extraIds() {
    return this.#extra.map((model) => model.id)
  }

  /** 是否属于额外加入（界面上要标出来）。 */
  isExtra(id) {
    return this.#extra.some((model) => model.id === id)
  }

  /**
   * 覆盖启用清单。只接受目录里存在的 id —— 配置里残留的旧 id 不该让目录变脏。
   * @param {readonly string[]} ids
   */
  setBlocked(ids) {
    const known = new Set(this.all().map((model) => model.id))
    const next = new Set((Array.isArray(ids) ? ids : []).filter((id) => typeof id === 'string' && known.has(id)))
    const same = next.size === this.#blocked.size && [...next].every((id) => this.#blocked.has(id))
    if (same) return
    this.#blocked = next
    this.#version += 1
  }

  /**
   * 覆盖额外模型清单。
   *
   * 只接受参考清单里存在的 id：没有元数据的 id 无法声明上下文/输出/模态，
   * 放进目录只会制造假信息。已经在内置清单里的 id 直接忽略。
   * @param {readonly string[]} ids
   */
  setExtra(ids) {
    const builtin = new Set(MODELS.map((model) => model.id))
    const seen = new Set()
    const next = []
    for (const id of Array.isArray(ids) ? ids : []) {
      if (typeof id !== 'string' || seen.has(id) || builtin.has(id)) continue
      const meta = referenceModel(id)
      if (meta === undefined) continue
      seen.add(id)
      next.push(meta)
    }
    const same =
      next.length === this.#extra.length && next.every((model, index) => model.id === this.#extra[index]?.id)
    if (same) return
    this.#extra = next
    this.#version += 1
  }
}
