// What the composer in front tells the field (plans/W59-living-composer.md §3.4): whether the
// caret is in it, where the caret and the selection are along it, when keys are typed, and how
// the session's last run ended. Measured only when the caret or the selection moves, never on a
// timer. `useField` reads it each frame it draws, and is woken when it changes.
import { onScopeDispose, ref, watch } from 'vue'
import type { Ref } from 'vue'
import type { Session } from '~/composables/useSession'
import { ENDING_MS, typed } from '~/utils/composer-life'
import type { Ending, LifeInput } from '~/utils/composer-life'

/** The composer in front, as the rules read it; `now` and `running` are the field's. `sentAt`:
 *  when its last prompt was sent, for the ripple (plans/W62 §3.2). */
export const lifeState: Omit<LifeInput, 'now' | 'running'> & { sentAt: number } = { focused: false, typedAt: 0, typing: 0, sentAt: 0 }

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

  function measure(): void {
    raf = 0
    const box = root.value
    // A session can have more than one composer mounted (an agent's, a side question's): only the
    // one holding the caret speaks.
    if (!box || !active() || !box.contains(document.activeElement)) return
    lifeState.focused = true
    const r = box.getBoundingClientRect()
    if (!r.width) return
    const along = (x: number) => Math.min(1, Math.max(0, (x - r.left) / r.width))
    const ta = textarea()
    let a: { x: number, y: number } | undefined
    let b: { x: number, y: number } | undefined
    if (ta && document.activeElement === ta) {
      ;[a, b] = [ta.selectionStart, ta.selectionEnd].map(pos => at(ta, pos)) as [{ x: number, y: number }, { x: number, y: number }]
    }
    else {
      const sel = getSelection()
      const range = sel?.rangeCount ? sel.getRangeAt(0) : undefined
      if (range && box.contains(range.commonAncestorContainer)) {
        const rects = range.getClientRects()
        const first = rects[0] ?? range.getBoundingClientRect()
        const last = rects[rects.length - 1] ?? first
        a = { x: first.left, y: first.top }
        b = { x: range.collapsed ? first.left : last.right, y: last.top }
      }
    }
    if (!a || !b) return
    lifeState.caret = along(b.x)
    lifeState.selection = a.x === b.x && a.y === b.y ? undefined : { from: Math.min(along(a.x), along(b.x)), to: Math.max(along(a.x), along(b.x)), lines: Math.abs(a.y - b.y) > 2 }
    poke()
  }

  /** Where character `pos` of the text box sits on screen. */
  function at(ta: HTMLTextAreaElement, pos: number): { x: number, y: number } {
    const m = mirror ??= document.createElement('div')
    const s = getComputedStyle(ta)
    m.style.cssText = `position:absolute;visibility:hidden;top:0;left:-9999px;white-space:pre-wrap;overflow-wrap:break-word;box-sizing:${s.boxSizing};width:${s.width};padding:${s.padding};border:${s.border};font:${s.font};letter-spacing:${s.letterSpacing};line-height:${s.lineHeight};tab-size:${s.tabSize}`
    m.textContent = ta.value.slice(0, pos)
    const mark = document.createElement('span')
    mark.textContent = '\u200B'
    m.append(mark)
    if (!m.isConnected) document.body.append(m)
    const t = ta.getBoundingClientRect()
    return { x: t.left + mark.offsetLeft - ta.scrollLeft, y: t.top + mark.offsetTop - ta.scrollTop }
  }

  // After the frame the key changed is painted (a timeout set in a frame runs after it), so the
  // mirror's layout never delays what was typed: the typing run was 2 ms slower at p95 before.
  const later = () => {
    if (!raf) raf = requestAnimationFrame(() => setTimeout(measure))
  }
  const focusIn = () => {
    if (!active()) return
    lifeState.focused = true
    later()
  }
  // Read once focus has settled: typing can blur the text box for a moment (its menus re-render).
  const focusOut = () => setTimeout(() => {
    if (!active() || root.value?.contains(document.activeElement)) return
    lifeState.focused = false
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
  const selection = () => root.value?.contains(document.activeElement) && later()

  watch(root, (el, old) => {
    // `selectionchange` and `select` on the text box itself: WebKit tells a text box's caret moves there.
    for (const [type, fn] of [['focusin', focusIn], ['focusout', focusOut], ['keyup', later], ['mouseup', later], ['input', input], ['selectionchange', later], ['select', later]] as const) {
      old?.removeEventListener(type, fn as EventListener)
      el?.addEventListener(type, fn as EventListener)
    }
    // Focused on mount, before it was followed (the composer takes the caret as it opens).
    if (el?.contains(document.activeElement)) focusIn()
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
    lifeState.focused = !!root.value?.contains(document.activeElement)
    lifeState.selection = undefined
    lifeState.ending = undefined
    lifeState.typedAt = lifeState.typing = 0
    if (lifeState.focused) later()
    else poke()
  })
  onScopeDispose(() => {
    cancelAnimationFrame(raf)
    document.removeEventListener('selectionchange', selection)
    mirror?.remove()
  })
}
