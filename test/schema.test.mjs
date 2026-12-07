import { test } from 'node:test'
import assert from 'node:assert/strict'

import { inlineLocalRefs, withInlinedToolSchemas } from '../lib/schema.mjs'

test('内联 $defs 引用，并删掉顶层 $defs', () => {
  const schema = {
    type: 'object',
    properties: { level: { $ref: '#/$defs/Level' } },
    $defs: { Level: { type: 'string', enum: ['low', 'high'] } },
  }
  const inlined = inlineLocalRefs(schema)
  assert.deepEqual(inlined.properties.level, { type: 'string', enum: ['low', 'high'] })
  assert.equal(inlined.$defs, undefined)
  assert.equal(JSON.stringify(inlined).includes('$ref'), false)
})

test('递归引用退化成 object 而不是死循环', () => {
  const schema = {
    type: 'object',
    properties: { node: { $ref: '#/$defs/Node' } },
    $defs: { Node: { type: 'object', properties: { child: { $ref: '#/$defs/Node' } } } },
  }
  const inlined = inlineLocalRefs(schema)
  assert.equal(inlined.properties.node.type, 'object')
  assert.equal(JSON.stringify(inlined).includes('$ref'), false)
})

test('解析不了的引用原样保留（不猜）', () => {
  const schema = { type: 'object', properties: { x: { $ref: '#/$defs/Missing' } } }
  const inlined = inlineLocalRefs(schema)
  assert.equal(inlined.properties.x.$ref, '#/$defs/Missing')
})

test('入参不被修改', () => {
  const schema = { type: 'object', properties: { a: { $ref: '#/$defs/A' } }, $defs: { A: { type: 'number' } } }
  const before = JSON.stringify(schema)
  inlineLocalRefs(schema)
  assert.equal(JSON.stringify(schema), before)
})

test('带兄弟字段的 $ref 合并结果', () => {
  const schema = {
    type: 'object',
    properties: { p: { $ref: '#/$defs/P', description: '路径' } },
    $defs: { P: { type: 'string' } },
  }
  const inlined = inlineLocalRefs(schema)
  assert.deepEqual(inlined.properties.p, { type: 'string', description: '路径' })
})

test('withInlinedToolSchemas 只处理 parameters，不碰其他字段', () => {
  const options = {
    model: 'm',
    tools: [{ name: 't', description: 'd', parameters: { type: 'object', properties: { a: { $ref: '#/$defs/A' } }, $defs: { A: { type: 'string' } } } }],
  }
  const next = withInlinedToolSchemas(options)
  assert.equal(next.tools[0].name, 't')
  assert.equal(JSON.stringify(next.tools[0].parameters).includes('$ref'), false)
  assert.equal(JSON.stringify(options).includes('$ref'), true, '原对象不变')
})

test('没有工具时返回同一个对象（保持身份）', () => {
  const options = { model: 'm' }
  assert.equal(withInlinedToolSchemas(options), options)
})
