// When the user left each session and what is new since (plans/W79-whats-new-and-quick-looks.md
// §2). In front means its tab is shown in a window that is focused and visible. Kept in memory,
// as `unread` is: the sessions ompi runs stop when it quits.
import { shallowReactive } from 'vue'
import type { Session } from './useSession'
import { AWAY_MS, whatsNew } from '~/utils/whats-new'
import type { Left, WhatsNew } from '~/utils/whats-new'

const news = shallowReactive(new WeakMap<Session, WhatsNew>())
const left = new WeakMap<Session, Left>()

export const newsOf = (s: Session): WhatsNew | undefined => news.get(s)
/** The user's own message ends it. A loop's or a scheduled one doesn't. */
export const clearNews = (s: Session): void => void news.delete(s)
export function newsSeen(s: Session): void {
  const n = news.get(s)
  if (n && !n.seen) news.set(s, { ...n, seen: true })
}

export function useWhatsNew(): void {
  const tabs = useTabs()
  const here = ref(true)
  // Focus can be in a page's frame (blur, still here), and a restored window shows before it has it.
  const read = () => (here.value = document.hasFocus() && !document.hidden)
  onMounted(read)
  useEventListener(window, ['focus', 'blur'], read)
  useEventListener(document, 'visibilitychange', read)
  watch(() => (here.value ? tabs.activeSession.value : undefined), (now, before) => {
    // What wasn't looked at yet stays new: coming back can last a tenth of a second.
    if (before && news.get(before)?.seen !== false) left.set(before, { after: before.items.value.at(-1)?.entryId, at: Date.now() })
    const from = now && left.get(now)
    if (!now || !from || Date.now() - from.at < AWAY_MS) return
    const found = whatsNew(now.items.value, from, now.streaming.value, now.dialogs.value.length > 0)
    if (found) news.set(now, found)
  }, { flush: 'sync' })
}
