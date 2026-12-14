// What the composer in front tells the field (plans/W59-living-composer.md §3.4): whether the
// caret is in it, where the caret and the selection are along it, when keys are typed, and how
// the session's last run ended. Measured only when the caret or the selection moves, never on a
// timer. `useField` reads it each frame it draws, and is woken when it changes.
import { onScopeDispose, ref, watch } from 'vue'
import type { Ref } from 'vue'
import type { Session } from '~/composables/useSession'
import { ENDING_MS, selectionPoints, typed } from '~/utils/composer-life'
import type { Ending, LifeInput } from '~/utils/composer-life'

/** Only the editor in front supplies a caret, not its toolbar or menus. */
export const lifeState: LifeInput = { focused: false, typedAt: 0, typing: 0, sentAt: 0 }

const wakes = new Set<() => void>()
/** Called each time the composer in front tells something new (the field's wake, the lights');
 *  returns the way to stop. */
export function onLifeChange(wake: () => void): () => void {
  wakes.add(wake)
  return () => wakes.delete(wake)
}
const poke = () => wakes.forEach(w => w())

/** How the session's last run ended (§3.2), and when; read from its last reply as it settles. */
export function useEnding(session: Session): Ref<{ kind: Ending, at: number } | undefined> {
  const ending = ref<{ kind: Ending, at: number }>()
  watch(() => session.streaming.value, (on, was) => {
    if (!was || on) return
    const last = session.items.value.findLast(i => i.kind === 'assistant')
    const kind: Ending = last?.kind === 'assistant' && last.error ? 'failed' : last?.kind === 'assistant' && last.aborted ? 'stopped' : 'finished'
    ending.value = { kind, at: performance.now() }
  })
  return ending
}

export function stopTyping(): void {
  if (!lifeState.typedAt) return
  lifeState.typedAt = lifeState.typing = 0
  poke()
}

/**
 * Follow the composer `root` (its `.composer` box) while `active` (its session is in front): the
 * caret's place in the plain text box (`textarea`) or the Markdown editor, the selection, keys,
 * and the `session`'s sends and endings.
 */
