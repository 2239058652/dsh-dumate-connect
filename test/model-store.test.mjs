/**
 * 冒烟：dumate / qwenwork 两个手写 ESM 宿主半身的 `ModelStore` 落盘行为。
 *
 *   node test/model-store.test.mjs
 */

import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DumateModelStore, dumateModelsPath } from '../lib/model-store.mjs'

const label = (what) => `dumate: ${what}`

// 1. 文件不存在 => 全部启用
{
  const dir = await mkdtemp(join(tmpdir(), 'ms-dumate-'))
  const file = join(dir, 'models.json')
  const store = new DumateModelStore(file)
  assert.deepEqual(await store.load(), [], label('文件缺失应为全部启用'))
  assert.deepEqual(store.blocked(), [], label('blocked 同步可读'))
  await rm(dir, { recursive: true, force: true })
}

// 2. 读到已存清单
{
  const dir = await mkdtemp(join(tmpdir(), 'ms-dumate-'))
  const file = join(dir, 'models.json')
  await writeFile(file, JSON.stringify({ version: 1, disabledModels: ['a', 'b'] }), 'utf8')
  const store = new DumateModelStore(file)
  assert.deepEqual(store.loadSync(), ['a', 'b'], label('同步读盘'))
  await rm(dir, { recursive: true, force: true })
}

// 3. 文件损坏 => 全部启用
{
  const dir = await mkdtemp(join(tmpdir(), 'ms-dumate-'))
  const file = join(dir, 'models.json')
  await writeFile(file, 'not json', 'utf8')
  const store = new DumateModelStore(file)
  assert.deepEqual(store.loadSync(), [], label('损坏文件应为全部启用'))
  await rm(dir, { recursive: true, force: true })
}

// 4. 过滤垃圾项 + 去重 + 落盘
{
  const dir = await mkdtemp(join(tmpdir(), 'ms-dumate-'))
  const file = join(dir, 'models.json')
  await writeFile(file, JSON.stringify({ version: 1, disabledModels: ['a', '', 42, null, 'b'] }), 'utf8')
  const store = new DumateModelStore(file)
  assert.deepEqual(store.loadSync(), ['a', 'b'], label('过滤垃圾项'))
  await store.save(['x', 'x', 'y'])
  assert.deepEqual(store.blocked(), ['x', 'y'], label('内存立即生效 + 去重'))
  const onDisk = JSON.parse(await readFile(file, 'utf8'))
  assert.deepEqual(onDisk.disabledModels, ['x', 'y'], label('落盘'))
  await rm(dir, { recursive: true, force: true })
}

// 5. 显式清空 = 全部启用
{
  const dir = await mkdtemp(join(tmpdir(), 'ms-dumate-'))
  const file = join(dir, 'models.json')
  const store = new DumateModelStore(file)
  await store.save(['a'])
  await store.save([])
  assert.deepEqual(store.blocked(), [], label('显式清空'))
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).disabledModels, [], label('清空也落盘'))
  await rm(dir, { recursive: true, force: true })
}

// 6. loadSync 必须在任何早写之前把磁盘内容读进内存：卡片路由在 apply() 里就注册了，
//    shim 却可能还没 ready，这中间的一次开关写入会把已有清单整份覆盖掉。
{
  const dir = await mkdtemp(join(tmpdir(), 'ms-dumate-early-'))
  const file = join(dir, 'models.json')
  await writeFile(file, JSON.stringify({ version: 1, disabledModels: ['keep1', 'keep2'] }), 'utf8')
  const store = new DumateModelStore(file)
  store.loadSync()
  assert.equal(store.hasFile(), true, label('loadSync 之后 hasFile 为 true'))
  assert.deepEqual([...store.blocked()], ['keep1', 'keep2'], label('loadSync 读到已有条目'))
  await store.save([...store.blocked(), 'added'])
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).disabledModels, ['keep1', 'keep2', 'added'], label('早写不丢已有条目'))
  await rm(dir, { recursive: true, force: true })
}

// 7. 写入失败时内存不得提交半成品。
{
  const dir = await mkdtemp(join(tmpdir(), 'ms-dumate-failed-'))
  const file = join(dir, 'models.json')
  const store = new DumateModelStore(file)
  await store.save(['stable'])
  const original = [...store.blocked()]
  const originalFound = store.hasFile()

  // Windows 不允许在文件仍存在时将临时文件 rename 覆盖目标；让 fallback 目标变成目录，
  // 以可预测的本地 I/O 错误覆盖 tmp 写入和目标写入两条持久化路径。
  await rm(file, { force: true })
  const { mkdir } = await import('node:fs/promises')
  await mkdir(file)
  await assert.rejects(store.save(['must-not-commit']))
  assert.deepEqual(store.blocked(), original, label('写盘失败时保留原缓存'))
  assert.equal(store.hasFile(), originalFound, label('写盘失败时保留迁移标记'))
  await rm(dir, { recursive: true, force: true })
}

// 8. 路径后缀
assert.match(dumateModelsPath(), /\.dumate-models\.json$/, label('路径后缀'))

console.log('PASS  dumate model store')
