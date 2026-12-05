/**
 * 设备 ID 派生。
 *
 * 只测纯函数与降级链，不碰真实注册表（沙箱里 `reg` 会被拒绝，
 * 而且测试不该依赖运行机器）。
 */

import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { DEVICE_ID_RE, deriveDeviceId, resolveDeviceId } from '../lib/device.mjs'

let dir

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dumate-device-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

test('派生结果形状固定：1|windows. + 64 hex', () => {
  const id = deriveDeviceId('17b94795-b8ac-4aeb-a6f4-733a01ca2f1c')
  assert.equal(DEVICE_ID_RE.test(id), true)
  assert.equal(id.length, '1|windows.'.length + 64)
})

test('同一 GUID 恒定，不同 GUID 不同', () => {
  const a = deriveDeviceId('guid-a')
  const b = deriveDeviceId('guid-a')
  const c = deriveDeviceId('guid-b')
  assert.equal(a, b)
  assert.notEqual(a, c)
})

test('空 GUID 抛错而不是产生一个空设备 id', () => {
  assert.throws(() => deriveDeviceId(''), /MachineGuid 为空/)
  assert.throws(() => deriveDeviceId('   '), /MachineGuid 为空/)
  assert.throws(() => deriveDeviceId(undefined), /MachineGuid 为空/)
})

test('注入 GUID 时不读注册表，结果可复现', () => {
  const guid = 'aaaabbbb-cccc-dddd-eeee-ffff00001111'
  const path = join(dir, 'dev.json')
  const id = resolveDeviceId({ path, guid, force: true })
  assert.equal(id, deriveDeviceId(guid))
  assert.equal(existsSync(path), true)
})

test('落盘后可读回：第二个实例（无缓存）拿到同一个 id', () => {
  const path = join(dir, 'dev.json')
  // 第一次用注入的 GUID 落盘
  const first = resolveDeviceId({ path, guid: 'some-guid', force: true })
  const written = JSON.parse(readFileSync(path, 'utf8'))
  assert.equal(written.id, first)
  assert.equal(typeof written.at, 'string')
  // 第二次不注入 GUID：读注册表（沙箱里读不到）→ 落到「已落盘的值」
  const second = resolveDeviceId({ path, force: true })
  assert.equal(second, first)
})

test('落盘文件损坏时退化成重新派生，不抛', () => {
  const path = join(dir, 'dev.json')
  writeFileSync(path, '{ 坏掉的 json')
  const id = resolveDeviceId({ path, force: true })
  assert.equal(DEVICE_ID_RE.test(id), true)
})

test('落盘里形状非法的 id 被忽略', () => {
  const path = join(dir, 'dev.json')
  writeFileSync(path, JSON.stringify({ id: 'not-a-device-id' }))
  const id = resolveDeviceId({ path, force: true })
  assert.equal(DEVICE_ID_RE.test(id), true)
  assert.notEqual(id, 'not-a-device-id')
})
