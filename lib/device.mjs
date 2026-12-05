/**
 * DuMate 设备 ID（`X-Dumate-Device-Id`）。
 *
 * 形状：`1|windows.<64hex>`。
 *
 * 算法来源：`MYCF711/magpie-dumate-plus` 的 `src/device.mjs`（2026-12-04 更新）：
 *
 *     device_id = "1|windows." + hex(HMAC-SHA256(key = MachineGuid, msg = "qianfan"))
 *
 * ## 参考实现的做法是「虚拟设备」优先，不是本机指纹
 *
 * 它文件头原文：**默认每账号独立虚拟设备**（作者 2026-12-01 裁定，反风控隔离）——
 * 首次为某 uid 生成随机 GUID → HMAC 派生 → 按 uid 持久化，之后稳定复用；
 * 「`device_mode="machine"` 才用本机真实链」。
 *
 * 理由是不把使用者本机的真实指纹发给服务端。这里采纳同样的取向：
 *
 * ① 已落盘的值（本机上第一次算出来的，之后永远用它）
 * ② 本机 MachineGuid（只在没有落盘值时算一次）
 * ③ 随机 GUID 派生（注册表读不到时，保住"有设备 ID"这个前提）
 *
 * 把 ① 放在 ② 前面有两个实际好处：
 *
 * - **不必每次启动都跑 `reg`**：那是同步子进程，超时上限 5s，会阻塞插件加载；
 * - **测试不再依赖运行环境**：`reg` 在沙箱里会被拒（EPERM）、在真机上能读，
 *   优先读落盘文件让两边行为一致（这条之前踩过：一条断言在沙箱里过、真机上挂）。
 *
 * 代价：把 `~/.dsh` 整个复制到另一台机器时会沿用旧设备 ID。`.dsh` 不是会同步的目录，
 * 这个取舍可以接受。
 *
 * ## 不做设备注册
 *
 * 参考实现实测「核心 2api 不需要设备注册（无注册直接聊天实测 200）」，
 * 注册端点只对企业版新模型必需。这里只生成并随头发出，不发任何注册请求。
 *
 * 落盘在 `~/.dsh/.dumate-device.json`（0600），只存这个 id，不含任何凭据。
 *
 * @module dsh-dumate-connect/device
 */

import { createHmac, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'

/** 合法形状；不匹配就当没有。 */
export const DEVICE_ID_RE = /^1\|windows\.[0-9a-f]{64}$/

/** 前缀长度，`id.slice(DEVICE_PREFIX.length)` 得到纯 hex。 */
const DEVICE_PREFIX = '1|windows.'

/**
 * 注册表读取超时。
 *
 * 这是**同步子进程**，超时值直接等于插件加载的最坏阻塞时间，
 * 所以取得比参考实现的 5s 保守：`reg query` 正常在 100ms 内返回。
 */
const REG_TIMEOUT_MS = 2_000

/** 进程内缓存：派生一次就够，profile 重建时不该反复读注册表。 */
let cached

function dshDataDir() {
  const configured = process.env.DSH_HOME
  if (configured !== undefined && configured.trim() !== '') return configured.trim()
  return join(homedir(), '.dsh')
}

/** 设备 ID 落盘路径。`DUMATE_DEVICE_FILE` 可覆盖（测试用）。 */
export function deviceFilePath() {
  return process.env.DUMATE_DEVICE_FILE || join(dshDataDir(), '.dumate-device.json')
}

/**
 * 由 GUID 派生设备 ID。
 *
 * 这一步是纯函数，官方算法本身；`guid` 给什么就按什么算，
 * 所以测试可以塞任意值而不碰真实机器。
 *
 * @param {string} guid
 * @returns {string} `1|windows.<64hex>`
 */
export function deriveDeviceId(guid) {
  const value = String(guid ?? '').trim()
  if (value === '') throw new Error('MachineGuid 为空')
  return `${DEVICE_PREFIX}${createHmac('sha256', value).update('qianfan').digest('hex')}`
}

/**
 * 读本机 MachineGuid。
 *
 * 显式带 `/reg:64`：32 位进程读 64 位注册表会命中 WOW64 重定向，
 * 拿到的是空值或另一份键，算出来的设备 ID 就和官方客户端不一致了。
 *
 * @returns {string} 读不到返回空串
 */
export function readMachineGuid() {
  if (process.platform !== 'win32') return ''
  try {
    const out = execFileSync(
      'reg',
      ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64'],
      { encoding: 'utf8', timeout: REG_TIMEOUT_MS, windowsHide: true },
    )
    // 输出形如：`    MachineGuid    REG_SZ    xxxxxxxx-....`
    const line = out.split('\n').find((text) => /MachineGuid/i.test(text) && /REG_SZ/i.test(text))
    return line?.split('REG_SZ')[1]?.trim() ?? ''
  } catch {
    return ''
  }
}

function readPersisted(path) {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'))
    const id = String(parsed?.id ?? '')
    return DEVICE_ID_RE.test(id) ? id : ''
  } catch {
    return ''
  }
}

/** 落盘失败不抛：拿不到设备 ID 只是少一个头，不该让整次调用失败。 */
function persist(path, id) {
  try {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, `${JSON.stringify({ id, at: new Date().toISOString() }, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    })
    try { chmodSync(path, 0o600) } catch { /* Windows 上 chmod 是空操作 */ }
    return true
  } catch {
    return false
  }
}

/**
 * 取设备 ID。同步，进程内缓存。
 *
 * 顺序见文件头：已落盘 → MachineGuid → 随机。任何一步成功都停下来并落盘。
 *
 * @param {{path?: string, guid?: string, force?: boolean}} [options]
 *   `path` 换落盘位置；`guid` 直接指定 GUID（测试，跳过落盘与注册表）；
 *   `force` 绕过进程内缓存
 * @returns {string} `1|windows.<64hex>`，全部失败返回空串
 */
export function resolveDeviceId(options = {}) {
  // 注入 GUID 是测试用的确定路径：不读盘、不读注册表、不落盘。
  if (options.guid !== undefined) {
    return deriveDeviceId(options.guid)
  }
  if (!options.force && options.path === undefined && cached !== undefined) {
    return cached
  }
  const path = options.path ?? deviceFilePath()

  // ① 已落盘的值：本机第一次算出来的，之后永远用它
  const persisted = readPersisted(path)
  if (persisted !== '') {
    cached = persisted
    return persisted
  }

  // ② 本机 MachineGuid：只在还没有落盘值时算一次
  try {
    const guid = readMachineGuid()
    if (guid !== '') {
      const id = deriveDeviceId(guid)
      persist(path, id)
      cached = id
      return id
    }
  } catch {
    // 读不到 / 派生失败，继续往下
  }

  // ③ 随机派生：保住"有设备 ID"这个前提
  try {
    const id = deriveDeviceId(randomUUID())
    persist(path, id)
    cached = id
    return id
  } catch {
    return ''
  }
}

/**
 * 设备 ID 的来源，给排查用。
 *
 * 只看落盘文件与注册表，不产生副作用（不会创建文件、不改缓存）。
 *
 * @param {{path?: string, guid?: string}} [options]
 * @returns {'injected' | 'persisted' | 'machine-guid' | 'none'}
 */
export function deviceIdSource(options = {}) {
  if (options.guid !== undefined) return 'injected'
  if (readPersisted(options.path ?? deviceFilePath()) !== '') return 'persisted'
  try {
    return readMachineGuid() !== '' ? 'machine-guid' : 'none'
  } catch {
    return 'none'
  }
}
