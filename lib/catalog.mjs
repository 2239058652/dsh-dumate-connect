/**
 * 模型目录与启用/禁用状态。
 *
 * 目录 = 已验证的 15 个（`models.mjs`）+ 用户通过探测加进来的 `extraModels`。
 * 启用/禁用是运行时状态：卡片上的开关写入 profile 的插件配置，这里负责让
 * adapter 立刻看到变化（版本号驱动快照重建）。
 *
 * @module dsh-dumate-connect/catalog
 */

import { MODELS } from './models.mjs'
import { referenceModel } from './reference.mjs'

export class DumateCatalog {
  #models = MODELS
  #blocked = new Set()
  #extra = []
  #version = 0

  /** 版本号：blocked/extra 变化时自增，adapter 靠它判断要不要重建 provider。 */
  get version() {
    return this.#version
  }

  /**
   * 让 adapter 重建 profile 快照。
   *
   * 除了 blocked/extra，**登录态变化也必须触发重建**：身份头
   * （`X-Dumate-Account-Id` / `X-Appbuilder-Dumate-Account-Id`）是在
   * `buildProfile()` 里算一次的静态字典，不重建就会一直带着旧账号的 id ——
   * 用户换了 Cookie 之后，请求里的账号头还是上一个账号，服务端看到的
   * 就是"用 A 的凭证声称自己是 B"。
   *
   * 这不只是显示问题：它会真正影响账号判定。所以凭证写入后必须调用一次。
   */
  invalidate() {
    this.#version += 1
  }

  /** 全部模型（含已禁用、含额外加入的）。 */
  all() {
    return this.#models
  }

  /** 当前对 DSH 可见的模型。 */
  current() {
    return this.#models.filter((model) => !this.#blocked.has(model.id))
  }

  get(id) {
    return this.#models.find((model) => model.id === id)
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
    const known = new Set(this.#models.map((model) => model.id))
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
    this.#models = next.length === 0 ? MODELS : [...MODELS, ...next]
    this.#version += 1
  }
}
