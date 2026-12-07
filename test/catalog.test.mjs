import { test } from 'node:test'
import assert from 'node:assert/strict'

import { DumateCatalog } from '../lib/catalog.mjs'
import { MODELS } from '../lib/models.mjs'

const ROUTE_IDS = ['model-text']

test('只暴露一个官方路由入口', () => {
  const catalog = new DumateCatalog()
  assert.deepEqual(catalog.all().map((model) => model.id), ROUTE_IDS)
  assert.deepEqual(catalog.current().map((model) => model.id), ROUTE_IDS)
  assert.deepEqual(catalog.extraIds(), [])
})

test('官方路由规格取运行时同步值（1M 上下文 / 384K 输出）', () => {
  assert.equal(MODELS.length, 1)
  assert.equal(MODELS[0].id, 'model-text')
  assert.equal(MODELS[0].context, 1_000_000)
  assert.equal(MODELS[0].output, 384_000)
  assert.equal(MODELS[0].reasoning, false)
})

test('具体模型与 L1/L2 都不暴露（前者限流，后者网关 400）', () => {
  const ids = MODELS.map((model) => model.id)
  for (const id of ['deepseek-v41-flash', 'glm-53', 'kimi-k3', 'dm-auto-model/text.L0', 'dm-auto-model/text.L1', 'dm-auto-model/text.L2']) {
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

test('禁用清单会丢掉不存在的 id', () => {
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

test('legacy extraModels 与动态目录不能把其他模型加回来', () => {
  const catalog = new DumateCatalog()
  catalog.setExtra(['glm-53', 'model-text'])
  catalog.setDiscovered([entry('deepseek-v41-flash'), entry('arbitrary-model')])
  assert.deepEqual(catalog.all().map((model) => model.id), ROUTE_IDS)
})

// ── 运行时目录（setDiscovered）────────────────────────────────────────────

/** 造一条目录条目。 */
function entry(id, context = 200_000, output = 32_000) {
  return { id, name: id.toUpperCase(), context, output, vision: false, reasoning: false }
}

test('legacy discovery 输入不改变固定清单', () => {
  const catalog = new DumateCatalog()
  catalog.setDiscovered([entry('glm-53'), entry('arbitrary')])
  catalog.setExtra(['deepseek-v41-flash'])
  assert.deepEqual(catalog.all().map((model) => model.id), ROUTE_IDS)
})
