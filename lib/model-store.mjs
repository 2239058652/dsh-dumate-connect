/**
 * 模型禁用清单的落盘文件。
 *
 * **不放进 DSH 的 settings 文档**：那份文档的生命周期不由插件控制。实测
 * `cordis.patch.yml` 被整体重写过一次，整条 entry 连同 `disabledModels` 一起消失，
 * 插件于是按 schema 默认值挂载 —— 默认是空数组，语义正好是「全部启用」，
 * 用户配好的禁用就这么静默没了，没有任何提示。
 *
 * 语义与之前一致：**空数组 = 全部启用**。
 *
 * @module dsh-dumate-connect/model-store
 */

import { chmodSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'

/** DSH 数据目录（`$DSH_HOME`，缺省 `~/.dsh`）。 */
function dshDataDir() {
  const configured = process.env.DSH_HOME
  if (configured !== undefined && configured.trim() !== '') return configured.trim()
  return join(homedir(), '.dsh')
}

/** 模型禁用清单文件。 */
export function dumateModelsPath() {
  return join(dshDataDir(), '.dumate-models.json')
}

/** 去掉非字符串与空串，并按首次出现顺序去重。 */
function sanitize(ids) {
  if (!Array.isArray(ids)) return []
  return [...new Set(ids.filter((id) => typeof id === 'string' && id !== ''))]
}

/**
 * 模型禁用清单（黑名单）。
 *
 * `blocked()` 必须同步返回：目录是同步读的，换成异步会让 provider 注册后的
 * 第一次选择器查询拿到空清单（= 全部启用），禁用形同虚设。
 */
export class DumateModelStore {
  /** @param {string} path */
  constructor(path) {
    this.path = path
    /** 内存副本，`blocked()` 的同步来源。 */
    this.cached = []
    this.loaded = false
    /** 文件是否读到过（决定要不要跑一次性迁移）。 */
    this.found = false
  }

  /** 读一次盘填进内存。启动时调一次即可，之后再调是幂等的。 */
  async load() {
    this.loadSync()
    return this.cached
  }

  /**
   * 同步版 {@link load}。
   *
   * `apply()` 是同步的，而目录快照在注册 adapter 前就要建好 —— 读盘本身是
   * 同步的，没必要为了形式套一层 Promise。
   */
  loadSync() {
    if (this.loaded) return this.cached
    let next
    let found = false
    try {
      const raw = JSON.parse(readFileSync(this.path, 'utf8'))
      next = sanitize(raw?.disabledModels)
      found = true
    } catch {
      // 文件不存在 / 坏掉：当作「全部启用」。读失败就把用户模型全禁掉，
      // 比「全部启用」危险得多。
      next = []
    }
    this.cached = next
    this.loaded = true
    this.found = found
    return this.cached
  }

  /**
   * 清单文件是否已经存在（决定要不要跑一次性迁移）。
   *
   * 不能拿「清单是不是空的」代替：用户把模型全部重新启用后清单也是空的，
   * 按清单判断会让旧配置里的禁用下次启动又搬回来。
   */
  hasFile() {
    return this.found
  }

  /** 内存里的当前禁用清单（同步，给目录过滤用）。 */
  blocked() {
    return this.cached
  }

  /**
   * 写清单：先落盘，成功后再更新内存副本。
   *
   * 写入是同步的（`writeFileSync` + rename），所以并发调用不会交错：这跟另外几个
   * 插件用 Promise 队列不同，那边是异步写盘才需要排队。
   */
  async save(ids) {
    const next = sanitize(ids)
    mkdirSync(dirname(this.path), { recursive: true })
    const body = JSON.stringify({ version: 1, disabledModels: next }, null, 2)
    // tmp 名必须唯一：两个 save 撞在一起时共用一个 tmp 会让 rename 失败。
    const tmp = `${this.path}.${process.pid}-${Math.random().toString(36).slice(2, 10)}.tmp`
    try {
      writeFileSync(tmp, body, { mode: 0o600 })
      // Windows 上 chmod 近乎空操作，失败不能把整个流程掀翻。
      try { chmodSync(tmp, 0o600) } catch { /* 尽力而为 */ }
      renameSync(tmp, this.path)
    } catch (error) {
      try { unlinkSync(tmp) } catch { /* 不存在就算了 */ }
      try {
        writeFileSync(this.path, body, { mode: 0o600 })
      } catch (fallbackError) {
        throw fallbackError
      }
    }
    this.cached = next
    this.loaded = true
    this.found = true
  }
}
