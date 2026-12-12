// omp's pages, live in ompi's window (plans/W34-browser-pip.md). A session's omp opens its pages
// through ompi's host (`src-tauri/src/tern`), which makes each a native web view over this page.
// An element shows a page by claiming it (`useLivePlace`): the web view is kept over that
// element's box, or out of sight while no element holds it. One holder at a time, the latest.
// A native view draws above this page, so while a menu, a dialog or a toast reaches over the box
// the box shows the page's last picture instead (W34.D5).
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { onScopeDispose, reactive, ref, watch } from 'vue'
import type { Ref } from 'vue'

export interface LivePage {
  block: number
  /** The session whose omp opened it. */
  handle: number | null
  url: string
  title: string
  /** When omp last opened, moved or acted in it (ms). */
  acted: number
  /** When the user last clicked or typed in it (ms), not omp. */
  used: number
}

/** Where a page shows: the picture-in-picture over the conversation, or its sidebar tab. */
export type Holder = 'pip' | 'side'

const pages = reactive(new Map<number, LivePage>())
const held = reactive(new Map<number, { by: Holder, key: symbol }>())
let started = false

function start(): void {
  if (started) return
  started = true
  const touch = (block: number, patch: Partial<LivePage>) => {
    const p = pages.get(block)
    if (p) Object.assign(p, patch)
  }
  void listen<{ block: number, handle: number | null, open: boolean, url: string, title: string }>('tern:block', ({ payload: b }) => {
    if (!b.open) {
      pages.delete(b.block)
      held.delete(b.block)
      return
    }
    pages.set(b.block, { block: b.block, handle: b.handle, url: b.url, title: b.title, acted: Date.now(), used: 0 })
  })
  void listen<{ block: number, url: string, title: string }>('tern:page', ({ payload: p }) => touch(p.block, { url: p.url, title: p.title }))
  void listen<{ block: number }>('tern:acting', ({ payload: p }) => touch(p.block, { acted: Date.now() }))
  void listen<{ block: number }>('tern:user', ({ payload: p }) => touch(p.block, { used: Date.now() }))
  // Pages opened before this page loaded (a reload).
  invoke<{ block: number, handle: number | null }[]>('tern_blocks')
    .then((list) => {
      for (const b of list) if (!pages.has(b.block)) pages.set(b.block, { block: b.block, handle: b.handle, url: '', title: '', acted: 0, used: 0 })
    })
    .catch(() => undefined)
}

export function useLivePages() {
  start()
  return {
    pages,
    /** Who shows `block` now, if anyone. */
    heldBy: (block: number): Holder | undefined => held.get(block)?.by,
    /** The pages of session `handle`, newest acted first. */
    of: (handle: number | undefined): LivePage[] => [...pages.values()].filter(p => p.handle === handle).sort((a, b) => b.acted - a.acted),
  }
}

/** What reaches over a live page: menus, listboxes, tooltips, toasts, and modal dialogs anywhere. */
const OVER = '[role=menu],[role=listbox],[role=dialog],[role=alertdialog],[role=tooltip],[data-state=delayed-open],[data-state=instant-open],li[role=status]'
function covered(box: DOMRect): boolean {
  for (const el of document.querySelectorAll(OVER)) {
    if (el.getAttribute('aria-modal') === 'true') return true
    const r = el.getBoundingClientRect()
    if (r.width && r.height && r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top) return true
  }
  return false
}

const place = (block: number, rect: DOMRect | null) =>
  invoke('tern_place', { block, place: rect && { x: rect.left, y: rect.top, w: rect.width, h: rect.height } }).catch(() => undefined)

/** Show `block()` over `el` while `on()`: the page follows the box as it moves and resizes. The
 *  picture is what the box shows while something covers it. */
export function useLivePlace(block: () => number | undefined, el: Ref<HTMLElement | undefined>, on: () => boolean, by: Holder) {
  const picture = ref<string>()
  const key = Symbol(by)
  let frame = 0
  let last = ''
  let hid = false

  function release(b: number): void {
    cancelAnimationFrame(frame)
    if (held.get(b)?.key !== key) return
    held.delete(b)
    void place(b, null)
  }

  // shortcut: a frame-by-frame read of the box while shown; it moves with drags, scrolls and
  // panel resizes alike. An observer per cause would read less, if this ever shows in a profile.
  function follow(b: number): void {
    if (held.get(b)?.key !== key) return
    frame = requestAnimationFrame(() => follow(b))
    const box = el.value?.getBoundingClientRect()
    if (!box) return
    const out = !box.width || !box.height
    const over = !out && covered(box)
    if (over && !hid) {
      hid = true
      // The picture first, then the page out of sight, so the box is never empty.
      void invoke<string>('tern_picture', { block: b }).then(p => (picture.value = p), () => undefined).then(() => hid && place(b, null))
      return
    }
    if (over) return
    const now = out ? 'out' : `${box.left},${box.top},${box.width},${box.height}`
    if (now === last && !hid) return
    hid = false
    last = now
    void place(b, out ? null : box)
  }

  watch([block, on, el], ([b, shown, node], [was]) => {
    if (was !== undefined && was !== b) release(was)
    if (b === undefined || !shown || !node) {
      if (b !== undefined) release(b)
      return
    }
    cancelAnimationFrame(frame)
    held.set(b, { by, key })
    last = ''
    hid = false
    follow(b)
  }, { immediate: true, flush: 'post' })
  onScopeDispose(() => {
    const b = block()
    if (b !== undefined) release(b)
  })
  return { picture }
}
