/**
 * 模型清单与启用/禁用状态。
 *
 * ## 清单是固定的，只有一个入口
 *
 * `all()` 直接返回 `models.mjs` 的 `MODELS`，目前只有 `model-text`
 * （官方 Auto / 智能路由）。原因见 `lib/models.mjs` 文件头：具体模型 id 不在
 * 个人订阅配额内，会命中用户级限流。
 *
 * 刻意**不**做运行时目录发现。历史上做过，踩过两个坑，留在这里以免有人加回去：
 *
 * 1. **整份替换**：目录只返回几条时（上游抖动、权限受限），内置表里没被返回的
 *    会全部消失，选择器突然塌掉；
 * 2. **顺手清空禁用清单**：写着"旧禁用清单里的 id 可能已不存在"，而启动顺序是
 *    「先应用落盘的禁用，再拉目录」，于是每次启动都把用户的禁用全部撤销。
 *
 * ## 禁用清单
 *
 * 存在插件自己的文件里（`lib/model-store.mjs`），只管 `current()` 的过滤，
 * 不影响 `all()`。禁用不落 settings，因为 settings 文档被重置时 schema 默认值
 * （空数组 = 全部启用）会把用户的禁用静默抹掉。
 *
 * @module dsh-dumate-connect/catalog
 */

import { MODELS } from './models.mjs'

export class DumateCatalog {
  #blocked = new Set()
  #version = 0

  /** 版本号：禁用清单或凭证变化时自增，adapter 靠它重建 provider 快照。 */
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

  /** 全部模型（含已禁用的）。 */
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

  /**
   * 覆盖启用清单。只接受清单里存在的 id —— 配置里残留的旧 id 不该让清单变脏。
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
}
