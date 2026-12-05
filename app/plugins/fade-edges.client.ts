// `v-fade-edges` on a scroll container (UI-POLISH B1): its content fades out at the top or bottom
// edge while there is more to scroll that way, instead of being cut by a hard line. The mask is in
// main.css (`[data-fade-edges]`); this keeps `data-fade` up to date: `top`, `bottom`, both or none.
import type { Directive } from 'vue'

interface Watched { update: () => void, resize: ResizeObserver, mutate: MutationObserver }
const watched = new WeakMap<HTMLElement, Watched>()

function edges(el: HTMLElement): string {
  const top = el.scrollTop > 1
  const bottom = el.scrollTop + el.clientHeight < el.scrollHeight - 1
  return [top && 'top', bottom && 'bottom'].filter(Boolean).join(' ')
}

const fadeEdges: Directive<HTMLElement> = {
  mounted(el) {
    el.dataset.fadeEdges = ''
    let frame = 0
    const update = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        const next = edges(el)
        if (el.dataset.fade !== next) el.dataset.fade = next
      })
    }
    // Size changes of the box or its content, and rows added or removed, change what can scroll.
    const resize = new ResizeObserver(update)
    resize.observe(el)
    if (el.firstElementChild) resize.observe(el.firstElementChild)
    const mutate = new MutationObserver(update)
    mutate.observe(el, { childList: true, subtree: true })
    el.addEventListener('scroll', update, { passive: true })
    watched.set(el, { update, resize, mutate })
    update()
  },
  updated(el) {
    watched.get(el)?.update()
  },
  unmounted(el) {
    const w = watched.get(el)
    if (!w) return
    el.removeEventListener('scroll', w.update)
    w.resize.disconnect()
    w.mutate.disconnect()
    watched.delete(el)
  },
}

export default defineNuxtPlugin((nuxtApp) => {
  nuxtApp.vueApp.directive('fade-edges', fadeEdges)
})
