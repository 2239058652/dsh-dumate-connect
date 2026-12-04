import { defineConfig, type UserConfig } from 'tsdown'

const PLUGIN_ID = 'dsh-dumate-connect'

/**
 * 只构建浏览器半身；宿主半身是手写的 ESM（index.mjs / lib/*.mjs），不经打包。
 *
 * DSH 的模块加载器把 bundle 放进 `window.__ModuleLoader__.load({ id, factory })` 里执行，
 * 并交给它一个 `require` shim —— 所以输出是 CJS + 自注册外壳，`id` 必须逐字等于包名。
 * React 由宿主提供，绝不能打进 bundle（否则会拿到第二份 React 上下文）。
 */
const client: UserConfig = {
  entry: { client: 'src/client/index.tsx' },
  outDir: 'lib/client',
  format: ['cjs'],
  platform: 'browser',
  dts: false,
  clean: true,
  deps: {
    // 积分明细弹窗要 `createPortal` 到 document.body：设置卡片在可滚动面板里，
    // 面板祖先带 transform 时 `position: fixed` 会被当成相对祖先定位。
    neverBundle: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime'],
  },
  outputOptions: {
    entryFileNames: 'index.js',
    banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(PLUGIN_ID)}, factory: (require) => {`,
    footer: 'return module.exports; } });',
    intro: 'var module = { exports: {} }; var exports = module.exports;',
  },
}

export default defineConfig([client])
