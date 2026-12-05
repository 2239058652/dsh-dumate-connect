/**
 * DuMate 设备 ID（`X-Dumate-Device-Id`）。
 *
 * 形状：`1|windows.<64hex>`。
 *
 * 算法来源：`MYCF711/magpie-dumate-plus` 的 `src/device.mjs`（2026-12-04 更新）：
 *
 *     device_id = "1|windows." + hex(HMAC-SHA256(key = MachineGuid, msg = "qianfan"))
 *
 * 同一个项目还实测了另一件事：**聊天网关不强制要求设备注册**
 * （`deviceRegister` 是 connector/CLI 渠道端点，无注册直接聊天也返回 200），
 * 所以这里只生成并随头发出，不做任何注册请求。
 *
 * ## 为什么不写死在代码里
 *
 * 设备 ID 由本机 MachineGuid 派生，换机器就变。写死等于把别人的设备冒充成自己的，
 * 服务端一比对就是异常。这里每台机器各自算一次、算完缓存。
 *
 * ## 降级顺序
 *
 * ① 本机注册表 MachineGuid（最"像真机"：与官方客户端在同一台机器上算出的值一致）
 * ② 已落盘的值（上一次算出来的，或②不可用时的随机值）
 * ③ 随机 UUID 派生后落盘（注册表读不到时保住"有设备 ID"这个前提）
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

/** 注册表读取超时：读不到就算了，不值得拖住启动。 */
const REG_TIMEOUT_MS = 5_000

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
 * 顺序见文件头。任何一步成功都停下来，并落盘（下次启动不必再算）。
 *
 * @param {{path?: string, guid?: string, force?: boolean}} [options]
 *   `path` 换落盘位置；`guid` 直接指定 GUID（测试）；`force` 绕过进程内缓存
 * @returns {string} `1|windows.<64hex>`，全部失败返回空串
 */
export function resolveDeviceId(options = {}) {
  if (!options.force && options.guid === undefined && options.path === undefined && cached !== undefined) {
    return cached
  }
  const path = options.path ?? deviceFilePath()

  // ① 本机 MachineGuid —— 与官方客户端同机同算，最可信
  try {
    const guid = options.guid !== undefined ? options.guid : readMachineGuid()
    if (guid !== '') {
      const id = deriveDeviceId(guid)
      if (readPersisted(path) !== id) persist(path, id)
      cached = id
      return id
    }
  } catch {
    // GUID 非法（比如注入了空值）就往下走
  }

  // ② 上次落盘的值
  const persisted = readPersisted(path)
  if (persisted !== '') {
    cached = persisted
    return persisted
  }

  // ③ 随机派生：注册表读不到时，仍要保证"有设备 ID"这个前提成立
  try {
    const id = deriveDeviceId(randomUUID())
    persist(path, id)
    cached = id
    return id
  } catch {
    return ''
  }
}

/** 设备 ID 的来源，给排查用。 */
export function deviceIdSource(options = {}) {
  const guid = options.guid !== undefined ? options.guid : readMachineGuid()
  if (guid !== '') return 'machine-guid'
  if (readPersisted(options.path ?? deviceFilePath()) !== '') return 'persisted'
  return 'random'
}
