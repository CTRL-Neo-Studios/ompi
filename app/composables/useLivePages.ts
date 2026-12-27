// omp's pages, live in ompi's window (plans/W34-browser-pip.md). A session's omp opens its pages
// through ompi's host (`src-tauri/src/tern`), which makes each a native web view over this page.
// An element shows a page by claiming it (`useLivePlace`): the web view is kept over that
// element's box, or out of sight while no element holds it. One holder at a time, the latest.
// A native view draws above this page, so while a menu, a dialog or a toast reaches over the box
// the box shows the page's last picture instead (W34.D5).
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { reactive, ref, watch } from 'vue'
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

/** What reaches over a live page: menus, listboxes, tooltips, toasts, and modal dialogs anywhere.
 *  What is inert is out of sight, unless it is still sliding there: an answered request's card
 *  stays in the page, and behind a page at full width the whole conversation does. */
const OVER = '[role=menu],[role=listbox],[role=dialog],[role=alertdialog],[role=tooltip],[data-state=delayed-open],[data-state=instant-open],ol[data-slot=viewport] li,.focus-mode > .side:first-child,.side.right.closing:not(.strip-over) > .ctx,.strip-over .strip'
function covered(box: DOMRect): boolean {
  for (const el of document.querySelectorAll(OVER)) {
    if (el.closest('[inert]') && !el.getAnimations().length) continue
    if (el.getAttribute('aria-modal') === 'true') return true
    const r = el.getBoundingClientRect()
    if (r.width && r.height && r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top) return true
  }
  return false
}

interface Placement {
  x: number
  y: number
  w: number
  h: number
  radius: number
  clip?: [left: number, top: number, right: number, bottom: number]
}

// Native placements are async. Finish the one in flight, then send only the latest box or hide.
const placing = new Map<number, Placement | null>()
async function place(block: number, rect: Placement | null) {
  const busy = placing.has(block)
  placing.set(block, rect)
  if (busy) return
  for (;;) {
    await invoke('tern_place', { block, place: rect }).catch(() => undefined)
    const next = placing.get(block) ?? null
    if (next === rect) break
    rect = next
  }
  placing.delete(block)
}

/** Show `block()` over `el` while `on()`: the page follows the box as it moves and resizes. The
 *  picture stands in while the sidebar opens or a menu covers the page. */
export function useLivePlace(block: () => number | undefined, el: Ref<HTMLElement | undefined>, on: () => boolean, by: Holder) {
  const picture = ref<string>()
  watch([block, on, el], ([b, shown, node], _, cleanup) => {
    if (b === undefined || !shown || !node) return
    if (by === 'pip' && held.get(b)?.by === 'side') return

    const key = Symbol(by)
    held.set(b, { by, key })
    const owns = () => held.get(b)?.key === key
    const sidebar = by === 'side' ? node.closest('.side.right') : null
    const scroll = sidebar && node.closest('.body')
    const style = sidebar && getComputedStyle(node)
    const border = style ? parseFloat(style.borderLeftWidth) : 0
    const radius = style ? Math.max(0, parseFloat(style.borderTopLeftRadius) - border) : 0
    let frame = 0
    let last: Placement | null | undefined
    let capture: Promise<string> | undefined
    let opening = false

    const hide = () => {
      if (last !== null) void place(b, null)
      last = null
    }

    cleanup(() => {
      cancelAnimationFrame(frame)
      picture.value = undefined
      if (!owns()) return
      held.delete(b)
      hide()
    })

    // Follow movement during drags and layout transitions, only while this box owns the page.
    const follow = () => {
      if (!owns()) return
      frame = requestAnimationFrame(follow)
      const box = node.getBoundingClientRect()
      const x = box.left + border
      const y = box.top + border
      const w = box.width - 2 * border
      const h = box.height - 2 * border
      const body = scroll?.getBoundingClientRect()
      const left = Math.max(x, body?.left ?? x)
      const top = Math.max(y, body?.top ?? y)
      const right = Math.min(x + w, body?.right ?? x + w)
      const bottom = Math.min(y + h, body?.bottom ?? y + h)
      if (right <= left || bottom <= top || node.closest('[inert]')) {
        capture = undefined
        picture.value = undefined
        hide()
        return
      }
      // AppKit can present a frame before the grid does. Let CSS reveal one still with the
      // panel, then give the first fully open frame a chance to paint before going live.
      const clipped = !!sidebar && (sidebar.classList.contains('floating')
        ? !!node.closest('.ctx')?.getAnimations().length
        : sidebar.getBoundingClientRect().left > x)
      const revealing = clipped || opening
      opening = clipped
      if (revealing) hide()
      if (revealing || covered(box)) {
        if (capture) return
        // A menu can close or the page can change hands while WebKit takes its picture.
        const request = invoke<string>('tern_picture', { block: b })
        capture = request
        void request.catch(() => undefined).then((image) => {
          if (!owns() || capture !== request) return
          picture.value = image
          hide()
        })
        return
      }
      if (!capture && last && last.x === x && last.y === y && last.w === w && last.h === h
        && (!last.clip || (last.clip[0] === left && last.clip[1] === top && last.clip[2] === right && last.clip[3] === bottom))) return
      capture = undefined
      picture.value = undefined
      last = { x, y, w, h, radius, clip: sidebar ? [left, top, right, bottom] : undefined }
      void place(b, last)
    }
    follow()
  }, { immediate: true, flush: 'post' })
  return { picture }
}
