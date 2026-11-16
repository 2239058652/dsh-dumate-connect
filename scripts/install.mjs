#!/usr/bin/env node
/**
 * 把本插件登记进 DSH profile。
 *
 * 只改 profile 的 `package.json` 两处：dependencies 里加一条 link:，bundles 里加一项。
 * 真正的安装（生成 node_modules）仍要 pnpm 做，脚本最后会打印那条命令——它必须在
 * 你自己的终端跑：沙箱里跑 pnpm install 会给文件打 Low 完整性标签。
 *
 * 用法：node scripts/install.mjs [profileDir]
 *   默认 profileDir = ~/.dsh/profiles/web
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'

const SOURCE_DIR = dirname(dirname(fileURLToPath(import.meta.url)))
const PACKAGE_NAME = 'dsh-dumate-connect'

function fail(message) {
  console.error(`\n[错误] ${message}\n`)
  process.exit(1)
}

const profileDir = resolve(process.argv[2] ?? join(process.env.USERPROFILE ?? homedir(), '.dsh', 'profiles', 'web'))
const pkgPath = join(profileDir, 'package.json')
if (!existsSync(pkgPath)) fail(`找不到 profile 的 package.json：${pkgPath}\n可用参数指定 profile 目录，例如 node scripts/install.mjs ~/.dsh/profiles/desktop`)

let manifest
try {
  manifest = JSON.parse(readFileSync(pkgPath, 'utf8'))
} catch (error) {
  fail(`profile package.json 解析失败（可能是 BOM 或语法问题）：${error.message}`)
}

const linkSpec = `link:${SOURCE_DIR.replace(/\\/g, '/')}`
let changed = false

manifest.dependencies ??= {}
if (manifest.dependencies[PACKAGE_NAME] !== linkSpec) {
  manifest.dependencies[PACKAGE_NAME] = linkSpec
  changed = true
}

manifest.dsh ??= {}
manifest.dsh.profile ??= {}
manifest.dsh.profile.bundles ??= []
if (!manifest.dsh.profile.bundles.includes(PACKAGE_NAME)) {
  manifest.dsh.profile.bundles.push(PACKAGE_NAME)
  changed = true
}

if (!changed) {
  console.log(`已登记，无需修改：${pkgPath}`)
} else {
  writeFileSync(pkgPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
  console.log(`已更新：${pkgPath}`)
  console.log(`  dependencies.${PACKAGE_NAME} = ${linkSpec}`)
  console.log(`  dsh.profile.bundles += ${PACKAGE_NAME}`)
}

console.log('\n下一步（在你自己的终端里跑，不要在 DSH 沙箱里）：')
console.log(`  cd "${profileDir}"`)
console.log('  pnpm install')
console.log('\n然后重启 DSH（重开 `pnpm dlx @deepseek-ai/dsh web`）。')
console.log(`首次登录：cd "${SOURCE_DIR}"  &&  node scripts/login.mjs --har <console.bce.baidu.com.har>`)
