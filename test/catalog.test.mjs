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

// ── 运行时目录（setDiscovered）────────────────────────────────────────────

/** 造一条目录条目。 */
function entry(id, context = 200_000, output = 32_000) {
  return { id, name: id.toUpperCase(), context, output, vision: false, reasoning: false }
}

test('目录发现与内置表取并集，不整份替换', () => {
  const catalog = new DumateCatalog()
  assert.equal(catalog.discovered, false)
  catalog.setDiscovered([entry('a-model', 500_000), entry('b-model', 400_000)])
  assert.equal(catalog.discovered, true)
  const ids = catalog.all().map((model) => model.id)
  // 目录给的进来了
  assert.equal(ids.includes('a-model'), true)
  assert.equal(ids.includes('b-model'), true)
  // 内置表里目录没给的**保留** —— 这是关键：目录返回得少不该清空选择器
  assert.equal(ids.includes('deepseek-v41-flash'), true)
  assert.equal(ids.includes('glm-53'), true)
  assert.equal(ids.length, MODELS.length + 2)
})

test('目录条目的元数据优先于内置表', () => {
  const catalog = new DumateCatalog()
  const before = catalog.get('deepseek-v41-flash').context
  catalog.setDiscovered([entry('deepseek-v41-flash', 512_000, 64_000)])
  const after = catalog.get('deepseek-v41-flash')
  assert.notEqual(before, 512_000, '前置条件：内置值与目录值不同才有意义')
  assert.equal(after.context, 512_000)
  assert.equal(after.output, 64_000)
})

test('目录发现不清空用户的禁用清单', () => {
  // 回归哨兵：曾经 setDiscovered 里写 `this.#blocked = new Set()`，理由是
  // 「旧禁用清单里的 id 可能已不存在」。而启动顺序是「先应用落盘的禁用，
  // 再拉目录」，于是每次启动都把用户的禁用全部撤销。
  const catalog = new DumateCatalog()
  catalog.setBlocked(['glm-53', 'kimi-k3'])
  catalog.setDiscovered([
    entry('glm-53', 1_000_000, 128_000),
    entry('kimi-k3', 1_048_576, 1_048_576),
    entry('deepseek-v41-flash', 1_000_000, 384_000),
  ])
  assert.deepEqual(catalog.blockedIds(), ['glm-53', 'kimi-k3'], '禁用设置必须保留')
  assert.equal(catalog.current().some((model) => model.id === 'glm-53'), false)
  assert.equal(catalog.current().some((model) => model.id === 'kimi-k3'), false)
})

test('目录抖动时禁用清单也不动（避免写盘时丢配置）', () => {
  const catalog = new DumateCatalog()
  catalog.setBlocked(['glm-53'])
  // 第一次目录里还有 glm-53
  catalog.setDiscovered([entry('glm-53'), entry('other')])
  assert.deepEqual(catalog.blockedIds(), ['glm-53'])
  // 第二次目录里暂时没有（上游抖动 / 账号权限波动）
  catalog.setDiscovered([entry('other')])
  assert.deepEqual(catalog.blockedIds(), ['glm-53'], '临时缺失不该把 id 从清单里摘掉')
})

test('目录条目缺上下文/输出时整个丢弃', () => {
  const catalog = new DumateCatalog()
  catalog.setDiscovered([
    entry('good'),
    { id: 'no-context', name: 'x', output: 1000 },
    { id: 'no-output', name: 'x', context: 1000 },
    { id: 'zero', name: 'x', context: 0, output: 0 },
    { id: '', name: 'x', context: 1, output: 1 },
  ])
  const ids = catalog.all().map((model) => model.id)
  // 合格的进来了；不合格的连 id 都没有
  assert.equal(ids.includes('good'), true)
  assert.equal(ids.includes('no-context'), false)
  assert.equal(ids.includes('no-output'), false)
  assert.equal(ids.includes('zero'), false)
  assert.equal(ids.includes(''), false)
})

test('目录发现按 id 去重，空的/非法输入不覆盖现有目录', () => {
  const catalog = new DumateCatalog()
  catalog.setDiscovered([entry('a'), entry('a'), entry('b')])
  const afterFirst = catalog.all().map((model) => model.id)
  assert.equal(afterFirst.filter((id) => id === 'a').length, 1, '重复 id 应去重')
  assert.equal(afterFirst.includes('b'), true)
  // 空数组 / 非数组不该把目录清空
  catalog.setDiscovered([])
  catalog.setDiscovered(null)
  assert.deepEqual(catalog.all().map((model) => model.id), afterFirst)
})

test('目录与 extraModels 合并：extra 补目录没有的 id', () => {
  const catalog = new DumateCatalog()
  catalog.setExtra(['model-text'])
  catalog.setDiscovered([entry('from-catalog')])
  const ids = catalog.all().map((model) => model.id)
  assert.equal(ids.includes('from-catalog'), true)
  // extraModels 是用户手动决定，即使 discovery 把它排除了也能加回来
  assert.equal(ids.includes('model-text'), true)
})

test('目录内容不变时不涨版本号（避免无谓重建 provider 快照）', () => {
  const catalog = new DumateCatalog()
  catalog.setDiscovered([entry('a'), entry('b')])
  const version = catalog.version
  catalog.setDiscovered([entry('a'), entry('b')])
  assert.equal(catalog.version, version)
  // 元数据变了就要涨
  catalog.setDiscovered([entry('a', 999_999), entry('b')])
  assert.equal(catalog.version, version + 1)
})