export function trackComposer(root: Ref<HTMLElement | null | undefined>, textarea: () => HTMLTextAreaElement | undefined, active: () => boolean, session: Session): void {
  const ending = useEnding(session)
  // A send starts the session's run: the ripple goes from the send button (plans/W62 §3.2).
  watch(() => session.streaming.value, (on, was) => {
    if (!on || was || !active()) return
    lifeState.sentAt = performance.now()
    poke()
  })
  let raf = 0
  /** A copy of the text box's text, laid out as it is, to find where a character sits. */
  let mirror: HTMLDivElement | undefined

  function editing(): boolean {
    const el = document.activeElement
    return !!root.value?.contains(el) && (el === textarea() || (el instanceof HTMLElement && el.isContentEditable))
  }

  function measure(): void {
    raf = 0
    const box = root.value
    if (!box || !active() || !editing()) return
    const r = box.getBoundingClientRect()
    if (!r.width || !r.height) return
    const ta = textarea()
    const editor = document.activeElement!
    const viewport = (ta ?? editor.closest('.composer-editor') ?? editor).getBoundingClientRect()
    let dx = 0
    let dy = 0
    let range: Range
    if (ta) {
      // Lay out the text once, including the part after the caret so soft wrapping matches.
      const m = mirror ??= document.createElement('div')
      const s = getComputedStyle(ta)
      m.style.cssText = `position:absolute;visibility:hidden;top:0;left:-9999px;white-space:pre-wrap;overflow-wrap:break-word;box-sizing:${s.boxSizing};width:${s.width};padding:${s.padding};border:${s.border};font:${s.font};letter-spacing:${s.letterSpacing};line-height:${s.lineHeight};tab-size:${s.tabSize}`
      const text = ta.value + '\u200B'
      if (m.textContent !== text) m.textContent = text
      if (!m.isConnected) document.body.append(m)
      const origin = m.getBoundingClientRect()
      dx = viewport.left - origin.left - ta.scrollLeft
      dy = viewport.top - origin.top - ta.scrollTop
      range = document.createRange()
      range.setStart(m.firstChild!, ta.selectionStart)
      range.setEnd(m.firstChild!, ta.selectionEnd)
    }
    else {
      const sel = getSelection()
      if (!sel?.rangeCount || !box.contains(sel.getRangeAt(0).commonAncestorContainer)) return
      range = sel.getRangeAt(0)
    }
    const rects = range.getClientRects()
    const edge = rects[rects.length - 1] ?? range.getBoundingClientRect()
    lifeState.focused = true
    lifeState.caret = Math.min(1, Math.max(0, ((edge.height ? edge.right + dx : viewport.left) - r.left) / r.width))
    lifeState.caretY = Math.min(1, Math.max(0, ((edge.height ? edge.top + dy + edge.height / 2 : viewport.top + 16) - r.top) / r.height))
    lifeState.selection = range.collapsed ? undefined : selectionPoints(rects, r, viewport, dx, dy)
    poke()
  }

  // After the frame the key changed is painted (a timeout set in a frame runs after it), so the
  // mirror's layout never delays what was typed: the typing run was 2 ms slower at p95 before.
  const later = () => {
    if (!raf) raf = requestAnimationFrame(() => setTimeout(measure))
  }
  const focusIn = () => {
    if (!active() || !editing()) return
    lifeState.focused = true
    later()
  }
  // Read once focus has settled: typing can blur the text box for a moment (its menus re-render).
  const focusOut = () => setTimeout(() => {
    if (!active() || editing()) return
    lifeState.focused = false
    lifeState.caret = lifeState.caretY = undefined
    lifeState.selection = undefined
    lifeState.typedAt = lifeState.typing = 0
    poke()
  })
  // A real edit in either editor, including IME composition. Navigation, send and paste aren't typing.
  const input = (e: InputEvent) => {
    if (!active() || !(e.target instanceof HTMLElement) || (e.target !== textarea() && !e.target.isContentEditable)) return
    later()
    if (!/^(insert(Text|CompositionText|LineBreak|Paragraph)|delete(Content|Word|SoftLine|HardLine)(Backward|Forward))$/.test(e.inputType)) return
    const now = performance.now()
    lifeState.typing = typed(lifeState.typing, lifeState.typedAt, now)
    lifeState.typedAt = now
    poke()
  }
  const selection = () => active() && editing() && later()
  const resize = new ResizeObserver(selection)

  watch(root, (el, old) => {
    // `selectionchange` and `select` on the text box itself: WebKit tells a text box's caret moves there.
    for (const [type, fn] of [['focusin', focusIn], ['focusout', focusOut], ['keyup', later], ['mouseup', later], ['input', input], ['selectionchange', later], ['select', later]] as const) {
      old?.removeEventListener(type, fn as EventListener)
      el?.addEventListener(type, fn as EventListener)
    }
    old?.removeEventListener('scroll', selection, true)
    el?.addEventListener('scroll', selection, true)
    resize.disconnect()
    if (el) resize.observe(el)
    if (el && active()) {
      lifeState.focused = editing()
      lifeState.selection = lifeState.caret = lifeState.caretY = undefined
      if (lifeState.focused) later()
    }
  }, { immediate: true })
  document.addEventListener('selectionchange', selection)
  // An ending told to the field: the session in front's, with a wake when its gesture ends.
  watch(ending, (e) => {
    if (!e || !active()) return
    lifeState.ending = e
    poke()
    setTimeout(poke, ENDING_MS[e.kind] + 50)
  })
  // Brought to the front: its state is the field's now.
  watch(active, (on) => {
    if (!on) return
    lifeState.focused = editing()
    lifeState.selection = lifeState.caret = lifeState.caretY = undefined
    lifeState.ending = undefined
    lifeState.typedAt = lifeState.typing = 0
    if (lifeState.focused) later()
    else poke()
  })
  onScopeDispose(() => {
    cancelAnimationFrame(raf)
    resize.disconnect()
    document.removeEventListener('selectionchange', selection)
    mirror?.remove()
  })
}
