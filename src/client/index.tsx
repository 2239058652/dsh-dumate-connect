/**
 * 浏览器半身。
 *
 * 两处挂载：
 * - `plugins.bundle.config`：插件页里的设置卡片（账号 + 模型开关），key 用包名；
 * - `conversation.input.right`：输入框右侧的「搭子」徽标，只在当前模型走 `dumate`
 *   路由时出现，点开显示账号、积分与当前模型。
 *
 * 组件同时对外导出，供 `dsh-connect-hub` 通过 `dsh.client.external` 复用，
 * 这样 hub 的 tab 和本插件自己的卡片是同一个实现。
 *
 * @module dsh-dumate-connect/client
 */

import { DumateCard } from './DumateCard.tsx'
import { DumateComposerBadge } from './DumateComposerBadge.tsx'
import type { ModelSelectionStore } from './DumateComposerBadge.tsx'
import { ensureStyles } from './styles.ts'

/** 包名：设置卡片的 key，也是 hub 复用时认的名字。 */
const PACKAGE = 'dsh-dumate-connect'

/** hub 通过 `<包名>/client` 取用的组件名。 */
export { DumateCard, DumateCard as DumatePluginCard }

/** 面板图标对外导出：dsh-connect-hub 的 tab 栏复用。 */
export { DUMATE_ICON_DATA_URI } from './dumate-icon.ts'

/** 浏览器插件名。 */
export const name = 'dsh-dumate-connect-client'

/** 需要的客户端服务。 */
export const inject = ['slots']

/**
 * 只用到 slots 的两个方法。写成结构化契约，宿主换实现时这里不必跟着改类型。
 */
interface SlotApi {
  inject: (slot: string, callback: () => unknown) => void
  register: (options: Record<string, unknown>, component: unknown) => () => void
}

interface ClientScope {
  slots: SlotApi
  inject: (services: string[], callback: (scope: ClientScope & { modelDirectories?: unknown }) => unknown) => void
}

interface ModelDirectories {
  directoryFor: (sessionId: string) => { store: ModelSelectionStore }
}

export function apply(ctx: unknown): void {
  const scope = ctx as ClientScope
  ensureStyles()

  try {
    scope.slots.inject('plugins.bundle.config', () =>
      scope.slots.register(
        {
          name: 'plugins.bundle.config',
          key: PACKAGE,
        },
        DumateCard,
      ),
    )
  } catch (error: unknown) {
    console.error('[dsh-dumate-connect] 设置卡片加载失败:', error)
  }

  try {
    // 只在选中本插件的模型时才显示：徽标自己读模型选择目录，切走就隐藏。
    scope.inject(['slots', 'modelDirectories'], (inner) => {
      const directories = inner.modelDirectories as ModelDirectories | undefined
      inner.slots.inject('conversation.input.right', () =>
        inner.slots.register(
          {
            name: 'conversation.input.right',
            id: 'dsh-dumate-connect:status',
            order: 110,
            inject: () => ({
              ...(directories === undefined
                ? {}
                : { directoryFor: (sessionId: string) => directories.directoryFor(sessionId).store }),
            }),
          },
          DumateComposerBadge,
        ),
      )
    })
  } catch (error: unknown) {
    console.error('[dsh-dumate-connect] 输入框徽标加载失败:', error)
  }
}
