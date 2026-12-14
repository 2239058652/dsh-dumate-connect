/**
 * 图片请求目标的契约测试。
 *
 * 用户报的错（DSH 0.3.0 下发图片）：
 *     Image request maxImageBytes must be a positive integer.  (INVALID_ATTACHMENT_REF)
 *
 * 根因有两条，都在 profile 里，不在 adapter 的覆写上：
 *
 * 1. 缺 `requestImageBudgetCount`。0.3.0 的 `resolveImageRequestBudget()` 用
 *    `floor(maxRequestImageBytes / requestImageBudgetCount / 4) * 3` 算字节上限，
 *    而 `default(20)` 只在经过 zod schema 时生效；插件把 profile 对象直接交给
 *    PiAiAdapter（走 `config.profiles()`），所以这个默认值不会被补上，
 *    结果是 `x / undefined` = NaN，一路变成 `maxImageBytes: NaN`。
 *
 * 2. 插件加载的 pi-ai 太旧（0.2.1）。它的内部 `requestImageTarget()` 返回
 *    `{width, height, maxBytes}`，没有 0.3.0 宿主要求的 `maxImageBytes` /
 *    `imageTargetBytes` 两个键。
 *
 * 注意：这两条都发生在 pi-ai 的**模块内函数**里，不经过 `adapter.imageRequestTarget`。
 * 覆写那个方法只影响宿主从外部调用它的场景（例如截图把图片换算成 token），
 * 不影响插件自己发图片。所以下面的用例只断言 profile 字段与数值，不靠覆写兜底。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createDumateAdapter } from '../lib/adapter.mjs'
import { DumateCatalog } from '../lib/catalog.mjs'

const { adapter } = createDumateAdapter({
  auth: { token: async () => 't' },
  catalog: new DumateCatalog(),
})

const profile = adapter.config.profiles().get('dumate')

/**
 * 0.3.0 `resolveImageRequestBudget()` 的算法（逐行对照宿主源码）。
 *
 * 故意保留对 undefined 的原始行为：不写 `?? 20` 之类的兜底，
 * 否则这条用例就测不出"漏字段"了。
 */
function resolveImageRequestBudget(input) {
  const allocatedBytes = Math.floor(input.maxRequestImageBytes / input.requestImageBudgetCount / 4) * 3
  return Math.min(allocatedBytes, input.maxImageBytes ?? input.requestImageMaxBytes ?? 1_048_576)
}

/** 0.3.0 `requestImageTarget()` 的返回形状。 */
function requestImageTarget030(maxImageBytes) {
  return { width: 800, height: 600, maxImageBytes, imageTargetBytes: maxImageBytes }
}

/** 复刻 dsh-attachment-local 0.3.0 的 validateTarget。 */
function validateTarget(target) {
  const need = (value, name) => {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new Error(`${name} must be a positive integer.`)
    }
  }
  need(target.width, 'Image request width')
  need(target.height, 'Image request height')
  need(target.maxImageBytes, 'Image request maxImageBytes')
  need(target.imageTargetBytes, 'Image request imageTargetBytes')
  if (target.imageTargetBytes > target.maxImageBytes) {
    throw new Error('Image request imageTargetBytes must not exceed maxImageBytes.')
  }
}

test('profile 必须有 requestImageBudgetCount，缺了字节上限就是 NaN', () => {
  assert.equal(
    'requestImageBudgetCount' in profile,
    true,
    '缺这个字段 → resolveImageRequestBudget 得到 NaN → 宿主抛 must be a positive integer',
  )
  const value = profile.requestImageBudgetCount
  assert.equal(Number.isSafeInteger(value) && value > 0, true, `requestImageBudgetCount 必须是正安全整数，实际 ${value}`)
})

test('profile 的四个图片预算字段都是正安全整数', () => {
  for (const field of ['maxRequestImageBytes', 'requestImageBudgetCount', 'requestImagePixelBudget', 'requestImageMaxBytes']) {
    const value = profile[field]
    assert.equal(Number.isSafeInteger(value) && value > 0, true, `${field} 必须是正安全整数，实际 ${value}`)
  }
})

test('按 0.3.0 公式算出的字节上限是有限正整数', () => {
  const bytes = resolveImageRequestBudget(profile)
  assert.equal(Number.isNaN(bytes), false, '不能是 NaN')
  assert.equal(Number.isSafeInteger(bytes) && bytes > 0, true, `实际算出 ${bytes}`)
})

test('字节上限保持 1 MiB，与升级前一致（不悄悄降画质）', () => {
  // 0.2.x 时期 maxImageBytes 就等于 requestImageMaxBytes = 1 MiB。
  // 若把 requestImageBudgetCount 取成 0.3.0 的默认 20，会压到 768 KiB，
  // 那是顺手降低了图片质量，不属于修 bug 该带来的变化。
  const bytes = resolveImageRequestBudget(profile)
  assert.equal(bytes, 1_048_576, `期望 1 MiB，实际 ${bytes}（count=${profile.requestImageBudgetCount}）`)

  const withDefault20 = resolveImageRequestBudget({ ...profile, requestImageBudgetCount: 20 })
  assert.equal(withDefault20, 786_432, 'count=20 会压到 768KiB，故不采用默认值')
})

test('0.3.0 内部链路产出的 target 能通过宿主校验', () => {
  const bytes = resolveImageRequestBudget(profile)
  validateTarget(requestImageTarget030(bytes))
})

test('旧版 pi-ai 的 target 形状过不了 0.3.0 校验（说明必须升依赖）', () => {
  // 0.2.1 内部 requestImageTarget() 返回的就是这三个键
  const legacyTarget = { width: 800, height: 600, maxBytes: 1_048_576 }
  assert.throws(
    () => validateTarget(legacyTarget),
    /Image request maxImageBytes must be a positive integer/,
  )
})

test('profile 不含 0.3.0 禁止的字段', () => {
  // rejectRemovedFields / resolveProfiles 会直接抛错
  assert.equal('provider' in profile, false, 'provider 已移到 providers 字典的键上')
  assert.equal('maxRetries' in profile, false, 'maxRetries 已移除，用 dsh-llm-retry 组合')
  assert.equal('maxRetryDelayMs' in profile, false)
  // 这两个是内部派生值，禁止配置
  assert.equal('maxImageBytes' in profile, false, 'maxImageBytes 内部派生')
  assert.equal('imageTargetBytes' in profile, false, 'imageTargetBytes 内部派生')
})

test('adapter 仍覆写 imageRequestTarget（宿主外部调用需要 0.3.0 形状）', async () => {
  const target = await adapter.imageRequestTarget('dumate', 'model-text', {
    attachmentId: 'x', width: 800, height: 600, bytes: 200_000,
  })
  validateTarget(target)
})
