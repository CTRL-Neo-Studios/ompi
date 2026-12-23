// A look at what a link names, on hover or keyboard focus (plans/W79-whats-new-and-quick-looks.md
// §4). An element gets one with `v-look="look"`; one card for the window shows them (`LookCard`),
// as one menu does the right-click menus (`utils/menus.ts`).
import type { Directive } from 'vue'
import type { Session } from '~/composables/useSession'

export type Look = { session: Session, /** More to say about it here. */ note?: string } & ({ kind: 'file', path: string, from?: number, to?: number } | { kind: 'commit', sha: string })

const looks = new WeakMap<Element, Look>()
const put = (el: Element, look: Look | undefined) => void (look ? looks.set(el, look) : looks.delete(el))
export const vLook: Directive<Element, Look | undefined> = {
  mounted: (el, { value }) => put(el, value),
  updated: (el, { value }) => put(el, value),
}

/** The nearest element with a look, and it. */
export function lookAt(target: EventTarget | null): { el: Element, look: Look } | undefined {
  for (let el = target instanceof Element ? target : null; el; el = el.parentElement) {
    const look = looks.get(el)
    if (look) return { el, look }
  }
  return undefined
}
