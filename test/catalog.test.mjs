import { test } from 'node:test'
import assert from 'node:assert/strict'

import { DumateCatalog } from '../lib/catalog.mjs'
import { MODELS } from '../lib/models.mjs'

test('只暴露一个官方路由入口', () => {
  const catalog = new DumateCatalog()
  assert.deepEqual(catalog.all().map((model) => model.id), ['model-text'])
  assert.deepEqual(catalog.current().map((model) => model.id), ['model-text'])
})

test('官方路由规格取运行时同步值（1M 上下文 / 384K 输出）', () => {
  assert.equal(MODELS.length, 1)
  assert.equal(MODELS[0].id, 'model-text')
  assert.equal(MODELS[0].context, 1_000_000)
  assert.equal(MODELS[0].output, 384_000)
  assert.equal(MODELS[0].vision, true)
  assert.equal(MODELS[0].reasoning, false)
})

test('具体模型与自动档位都不暴露（前者限流，后者网关 400 或冗余）', () => {
  const ids = MODELS.map((model) => model.id)
  for (const id of [
    'deepseek-v41-flash', 'glm-53', 'kimi-k3',
    'dm-auto-model/text.L0', 'dm-auto-model/text.L1', 'dm-auto-model/text.L2',
    'dm-auto-model/mm.L0',
  ]) {
    assert.equal(ids.includes(id), false, `${id} 不应暴露`)
  }
})

test('禁用只影响 current，不动 all', () => {
  const catalog = new DumateCatalog()
  catalog.setBlocked(['model-text'])
  assert.equal(catalog.all().length, 1)
  assert.deepEqual(catalog.current(), [])
  assert.equal(catalog.isBlocked('model-text'), true)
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
