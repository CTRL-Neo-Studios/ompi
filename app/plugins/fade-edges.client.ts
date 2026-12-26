// `v-fade-edges` on a scroll container (UI-POLISH B1): its content fades out at the top or bottom
// edge while there is more to scroll that way, instead of being cut by a hard line. The mask is in
// main.css (`[data-fade-edges]`); this keeps `data-fade` up to date: `top`, `bottom`, both or none.
import type { Directive, DirectiveBinding } from 'vue'

interface Watched { update: () => void, stop: () => void }
const watched = new WeakMap<HTMLElement, Watched>()

function edges(el: HTMLElement): string {
  const top = el.scrollTop > 1
  const bottom = el.scrollTop + el.clientHeight < el.scrollHeight - 1
  return [top && 'top', bottom && 'bottom'].filter(Boolean).join(' ')
}

// A live thought only becomes a scroll container on completion. Keep the same content mounted.
function sync(el: HTMLElement, { value }: DirectiveBinding) {
  const current = watched.get(el)
  if (value === false) return current?.stop()
  if (current) return current.update()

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
  const stop = () => {
    cancelAnimationFrame(frame)
    el.removeEventListener('scroll', update)
    resize.disconnect()
    mutate.disconnect()
    watched.delete(el)
    delete el.dataset.fadeEdges
    delete el.dataset.fade
  }
  watched.set(el, { update, stop })
  update()
}

const fadeEdges: Directive<HTMLElement> = {
  mounted: sync,
  updated: sync,
  unmounted(el) {
    watched.get(el)?.stop()
  },
}

export default defineNuxtPlugin((nuxtApp) => {
  nuxtApp.vueApp.directive('fade-edges', fadeEdges)
})
