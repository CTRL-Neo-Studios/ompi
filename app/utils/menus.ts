// Right-click menus (QoL1 P6). An element gets one with `v-menu="() => items"` (import `vMenu`),
// or `v-menu="el => items"` to read what it holds;
// the items are built only when it's right-clicked. One `UContextMenu` around the whole app shows
// them (app.vue, `menuAt`), so a long transcript doesn't mount a menu per row. Where nothing under
// the pointer has one, WebKit's own menu shows (inputs: cut, copy, paste, spelling).
import type { ContextMenuItem } from '@nuxt/ui'
import type { Directive } from 'vue'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import { fileManager } from '~/utils/platform'

export type MenuItems = ContextMenuItem[] | ContextMenuItem[][]
type MenuOf = (el: Element) => MenuItems

const menus = new WeakMap<Element, MenuOf>()

export const vMenu: Directive<Element, MenuOf> = {
  mounted: (el, { value }) => void menus.set(el, value),
  updated: (el, { value }) => void menus.set(el, value),
}

/** The menu of the nearest element under `target` that has one. One with no items (a tool row
 *  with nothing to copy) gives way to the element around it. */
export function menuAt(target: EventTarget | null): MenuItems | undefined {
  for (let el = target instanceof Element ? target : null; el; el = el.parentElement) {
    const items = menus.get(el)?.(el)
    if (items?.length) return items
  }
  return undefined
}

// Items most menus share. A failure is reported by the menu host, which wraps every `onSelect`.
export const copyItem = (label: string, text: string): ContextMenuItem => ({ label, icon: 'i-lucide-copy', onSelect: () => writeText(text) })
export const revealItem = (path: string): ContextMenuItem => ({ label: `Show in ${fileManager}`, icon: 'i-lucide-folder-search', onSelect: () => revealItemInDir(path) })
