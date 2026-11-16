#!/usr/bin/env node
/**
 * 冒烟测试：走插件自己的 adapter 栈（PiAiAdapter + pi-ai → DuMate 网关），
 * 验证「列模型 / 解析模型 / 流式 / 工具调用」四件事。
 *
 * 默认只打 deepseek-v41-flash 一个模型，成本一两分。
 *
 *   node scripts/smoke.mjs "C:\path\console.bce.baidu.com.har"
 *
 * 也能用已有的登录态（~/.dsh/.dumate-auth.json）：
 *   node scripts/smoke.mjs
 *
 * Cookie 只在内存里流转，测试结束删除临时文件。
 */

import { readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const TEST_MODEL = 'deepseek-v41-flash'

function pickCookieFromHar(path) {
  const har = JSON.parse(readFileSync(path, 'utf8'))
  let best = null
  for (const entry of har.log.entries) {
    let host = ''
    try {
      host = new URL(entry.request.url).host
    } catch {
      continue
    }
    if (!host.endsWith('baidu.com')) continue
    const hit = entry.request.headers.find((h) => h.name.toLowerCase() === 'cookie')
    if (!hit?.value?.includes('bce-sessionid')) continue
    if (!best || hit.value.length > best.length) best = hit.value
  }
  if (!best) throw new Error('HAR 里没有可用的 bce-sessionid Cookie')
  return best
}

let tempAuthFile
try {
  const harPath = process.argv[2]
  if (harPath) {
    tempAuthFile = join(tmpdir(), `dumate-smoke-${process.pid}.json`)
    writeFileSync(
      tempAuthFile,
      JSON.stringify({ version: 1, cookie: pickCookieFromHar(harPath), savedAt: new Date().toISOString() }),
      { encoding: 'utf8', mode: 0o600 },
    )
    process.env.DUMATE_AUTH_FILE = tempAuthFile
    console.log(`登录态：HAR（临时文件 ${tempAuthFile}）`)
  } else {
    console.log('登录态：~/.dsh/.dumate-auth.json')
  }

  const { DumateAuth } = await import('../lib/auth.mjs')
  const { DumateCatalog } = await import('../lib/catalog.mjs')
  const { createDumateAdapter } = await import('../lib/adapter.mjs')
  const { createUserMessage } = await import('@deepseek-ai/dsh-llm')

  const auth = new DumateAuth({})
  const catalog = new DumateCatalog()
  const { adapter } = createDumateAdapter({ auth, catalog })

  const who = await auth.whoami()
  console.log(`账号：${who.name}  订阅=${who.subscribed}  积分=${who.balance}/${who.total}`)

  const models = await adapter.listModels('dumate')
  console.log(`模型数：${models.length}  →  ${models.map((m) => m.id).slice(0, 4).join(', ')} …`)

  const resolved = await adapter.resolveModel('dumate', TEST_MODEL)
  console.log(`解析 ${TEST_MODEL}：context=${resolved.context?.contextWindow}  efforts=${resolved.reasoning?.efforts?.map((e) => e.id).join('/') ?? '-'}`)

  console.log(`\n流式 + 工具调用测试（${TEST_MODEL}）…`)
  const chunks = []
  const started = Date.now()
  const stream = adapter.stream({
    provider: 'dumate',
    model: TEST_MODEL,
    reasoningEffort: 'high',
    maxTokens: 512,
    messages: [createUserMessage({ content: [{ type: 'text', text: '现在北京时间几点？必须调用 get_time 工具。' }] })],
    tools: [
      {
        name: 'get_time',
        description: '返回指定时区的当前时间',
        parameters: {
          type: 'object',
          properties: { tz: { type: 'string', description: 'IANA 时区' } },
          required: [],
        },
      },
    ],
    signal: AbortSignal.timeout(120_000),
  })

  for await (const chunk of stream) chunks.push(chunk)

  const tally = new Map()
  let text = ''
  let reasoning = ''
  let usage
  const toolCalls = new Map()
  let finish
  for (const chunk of chunks) {
    tally.set(chunk.type, (tally.get(chunk.type) ?? 0) + 1)
    if (chunk.type === 'text-delta') text += chunk.text ?? ''
    if (chunk.type === 'reasoning-delta') reasoning += chunk.text ?? ''
    if (chunk.type === 'usage') usage = chunk.usage
    // tool-call-delta 是增量帧：参数按片段累加，name 在每帧里是完整值（取最后一次，别拼）
    if (chunk.type === 'tool-call-delta') {
      const slot = toolCalls.get(chunk.id) ?? { id: chunk.id, name: '', args: '' }
      if (chunk.name) slot.name = chunk.name
      if (chunk.argumentsDelta) slot.args += chunk.argumentsDelta
      toolCalls.set(chunk.id, slot)
    }
    if (chunk.type === 'finish') finish = chunk.reason ?? chunk.finish
  }

  console.log(`耗时 ${Date.now() - started}ms  帧数 ${chunks.length}`)
  console.log(`chunk 类型：${[...tally.entries()].map(([k, v]) => `${k}×${v}`).join(', ')}`)
  console.log(`文本：${JSON.stringify(text.slice(0, 80))}`)
  console.log(`推理：${reasoning.length} 字符`)
  console.log(`工具调用：${toolCalls.size ? JSON.stringify([...toolCalls.values()].map((c) => ({ id: c.id, name: c.name, args: c.args }))) : '(无)'}`)
  console.log(`用量：${usage === undefined ? '(无)' : JSON.stringify(usage)}`)
  console.log(`结束：${JSON.stringify(finish)}`)

  const ok = toolCalls.size > 0 && (finish?.kind === 'tool-calls' || finish?.kind === 'stop')
  console.log(`\n判定：${ok ? '通过' : '未通过'}`)
  process.exitCode = ok ? 0 : 1
} finally {
  if (tempAuthFile) {
    try {
      unlinkSync(tempAuthFile)
    } catch {
      // 已经删了或本来没写成功
    }
  }
}
