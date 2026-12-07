/**
 * 模型目录与启用/禁用状态。
 *
 * ## 清单是固定的，只有一个入口
 *
 * `all()` 直接返回 `models.mjs` 的 `MODELS`，目前只有 `model-text`
 * （官方 Auto / 智能路由）。原因见 `lib/models.mjs` 文件头：具体模型 id 不在
 * 个人订阅配额内，会命中用户级限流。
 *
 * 网关 `GET /models` 的目录（`lib/discovery.mjs`）**只用于元数据参考**，
 * 不进选择器。`setDiscovered()` / `setExtra()` 保留为 no-op 兼容层：早期版本
 * 靠它们动态拼目录，现在两者都不改变 `all()` 的结果，避免旧配置（`extraModels`）
 * 或目录抖动把不可用的具体 id 悄悄加回来。
 *
 * ## 禁用清单
 *
 * 存在插件自己的文件里（`lib/model-store.mjs`），只管 `current()` 的过滤，
 * 不影响 `all()`。禁用不落 `settings`，因为 settings 文档被重置时 schema 默认值
 * （空数组 = 全部启用）会把用户的禁用静默抹掉。
 *
 * @module dsh-dumate-connect/catalog
 */

import { MODELS } from './models.mjs'

/** 合并两组模型：`primary` 优先，`fallback` 只补 primary 没有的 id。 */
export class DumateCatalog {
  /** Legacy discovery state is retained only for status compatibility. */
  #discovered
  #blocked = new Set()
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
   * "用 A 的凭证声称自己是 B"。
   */
  invalidate() {
    this.#version += 1
  }

  /**
   * 记录一次运行时发现的结果，**不影响 `all()`**。
   *
   * 现在清单固定为 `MODELS`（只有 `model-text`），网关目录不再进选择器；
   * 这里只维护 `discovered` 状态供 status 参考。
   *
   * 历史上这里做过"目录 ∪ 内置表"，踩过两个坑，保留说明以免有人改回去：
   *
   * 1. **整份替换**：目录只要返回得少（上游抖动、权限受限只下发几条），
   *    内置表里没被返回的会全部消失，选择器突然塌掉；
   * 2. **顺手清空禁用清单**：写着"旧禁用清单里的 id 可能已不存在"，而启动顺序是
   *    「先应用落盘的禁用，再拉目录」，于是每次启动都把用户的禁用全部撤销。
   *
   * 所以现在一个都不动：`current()` 本来就把「不在清单里的 id」自然过滤掉，
   * 保留它零成本；而如果按目录过滤，目录临时缺某个模型时那个 id 会从内存清单
   * 消失，用户下次点任何开关都会把它永久写没 —— 那是数据丢失，不是清理。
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
   * 固定返回 `MODELS`。网关目录与 `extraModels` 都不参与 —— 具体模型 id 会命中
   * 用户级限流（见 `lib/models.mjs` 文件头），不能让目录抖动或旧配置悄悄加回来。
   */
  all() {
    return MODELS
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

  /** 额外模型清单恒为空（`extraModels` 配置已废弃）。 */
  extraIds() {
    return []
  }

  isExtra() {
    return false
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
   * 覆盖额外模型清单：恒为 no-op。
   *
   * 早期版本允许用 `extraModels` 手工往目录里加参考清单的 id，现在这条路关掉了 ——
   * 它能绕过 `EXCLUDED_IDS` 把必然限流的具体模型加回选择器。保留空实现是为了
   * 老 profile 里残留的 `extraModels` 字段不会报错。
   */
  setExtra(_ids) {}
}
