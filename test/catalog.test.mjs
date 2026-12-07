import { test } from 'node:test'
import assert from 'node:assert/strict'

import { DumateCatalog } from '../lib/catalog.mjs'
import { MODELS } from '../lib/models.mjs'

/** 三个路由入口，顺序即选择器顺序。 */
const ROUTE_IDS = ['model-text', 'dm-auto-model/text.L1', 'dm-auto-model/text.L2']

test('暴露三个路由入口，官方 Auto 排第一', () => {
  const catalog = new DumateCatalog()
  assert.deepEqual(catalog.all().map((model) => model.id), ROUTE_IDS)
  assert.deepEqual(catalog.current().map((model) => model.id), ROUTE_IDS)
})

test('各入口的规格与客户端运行时目录一致', () => {
  assert.equal(MODELS.length, 3)
  const byId = new Map(MODELS.map((model) => [model.id, model]))
  assert.equal(byId.get('model-text').context, 1_000_000)
  assert.equal(byId.get('model-text').output, 384_000)
  assert.equal(byId.get('dm-auto-model/text.L1').context, 1_048_576)
  assert.equal(byId.get('dm-auto-model/text.L1').output, 1_048_576)
  assert.equal(byId.get('dm-auto-model/text.L2').context, 983_000)
  assert.equal(byId.get('dm-auto-model/text.L2').output, 128_000)
  // 三个入口都声明图片输入
  for (const model of MODELS) assert.equal(model.vision, true, `${model.id} 应支持图片`)
})

test('具体模型 id 与 L0/mm 档位都不暴露', () => {
  const ids = MODELS.map((model) => model.id)
  for (const id of [
    'deepseek-v41-flash', 'glm-53', 'kimi-k3', 'qwen3.8-max',
    'dm-auto-model/text.L0', 'dm-auto-model/mm.L0', 'dm-auto-model/mm.L1', 'dm-auto-model/mm.L2',
  ]) {
    assert.equal(ids.includes(id), false, `${id} 不应暴露`)
  }
})

test('三个入口都不标思考开关（带 thinking 参数上游 400）', () => {
  for (const model of MODELS) assert.equal(model.reasoning, false, `${model.id} 不应标 reasoning`)
})

test('禁用只影响 current，不动 all', () => {
  const catalog = new DumateCatalog()
  catalog.setBlocked(['dm-auto-model/text.L1'])
  assert.equal(catalog.all().length, 3)
  assert.deepEqual(catalog.current().map((model) => model.id), ['model-text', 'dm-auto-model/text.L2'])
  assert.equal(catalog.isBlocked('dm-auto-model/text.L1'), true)
})

test('禁用清单会丢掉清单里不存在的 id', () => {
  const catalog = new DumateCatalog()
  catalog.setBlocked(['glm-53', 'no-such-model', '', 42])
  assert.deepEqual(catalog.blockedIds(), [])
})

test('重复设置禁用清单不涨版本号', () => {
  const catalog = new DumateCatalog()
  catalog.setBlocked(['model-text'])
  const version = catalog.version
  catalog.setBlocked(['model-text'])
  assert.equal(catalog.version, version)
  catalog.setBlocked([])
  assert.equal(catalog.version, version + 1)
})

test('invalidate 每次调用都推进版本号（adapter 靠它重建快照）', () => {
  const catalog = new DumateCatalog()
  const version = catalog.version
  catalog.invalidate()
  assert.equal(catalog.version, version + 1)
  // 幂等自增：连续两次都要推进，否则 adapter 可能比对不出变化
  catalog.invalidate()
  assert.equal(catalog.version, version + 2)
})

test('setBlocked 接受非数组输入而不抛', () => {
  const catalog = new DumateCatalog()
  catalog.setBlocked(undefined)
  catalog.setBlocked(null)
  catalog.setBlocked('model-text')
  assert.deepEqual(catalog.blockedIds(), [])
})
