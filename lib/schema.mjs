/**
 * 工具 schema 的本地 `$ref` 内联。
 *
 * 2026-12-07 实测：`dm-auto-model/text.L1` / `text.L2` 的上游（千帆 v2 / compatible-mode）
 * **不接受 JSON Schema 里的 `$ref`** —— 带 `$ref` 的 tools 直接 400 `malformed_json`，
 * 而 `$schema` / `default` / `pattern` / `anyOf` / `oneOf` / `additionalProperties` 都能过。
 *
 * DSH 的工具定义大量使用 `#/$defs/...` 形式（347 个工具里 11 种），所以发给这两档之前
 * 必须先把本地引用展开成内联 schema。展开是语义等价的；遇到递归引用时退化成
 * `{type:'object'}`（宁可模型看到宽泛的 object，也不要整条请求 400）。
 *
 * @module dsh-dumate-connect/schema
 */

const MAX_DEPTH = 32

/** 把 `#/a/b` 这样的 JSON Pointer 解析到 root 上的节点。 */
function resolvePointer(root, ref) {
  if (typeof ref !== 'string' || !ref.startsWith('#/')) return undefined
  const parts = ref.slice(2).split('/').map((part) => part.replace(/~1/g, '/').replace(/~0/g, '~'))
  let node = root
  for (const part of parts) {
    if (node === null || typeof node !== 'object') return undefined
    node = node[part]
  }
  return node
}

/**
 * 展开一个 schema 里的本地 `$ref`。
 *
 * @param {unknown} root 顶层 schema（`$ref` 相对它解析）
 * @returns {unknown} 新对象；入参不会被修改
 */
export function inlineLocalRefs(root) {
  if (root === null || typeof root !== 'object') return root

  /** 正在展开的节点，用来打断递归引用。 */
  const expanding = new WeakSet()

  const walk = (node, depth) => {
    if (node === null || typeof node !== 'object' || depth > MAX_DEPTH) return node
    if (Array.isArray(node)) return node.map((item) => walk(item, depth + 1))

    if (typeof node.$ref === 'string') {
      const target = resolvePointer(root, node.$ref)
      if (target === undefined) return { ...node }
      if (expanding.has(target)) return { type: 'object' }
      expanding.add(target)
      const inlined = walk(target, depth + 1)
      expanding.delete(target)
      const siblings = {}
      for (const [key, value] of Object.entries(node)) {
        if (key !== '$ref') siblings[key] = walk(value, depth + 1)
      }
      if (Object.keys(siblings).length === 0) return inlined
      return { ...(inlined !== null && typeof inlined === 'object' ? inlined : {}), ...siblings }
    }

    const out = {}
    for (const [key, value] of Object.entries(node)) {
      // $defs / definitions 本身在展开后已无用，但先保留内容供兄弟节点解析；
      // 顶层最后会删掉。
      out[key] = walk(value, depth + 1)
    }
    return out
  }

  const walked = walk(root, 0)
  if (walked !== null && typeof walked === 'object' && !Array.isArray(walked)) {
    delete walked.$defs
    delete walked.definitions
  }
  return walked
}

/**
 * 如果 options 里带 tools，就把每个工具的 `parameters` 做本地引用展开。
 *
 * 没有任何工具时原样返回同一个对象（PiAiAdapter 会拿 options 的身份做缓存判断）。
 *
 * @template T
 * @param {T} options
 * @returns {T}
 */
export function withInlinedToolSchemas(options) {
  const tools = options?.tools
  if (!Array.isArray(tools) || tools.length === 0) return options
  const next = tools.map((tool) => {
    if (tool === null || typeof tool !== 'object' || tool.parameters === undefined) return tool
    return { ...tool, parameters: inlineLocalRefs(tool.parameters) }
  })
  return { ...options, tools: next }
}
