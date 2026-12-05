/**
 * 设备 ID 派生。
 *
 * 只测纯函数与降级链，不碰真实注册表（沙箱里 `reg` 会被拒绝，
 * 而且测试不该依赖运行机器）。
 */

import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs'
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
  // 注入路径是纯计算：不产生落盘副作用
  assert.equal(existsSync(path), false)
})

test('落盘后可读回：第二次（不注入 GUID）拿到同一个 id', () => {
  const path = join(dir, 'dev.json')
  // 先手工写一份合法值，模拟"上次已落盘"
  const persisted = deriveDeviceId('persisted-guid')
  writeFileSync(path, JSON.stringify({ id: persisted }))
  // 不注入 GUID：应当**优先命中落盘值**，而不是去读注册表。
  // 这条断言不依赖运行环境 —— 若顺序写反（注册表优先），真机上会返回 MachineGuid 的值而失败。
  const second = resolveDeviceId({ path, force: true })
  assert.equal(second, persisted)
})

test('注入 GUID 不污染进程内缓存', () => {
  const path = join(dir, 'dev.json')
  const persisted = deriveDeviceId('cached-guid')
  writeFileSync(path, JSON.stringify({ id: persisted }))
  // 先做一次注入调用
  resolveDeviceId({ path, guid: 'other-guid', force: true })
  // 缓存不该被注入值改写
  assert.equal(resolveDeviceId({ path, force: true }), persisted)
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
