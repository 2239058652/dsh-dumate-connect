import { test } from 'node:test'
import assert from 'node:assert/strict'

import { DumateCatalog } from '../lib/catalog.mjs'
import { MODELS } from '../lib/models.mjs'
import { REFERENCE_MODELS } from '../lib/reference.mjs'

test('目录默认只有内置 15 个模型', () => {
  const catalog = new DumateCatalog()
  assert.equal(catalog.all().length, MODELS.length)
  assert.equal(catalog.current().length, MODELS.length)
  assert.deepEqual(catalog.extraIds(), [])
})

test('禁用只影响 current，不动 all', () => {
  const catalog = new DumateCatalog()
  catalog.setBlocked(['glm-53'])
  assert.equal(catalog.all().length, MODELS.length)
  assert.equal(catalog.current().length, MODELS.length - 1)
  assert.equal(catalog.current().some((model) => model.id === 'glm-53'), false)
  assert.equal(catalog.isBlocked('glm-53'), true)
})

test('禁用清单会丢掉目录里不存在的 id', () => {
  const catalog = new DumateCatalog()
  catalog.setBlocked(['glm-53', 'no-such-model', '', 42])
  assert.deepEqual(catalog.blockedIds(), ['glm-53'])
})

test('重复设置禁用清单不涨版本号', () => {
  const catalog = new DumateCatalog()
  catalog.setBlocked(['glm-53'])
  const version = catalog.version
  catalog.setBlocked(['glm-53'])
  assert.equal(catalog.version, version)
  catalog.setBlocked(['glm-53', 'kimi-k3'])
  assert.equal(catalog.version, version + 1)
})

test('额外模型只接受参考清单里的 id，且忽略内置的', () => {
  const catalog = new DumateCatalog()
  catalog.setExtra(['model-text', 'glm-53', 'no-such-model'])

  const extra = catalog.extraIds()
  // model-text 在参考清单里、不在内置 15 个里 → 加入
  // glm-53 已在内置清单 → 忽略；no-such-model 没有元数据 → 忽略
  assert.deepEqual(extra, ['model-text'])
  assert.equal(catalog.all().length, MODELS.length + 1)
  assert.equal(catalog.isExtra('model-text'), true)
  assert.equal(catalog.get('model-text')?.context, 1_000_000)
})

test('清空额外模型后目录回到内置清单', () => {
  const catalog = new DumateCatalog()
  catalog.setExtra(['model-text'])
  catalog.setExtra([])
  assert.equal(catalog.all().length, MODELS.length)
  assert.deepEqual(catalog.extraIds(), [])
})

test('参考清单覆盖全部内置模型，且元数据一致', () => {
  const byId = new Map(REFERENCE_MODELS.map((model) => [model.id, model]))
  for (const model of MODELS) {
    const reference = byId.get(model.id)
    assert.ok(reference, `参考清单缺少 ${model.id}`)
    assert.equal(reference.context, model.context, `${model.id} 上下文不一致`)
    assert.equal(reference.output, model.output, `${model.id} 输出上限不一致`)
    assert.equal(reference.vision, model.vision, `${model.id} 视觉能力不一致`)
    assert.equal(reference.reasoning, model.reasoning, `${model.id} 思考能力不一致`)
  }
})
