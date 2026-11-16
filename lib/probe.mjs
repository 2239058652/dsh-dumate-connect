/**
 * 模型可用性探测。
 *
 * 网关没有 `/models` 端点，所以「清单里这个 id 现在还灵不灵」只能拿一次极小的
 * chat 请求去问。每次约 8 个输出 token，成本可以忽略。
 *
 * 并发固定 2：探测是人工触发的，没必要把账号打到限流。
 *
 * @module dsh-dumate-connect/probe
 */

import { CLIENT_UA, GATEWAY_BASE } from './models.mjs'

const CHAT_URL = `${GATEWAY_BASE}/chat/completions`
const PROBE_TIMEOUT_MS = 45_000
const MAX_CONCURRENCY = 2

/**
 * 分桶结果：
 * - `ok`        可用
 * - `no-access` 无权限/额度
 * - `bad-id`    id 不存在（清单过期）
 * - `signin`    登录态失效
 * - `error`     其它（限流、上游 5xx、超时）
 */
async function probeOne(id, token) {
  const started = Date.now()
  try {
    const res = await fetch(CHAT_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'User-Agent': CLIENT_UA,
      },
      body: JSON.stringify({
        model: id,
        messages: [{ role: 'user', content: 'ok' }],
        max_tokens: 8,
        stream: false,
      }),
      redirect: 'manual',
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    })
    const latency = Date.now() - started
    if (res.status >= 300 && res.status < 400) {
      return { id, verdict: 'signin', latency, detail: `HTTP ${res.status} 跳转` }
    }
    const text = await res.text()
    if (res.ok) {
      let echoed = ''
      try {
        echoed = String(JSON.parse(text)?.model ?? '')
      } catch {
        return { id, verdict: 'error', latency, detail: '响应不是 JSON' }
      }
      return { id, verdict: 'ok', latency, detail: echoed === id ? '' : `回显 ${echoed || '(空)'}` }
    }
    const detail = (() => {
      try {
        const payload = JSON.parse(text)
        return String(payload?.error?.message ?? payload?.message ?? '').slice(0, 160)
      } catch {
        return text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 160)
      }
    })()
    let verdict = 'error'
    if (res.status === 401 || res.status === 403) verdict = /登录|login|sign/i.test(detail) ? 'signin' : 'no-access'
    else if (res.status === 404) verdict = 'bad-id'
    else if (res.status === 429) verdict = 'error'
    else if (res.status >= 500) verdict = 'error'
    else if (/无权限|not\s*authorized|forbidden|permission|额度|余额|积分/i.test(detail)) verdict = 'no-access'
    return { id, verdict, latency, detail }
  } catch (error) {
    return {
      id,
      verdict: 'error',
      latency: Date.now() - started,
      detail: error?.name === 'TimeoutError' ? '超时' : (error?.message ?? String(error)).slice(0, 160),
    }
  }
}

/**
 * 探测一批模型 id。
 * @param {readonly string[]} ids
 * @param {string} token
 * @returns {Promise<Array<{id: string, verdict: string, latency: number, detail: string}>>}
 */
export async function probeModels(ids, token) {
  const unique = [...new Set(ids.filter((id) => typeof id === 'string' && id !== ''))]
  const results = new Array(unique.length)
  let cursor = 0
  const workers = Array.from({ length: Math.min(MAX_CONCURRENCY, unique.length) }, async () => {
    while (true) {
      const index = cursor++
      if (index >= unique.length) return
      results[index] = await probeOne(unique[index], token)
    }
  })
  await Promise.all(workers)
  return results
}
