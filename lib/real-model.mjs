/**
 * 上游「真实模型」探针。
 *
 * 百度搭子走智能路由：请求里 `model` 是 `model-text` / `dm-auto-model/text.Lx` 这类
 * 入口名，响应 body 也不说实际模型。2026-12-07 实测发现**响应头**里有：
 *
 *     X-Dumate-Gw-Realmodel:            deepseek-v4.1-flash-low-latency-1017
 *     X-Dumate-Gw-Realmodel-Displayname: DeepSeek-V4.1 Flash
 *     X-Ratelimit-Remaining-Requests / -Tokens
 *
 * 客户端自己也不展示这些值（它的 UI 只显示入口名），但日志里留着。这里把它们记下来，
 * 让用户在状态卡片里看到「刚才那次请求实际由哪个模型服务」。
 *
 * 归属方式：`onResponse` 在响应体消费前触发，记下时间戳；一次请求结束时取
 * 「开始时间之后最早的一条未被认领的记录」。并发请求理论上可能错配，因此只用于展示，
 * 不参与计费或路由决策。
 *
 * @module dsh-dumate-connect/real-model
 */

/** 响应头大小写不敏感取值。 */
function headerValue(headers, name) {
  if (headers === undefined || headers === null) return undefined
  const wanted = name.toLowerCase()
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted && typeof value === 'string' && value !== '') return value
  }
  return undefined
}

/** 把 `"12345"` 变成数字；不合法就是 undefined。 */
function asInteger(text) {
  if (text === undefined) return undefined
  const value = Number(text)
  return Number.isFinite(value) ? value : undefined
}

export class RealModelTracker {
  constructor() {
    /** @type {Array<{at:number,id:string,name:string,requested:string,remainingRequests?:number,remainingTokens?:number}>} */
    this.observations = []
    /** @type {object | undefined} */
    this.last = undefined
  }

  /**
   * 收到 HTTP 响应头。
   *
   * @param {Record<string, string> | undefined} headers
   * @param {string} requestedModel 本次请求的入口名（model-text 等）
   */
  observe(headers, requestedModel) {
    const id = headerValue(headers, 'x-dumate-gw-realmodel')
    if (id === undefined) return
    const observation = {
      at: Date.now(),
      id,
      name: headerValue(headers, 'x-dumate-gw-realmodel-displayname') ?? '',
      requested: typeof requestedModel === 'string' ? requestedModel : '',
      remainingRequests: asInteger(headerValue(headers, 'x-ratelimit-remaining-requests')),
      remainingTokens: asInteger(headerValue(headers, 'x-ratelimit-remaining-tokens')),
    }
    this.observations.push(observation)
    // 只留最近 50 条用于归属，内存里不无限长。
    if (this.observations.length > 50) this.observations.splice(0, this.observations.length - 50)
    this.last = observation
  }

  /**
   * 认领一次请求对应的观测：返回开始时间之后最早、尚未被认领的一条。
   *
   * @param {number} startedAt
   */
  claimSince(startedAt) {
    const index = this.observations.findIndex((item) => item.at >= startedAt && item.claimed !== true)
    if (index === -1) return undefined
    const observation = this.observations[index]
    observation.claimed = true
    return observation
  }

  /** 给状态卡片看的快照；没有任何请求时返回 undefined。 */
  snapshot() {
    if (this.last === undefined) return undefined
    return {
      id: this.last.id,
      name: this.last.name,
      requested: this.last.requested,
      at: this.last.at,
      ...(this.last.remainingRequests === undefined ? {} : { remainingRequests: this.last.remainingRequests }),
      ...(this.last.remainingTokens === undefined ? {} : { remainingTokens: this.last.remainingTokens }),
    }
  }
}
