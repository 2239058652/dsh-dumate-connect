#!/usr/bin/env node
/**
 * 写入百度搭子登录态。
 *
 * Cookie 来源（三选一）：
 *   --har <path>     从浏览器导出的 HAR 里自动挑最完整的一条 Cookie 请求头（推荐）
 *   --file <path>    一个只放了 Cookie 字符串的文件
 *   --stdin          从标准输入读（管道，不会进 shell 历史）
 *
 * 其他：
 *   --out <path>     写到别处（默认 ~/.dsh/.dumate-auth.json，测试时用）
 *   --no-verify      不校验，直接写
 *
 * 校验与写入都复用 lib/auth.mjs —— 卡片里的「更换 Cookie」走的是同一份实现，
 * 避免两处逻辑各改各的。
 *
 * 关键 Cookie（BDUSS / STOKEN / bce-sessionid）是 httpOnly，`document.cookie` 拿不到，
 * 必须取自 console.bce.baidu.com 的请求头。
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { authFilePath, verifyCookie, writeStoredAuth } from '../lib/auth.mjs'

function fail(message) {
  console.error(`\n[错误] ${message}\n`)
  process.exit(1)
}

function parseArgs(argv) {
  const out = { har: null, file: null, stdin: false, out: null, verify: true }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--har') out.har = argv[++i]
    else if (a === '--file') out.file = argv[++i]
    else if (a === '--stdin') out.stdin = true
    else if (a === '--out') out.out = argv[++i]
    else if (a === '--no-verify') out.verify = false
    else if (a === '-h' || a === '--help') {
      console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0])
      process.exit(0)
    } else fail(`未知参数 ${a}`)
  }
  return out
}

/** 从 HAR 里挑最完整的一条 Cookie：优先含 bce-sessionid、优先 console.bce.baidu.com。 */
function cookieFromHar(path) {
  let har
  try {
    har = JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    fail(`读不了 HAR：${path}（${error.message}）`)
  }
  const entries = har?.log?.entries
  if (!Array.isArray(entries)) fail(`HAR 格式不对（没有 log.entries）：${path}`)
  let best = null
  for (const entry of entries) {
    let host = ''
    try {
      host = new URL(entry.request.url).host
    } catch {
      continue
    }
    if (!host.endsWith('baidu.com')) continue
    const hit = entry.request.headers.find((h) => h.name.toLowerCase() === 'cookie')
    if (!hit?.value?.includes('bce-sessionid')) continue
    const score = (host === 'console.bce.baidu.com' ? 500 : 0) + hit.value.length
    if (!best || score > best.score) best = { score, cookie: hit.value, host }
  }
  if (!best) {
    fail(
      `HAR 里没有带 Cookie 的 console.bce.baidu.com 请求：${path}\n` +
        `导出时勾 Preserve log；Chrome 130+ 还要在 DevTools → Settings → Preferences → Network 允许导出敏感数据。`,
    )
  }
  return best
}

async function main() {
  const args = parseArgs(process.argv.slice(2))

  let cookie = ''
  let origin = ''
  if (args.har) {
    const best = cookieFromHar(args.har)
    cookie = best.cookie
    origin = `HAR ${best.host}`
  } else if (args.file) {
    cookie = readFileSync(args.file, 'utf8').trim()
    origin = '文件'
  } else if (args.stdin) {
    cookie = readFileSync(0, 'utf8').trim()
    origin = '标准输入'
  } else if (process.env.DUMATE_COOKIE) {
    cookie = process.env.DUMATE_COOKIE.trim()
    origin = '环境变量 DUMATE_COOKIE'
  } else {
    fail(
      '没有 Cookie 来源。用法：\n' +
        '  node scripts/login.mjs --har "C:\\path\\console.bce.baidu.com.har"\n' +
        '  Get-Clipboard | node scripts/login.mjs --stdin\n' +
        '  node scripts/login.mjs --file C:\\path\\cookie.txt',
    )
  }

  if (!cookie.includes('bce-sessionid')) {
    fail('Cookie 里没有 bce-sessionid —— 多半是从 document.cookie 或别的域复制的。请用 console.bce.baidu.com 的请求头整行。')
  }

  console.log('\n=== 百度搭子登录 ===')
  console.log(`Cookie 来源：${origin}`)

  let account = { name: '', id: '' }
  if (args.verify) {
    try {
      account = await verifyCookie(cookie)
    } catch (error) {
      fail(`登录态校验失败：${error.message}\n请确认浏览器里能打开 console.bce.baidu.com，并重新导出 Cookie。`)
    }
    console.log(`账号：${account.name || '(未命名)'}  id=${String(account.id).replace(/(.{4}).*(.{4})/, '$1****$2')}`)
    if (account.total !== undefined) {
      console.log(`积分：剩余 ${Number(account.balance ?? 0).toFixed(0)} / 总 ${Number(account.total).toFixed(0)}`)
    }
    console.log('gateway token：可获取')
  }

  const target = writeStoredAuth({ cookie, account, path: args.out ?? authFilePath() })
  console.log(`\n已写入：${target}`)
  console.log('插件每次调用模型前都会重读这个文件并换取 token，不需要重启 DSH。')
}

main().catch((error) => fail(error?.stack ?? String(error)))
