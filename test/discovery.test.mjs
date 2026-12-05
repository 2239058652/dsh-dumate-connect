/**
 * 运行时模型目录发现。
 *
 * 用注入的 fetcher，不发真实请求。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { DumateDiscovery, entryOf, rowsOf } from '../lib/discovery.mjs'
import { DumateCatalog } from '../lib/catalog.mjs'

/** 造一行合格的目录数据（带 limit 与模态）。 */
function row(id, overrides = {}) {
  return {
    id,
    limit: { input: 200_000, output: 32_000 },
    modalities: { input: ['text'], output: ['text'] },
    ...overrides,
  }
}

/** 造一个返回固定 JSON 的 fetcher。 */
function fetcherOf(payload, status = 200) {
  const calls = []
  const fetch = async (url, init) => {
    calls.push({ url, init })
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => payload,
    }
  }
  return { fetch, calls }
}

test('拉到目录后提交给 catalog 并给出新发现的 id', async () => {
  const catalog = new DumateCatalog()
  const { fetch } = fetcherOf({
    data: [
      row('deepseek-v41-flash'), // 内置已有
      row('brand-new-model'), // 未登记
      row('qwen3-embedding-4b'), // 内部件
      row('llm-mock'),
      row('dumate-image0.1'),
      row('model-routing'),
    ],
  })
  const discovery = new DumateDiscovery({ fetcher: fetch, catalog })
  const result = await discovery.refresh({ token: 't' })

  assert.deepEqual(result.unknown, ['brand-new-model'])
  // 目录已经提交：选择器里应当能看到目录给的模型
  assert.equal(catalog.discovered, true)
  const ids = catalog.all().map((model) => model.id)
  assert.equal(ids.includes('deepseek-v41-flash'), true)
  assert.equal(ids.includes('brand-new-model'), true)
  assert.equal(ids.includes('qwen3-embedding-4b'), false)
})

