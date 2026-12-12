export const SIDEBAR_BOTTOM = 'sidebar-bottom' as const
export { createLeafCore, loadPlugin } from './core.js'
export type {
  LeafContext, LeafCore, SlotEntry, UIMount, UIMountEntry, UIMountOptions, UIPlacement, UIService,
} from './core.js'
export { BaseUI, CordisProvider, DomSlot, Slot, mountLeaf, useCordis } from './react.js'
