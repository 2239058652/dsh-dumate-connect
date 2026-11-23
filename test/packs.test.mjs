import { test } from 'node:test'
import assert from 'node:assert/strict'

import { packListOf } from '../lib/auth.mjs'

/**
 * `packListOf` 把上游 `quota_overview` 的两组积分包归一成一张清单。
 * 样本取自本机实测响应（2026-11-23），数值等价、字段名与类型一致。
 */

test('订阅包与赠送包合并成一张清单，按到期升序', () => {
  const packs = packListOf({
    isSubscribed: true,
    totalPoints: '29100.00',
    usedPoints: '1.83',
    subscription: [{
      totalPoints: '25000.00', usedPoints: '1.83',
      startDate: 1794754283, expireDate: 1797346283, pointsExpireDate: 1797346283,
      packageType: 'plan_pro', source: 'operation_redeem', status: 'active',
      autoRenewStatus: 'none',
    }],
    incremental: [
      { totalPoints: '500.00', usedPoints: '0.00', expireDate: 1797964799, packageType: 'grant_point', source: 'login_bonus', status: 'active' },
      { totalPoints: '100.00', usedPoints: '0.00', expireDate: 1795449600, packageType: 'grant_point', source: 'daily_login_grant', status: 'active' },
    ],
  })

  assert.equal(packs.length, 3)
  // 到期最早的排最前：每日赠送（11-24）→ 订阅（12-15）→ 签到（12-22）
  assert.deepEqual(packs.map((p) => p.source), ['daily_login_grant', 'operation_redeem', 'login_bonus'])
  assert.equal(packs[1].kind, 'subscription')
  assert.equal(packs[0].kind, 'incremental')
})

test('秒级时间戳换算成 epoch ms', () => {
  const [pack] = packListOf({
    subscription: [{
      totalPoints: '100', usedPoints: '0',
      startDate: 1794754283, expireDate: 1797346283, pointsExpireDate: 1797346283,
      packageType: 'plan_pro', source: 'operation_redeem', status: 'active',
    }],
  })
  assert.equal(pack.startAt, 1794754283000)
  assert.equal(pack.expireAt, 1797346283000)
  assert.equal(pack.pointsExpireAt, 1797346283000)
})

test('remain 是 total - used，保留小数', () => {
  const [pack] = packListOf({
    subscription: [{ totalPoints: '25000.00', usedPoints: '1.83', expireDate: 1797346283, source: 'operation_redeem', packageType: 'plan_pro', status: 'active' }],
  })
  assert.equal(pack.remain, 24998.17)
})

test('autoRenew 只在有值时才带出来', () => {
  const withRenew = packListOf({ subscription: [{ totalPoints: '1', usedPoints: '0', autoRenewStatus: 'none', packageType: 'x', source: 'y' }] })
  assert.equal(withRenew[0].autoRenew, 'none')
  const without = packListOf({ subscription: [{ totalPoints: '1', usedPoints: '0', autoRenewStatus: '', packageType: 'x', source: 'y' }] })
  assert.equal('autoRenew' in without[0], false)
})

test('缺失或非法结构返回空数组，不抛错', () => {
  assert.deepEqual(packListOf({}), [])
  assert.deepEqual(packListOf({ subscription: [], incremental: [] }), [])
  // 字段是字符串而非数组
  assert.deepEqual(packListOf({ subscription: 'nope', incremental: null }), [])
  assert.deepEqual(packListOf(null), [])
  assert.deepEqual(packListOf(undefined), [])
})

test('脏条目被跳过，不往界面放 0/0 的空包', () => {
  const packs = packListOf({
    // 数字、null、空对象、以及 totalPoints 不是数字的条目
    subscription: [1, null, {}, { totalPoints: 'abc', usedPoints: '1' }],
    incremental: [{ totalPoints: '10', usedPoints: '2', expireDate: 'not-a-number' }],
  })
  assert.equal(packs.length, 1)
  assert.equal(packs[0].remain, 8)
  // 无法解析的到期时间留空，而不是变成 NaN
  assert.equal(packs[0].expireAt, undefined)
})

test('同样的到期时间保持稳定（不因排序抖动丢掉包）', () => {
  const packs = packListOf({
    incremental: [
      { totalPoints: '100', usedPoints: '0', expireDate: 1795449600, packageType: 'grant_point', source: 'a', status: 'active' },
      { totalPoints: '200', usedPoints: '0', expireDate: 1795449600, packageType: 'grant_point', source: 'b', status: 'active' },
    ],
  })
  assert.equal(packs.length, 2)
  assert.equal(packs.reduce((sum, p) => sum + p.total, 0), 300)
})