test('请求带上完整身份头（含之前漏掉的 X-Dumate-Api-Protocol）', async () => {
  const { fetch, calls } = fetcherOf({ data: [row('m1')] })
  const discovery = new DumateDiscovery({ fetcher: fetch })
  await discovery.refresh({ token: 'tok-123', accountId: 'acc-9' })

  assert.equal(calls.length, 1)
  assert.match(calls[0].url, /\/gateway\/apis\/v1\/models$/)
  const h = calls[0].init.headers
  assert.equal(h.Authorization, 'Bearer tok-123')
  assert.equal(h['X-Dumate-Api-Protocol'], 'openai')
  assert.equal(h['X-Dumate-Account-Id'], 'acc-9')
  assert.equal(h['X-Appbuilder-Dumate-Account-Id'], 'acc-9')
  assert.equal(h['X-Dumate-Prd-Source'], 'personal')
  assert.match(h['User-Agent'], /^DumateApp\//)
})

test('三种响应形状都认', async () => {
  for (const payload of [
    { data: [row('a')] },
    { models: [row('b')] },
    { result: { models: [row('c')] } },
    [row('d')],
  ]) {
    const { fetch } = fetcherOf(payload)
    const discovery = new DumateDiscovery({ fetcher: fetch })
    const result = await discovery.refresh({ token: 't' })
    assert.equal(result.ids.length, 1, JSON.stringify(payload))
  }
})

test('刻意排除的路由档位不进目录、也不算新发现', async () => {
  const catalog = new DumateCatalog()
  const { fetch } = fetcherOf({
    data: [
      row('model-text'),
      row('dm-auto-model/text.L0'),
      row('dm-auto-model/text.L1'),
      row('dm-auto-model/text.L2'),
      row('dm-auto-model/mm.L0'),
      row('dm-auto-model/mm.L1'),
      row('dm-auto-model/mm.L2'),
      row('genuinely-new'),
    ],
  })
  const discovery = new DumateDiscovery({ fetcher: fetch, catalog })
  const result = await discovery.refresh({ token: 't' })

  assert.deepEqual(result.unknown, ['genuinely-new'])
  const ids = catalog.all().map((model) => model.id)
  assert.equal(ids.includes('model-text'), false, '路由档位不该进选择器')
  assert.equal(ids.includes('genuinely-new'), true)
})

test('目录元数据优先于内置表', async () => {
  const catalog = new DumateCatalog()
  const { fetch } = fetcherOf({
    data: [row('deepseek-v41-flash', { limit: { input: 5_000, output: 1_000 } })],
  })
  const discovery = new DumateDiscovery({ fetcher: fetch, catalog })
  await discovery.refresh({ token: 't' })
  const model = catalog.get('deepseek-v41-flash')
  assert.equal(model.context, 5_000)
  assert.equal(model.output, 1_000)
})

test('缺 limit 的行用内置表补，补不上才丢', async () => {
  const fallbackById = new Map([
    ['known-one', { id: 'known-one', name: 'Known', context: 100_000, output: 8_000, vision: false, reasoning: false }],
  ])
  // 内置表里有 → 用它的元数据补
  const kept = entryOf({ id: 'known-one' }, fallbackById)
  assert.equal(kept.context, 100_000)
  assert.equal(kept.discovered, false)
  // 内置表里没有、目录也没给 → 丢
  assert.equal(entryOf({ id: 'mystery' }, fallbackById), undefined)
})

test('输入模态不含 text 的行被排除（如纯向量模型）', () => {
  const fallbackById = new Map()
  assert.equal(entryOf(row('embed-x', { modalities: { input: ['embedding'] } }), fallbackById), undefined)
  // 没声明模态时不因此丢弃
  assert.notEqual(entryOf({ id: 'no-modality', limit: { input: 1000, output: 100 } }, fallbackById), undefined)
})

test('HTTP 失败返回 undefined，目录保持原状', async () => {
  const catalog = new DumateCatalog()
  const before = catalog.all().length
  const { fetch } = fetcherOf({}, 500)
  const discovery = new DumateDiscovery({ fetcher: fetch, catalog })
  assert.equal(await discovery.refresh({ token: 't' }), undefined)
  assert.equal(discovery.peek(), undefined)
  assert.equal(catalog.all().length, before, '失败不该清空目录')
  assert.equal(catalog.discovered, false)
})

test('3xx 视为登录失效，不算成功', async () => {
  const { fetch } = fetcherOf({}, 302)
  const discovery = new DumateDiscovery({ fetcher: fetch })
  assert.equal(await discovery.refresh({ token: 't' }), undefined)
  assert.match(discovery.lastError, /跳转/)
})

test('fetcher 抛错也返回 undefined 并记下原因', async () => {
  const discovery = new DumateDiscovery({
    fetcher: async () => { throw new Error('网络断了') },
  })
  assert.equal(await discovery.refresh({ token: 't' }), undefined)
  assert.equal(discovery.lastError, '网络断了')
})

test('空目录不算成功（不覆盖现有目录）', async () => {
  const catalog = new DumateCatalog()
  const before = catalog.all().length
  const { fetch } = fetcherOf({ data: [] })
  const discovery = new DumateDiscovery({ fetcher: fetch, catalog })
  assert.equal(await discovery.refresh({ token: 't' }), undefined)
  assert.equal(catalog.all().length, before)
})

test('插件入口没有定时刷新目录（只有启动一次 + 手动按钮）', async () => {
  // 守护用例：dsh-codearts-connect 是启动 + 每小时，但它的模型按账号授予且会变，
  // DuMate 是个人订阅、运行期模型不会变，多问一次只是多一分限流风险。
  // 有人要是把定时器加回来，这里会挂。
  const { readFileSync } = await import('node:fs')
  const { fileURLToPath } = await import('node:url')
  const source = readFileSync(fileURLToPath(new URL('../index.mjs', import.meta.url)), 'utf8')
  assert.equal(
    /setInterval\(\s*\(\)\s*=>\s*void\s+refreshModels/.test(source),
    false,
    'index.mjs 里不该有定时刷新模型目录的 setInterval',
  )
  // 但启动时那次要在
  assert.match(source, /void refreshModels\(\)/, '启动时应当拉一次')
})

test('TTL 内不重复请求，force 才重新拉', async () => {
  const { fetch, calls } = fetcherOf({ data: [row('x')] })
  const discovery = new DumateDiscovery({ fetcher: fetch })
  await discovery.refresh({ token: 't' })
  await discovery.refresh({ token: 't' })
  assert.equal(calls.length, 1, 'TTL 内应复用缓存')
  await discovery.refresh({ token: 't', force: true })
  assert.equal(calls.length, 2, 'force 应绕过 TTL')
})

test('peek 同步返回上次结果', async () => {
  const { fetch } = fetcherOf({ data: [row('x')] })
  const discovery = new DumateDiscovery({ fetcher: fetch })
  assert.equal(discovery.peek(), undefined)
  await discovery.refresh({ token: 't' })
  assert.deepEqual(discovery.peek().unknown, ['x'])
})

test('rowsOf 对非法输入返回空数组', () => {
  assert.deepEqual(rowsOf(null), [])
  assert.deepEqual(rowsOf({}), [])
  assert.deepEqual(rowsOf({ data: 'not-array' }), [])
})
