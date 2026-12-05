// Scrollbars are hidden at rest (main.css). While a container scrolls, and for a moment after,
// it carries `data-scrolling` so its thumb shows even when the pointer is elsewhere (keyboard
// scrolling, auto-scroll while a reply streams).
const LINGER_MS = 800

export default defineNuxtPlugin(() => {
  const timers = new WeakMap<Element, ReturnType<typeof setTimeout>>()
  document.addEventListener('scroll', (e) => {
    const el = e.target
    if (!(el instanceof HTMLElement)) return
    const pending = timers.get(el)
    if (pending) clearTimeout(pending)
    else el.dataset.scrolling = ''
    timers.set(el, setTimeout(() => {
      timers.delete(el)
      delete el.dataset.scrolling
    }, LINGER_MS))
  }, { capture: true, passive: true })
})
