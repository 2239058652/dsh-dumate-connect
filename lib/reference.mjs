/**
 * 参考模型清单。
 *
 * 来源：RanceLee 2026-11-13 分享的桌面版 `opencode.json` 快照
 * （`provider.QianfanPersonalQuota.models`，已剔除内部任务/mock/OCR/embedding/reranker/文生图）。
 * 渠道声明值，不等于账号权限。
 *
 * 两个用途：
 * 1. `lib/models.mjs` 的 15 个条目是其中已验证可用的子集；
 * 2. 探测接口拿这份全量清单去问「这个 id 现在还能不能用」，
 *    用户确认后可以加进 `extraModels` 配置。
 *
 * 刻意不含 `model-text` / `dm-auto-model/*`：那些是路由档位，选中等于回到智能路由。
 *
 * @module dsh-dumate-connect/reference
 */

/** @typedef {{ id: string, name: string, context: number, output: number, vision: boolean, reasoning: boolean }} ReferenceModel */

/** @type {readonly ReferenceModel[]} */
export const REFERENCE_MODELS = [
  { id: 'deepseek-v41-flash', name: 'DeepSeek V4.1 Flash', context: 1_000_000, output: 384_000, vision: true, reasoning: true },
  { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro', context: 1_000_000, output: 384_000, vision: false, reasoning: false },
  { id: 'deepseek-v4-flash-0731', name: 'DeepSeek V4 Flash 0731', context: 200_000, output: 32_000, vision: false, reasoning: false },
  { id: 'glm-53', name: 'GLM-5.3', context: 1_000_000, output: 128_000, vision: false, reasoning: false },
  { id: 'glm-53-flash', name: 'GLM-5.3 Flash', context: 1_000_000, output: 128_000, vision: true, reasoning: false },
  { id: 'kimi-k3', name: 'Kimi K3', context: 1_048_576, output: 1_048_576, vision: true, reasoning: false },
  { id: 'kimi-k31', name: 'Kimi K3.1', context: 1_048_576, output: 1_048_576, vision: true, reasoning: false },
  { id: 'qwen3.8-max', name: 'Qwen3.8 Max', context: 983_000, output: 128_000, vision: true, reasoning: false },
  { id: 'qwen38-flash', name: 'Qwen3.8 Flash', context: 983_000, output: 128_000, vision: true, reasoning: false },
  { id: 'qwen3.5-397b-a17b', name: 'Qwen3.5 397B A17B', context: 200_000, output: 32_000, vision: false, reasoning: false },
  { id: 'qwen3.5-35b-a3b', name: 'Qwen3.5 35B A3B', context: 200_000, output: 32_000, vision: false, reasoning: false },
  { id: 'qwen3.5-27b', name: 'Qwen3.5 27B', context: 200_000, output: 32_000, vision: false, reasoning: false },
  { id: 'qwen2.5-vl-32b-instruct', name: 'Qwen2.5 VL 32B', context: 200_000, output: 32_000, vision: false, reasoning: false },
  { id: 'doubao-seed-2-0-pro', name: 'Doubao Seed 2.0 Pro', context: 200_000, output: 32_000, vision: false, reasoning: false },
  { id: 'ernie-4.5-turbo-vl-32k', name: 'ERNIE 4.5 Turbo VL 32K', context: 200_000, output: 32_000, vision: false, reasoning: false },
  // 以下 7 个是参考清单里有、但本机尚未验证过的 id（留给探测接口确认）
  { id: 'dm-auto-model/mm.L0', name: 'DuMate Auto MM L0', context: 1_000_000, output: 384_000, vision: true, reasoning: false },
  { id: 'dm-auto-model/mm.L1', name: 'DuMate Auto MM L1', context: 1_000_000, output: 384_000, vision: true, reasoning: false },
  { id: 'dm-auto-model/mm.L2', name: 'DuMate Auto MM L2', context: 1_000_000, output: 384_000, vision: true, reasoning: false },
  { id: 'dm-auto-model/text.L0', name: 'DuMate Auto Text L0', context: 1_000_000, output: 384_000, vision: true, reasoning: false },
  { id: 'dm-auto-model/text.L1', name: 'DuMate Auto Text L1', context: 1_048_576, output: 1_048_576, vision: true, reasoning: false },
  { id: 'dm-auto-model/text.L2', name: 'DuMate Auto Text L2', context: 983_000, output: 128_000, vision: true, reasoning: false },
  { id: 'model-text', name: 'DuMate 智能路由', context: 1_000_000, output: 384_000, vision: true, reasoning: false },
]

/** 按 id 查参考元数据。 */
export function referenceModel(id) {
  return REFERENCE_MODELS.find((model) => model.id === id)
}
