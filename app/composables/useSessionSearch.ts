// The palette's "In conversations" group (plans/W50-sessions.md §3.1, W50.D1): as the user types,
// sessions where what they or omp said holds every word, newest first; a pick opens the session at
// that message.
import type { CommandPaletteGroup, CommandPaletteItem } from '@nuxt/ui'
import type { Ref } from 'vue'
import { host } from '~/utils/omp/host'
import type { SearchHit } from '~/utils/omp/types'
import { shortAgo } from '~/utils/sessions'
import { workspaceId } from '~/composables/useWorkspaces'

/** Fewer letters match nearly every session. */
const MIN = 3

export function useSessionSearch(term: Ref<string>) {
  const tabs = useTabs()
  const ws = useWorkspaces()
  const hits = ref<SearchHit[]>([])
  /** The first search reads every session, which takes a while once (§3.1). */
  const loading = ref(false)
  let asked = 0

  watchDebounced(term, async (q) => {
    const mine = ++asked
    if (q.trim().length < MIN) {
      hits.value = []
      loading.value = false
      return
    }
    loading.value = true
    const got = await host.searchSessions(q.trim(), 20).catch(() => [])
    if (mine !== asked) return
    hits.value = got
    loading.value = false
  }, { debounce: 200 })

  /** Open `hit`'s session and go to its message once the session has loaded it. */
  function open(hit: SearchHit): void {
    const meta = ws.sessions.value.find(s => s.file === hit.file)
    const cwd = meta?.cwd ?? ''
    const w = ws.byPath(cwd)
    const view = tabs.openSession({ cwd, workspaceId: w?.id ?? workspaceId(cwd), file: hit.file, extraDirs: w?.prefs.extraDirs })
    const s = tabs.sessionOf(view)
    if (!s) return
    const has = () => s.items.value.some(i => i.entryId === hit.entryId)
    if (has()) return revealEntry(hit.entryId)
    const stop = watch(() => s.items.value.length, () => {
      if (!has()) return
      stop()
      clearTimeout(timer)
      // The transcript mounts its blocks a tick after the items arrive.
      void nextTick(() => revealEntry(hit.entryId))
    })
    const timer = setTimeout(stop, 30_000)
  }

  const group = computed<CommandPaletteGroup<CommandPaletteItem>[]>(() => {
    if (term.value.trim().length < MIN) return []
    const titles = new Map(ws.sessions.value.map(s => [s.file, s.title]))
    const items: CommandPaletteItem[] = loading.value && !hits.value.length
      ? [{ label: 'Reading sessions…', icon: 'i-lucide-loader-circle', disabled: true }]
      : hits.value.map(h => ({
          label: h.snippet,
          suffix: `${titles.get(h.file) ?? 'Untitled'} · ${shortAgo(h.atMs)}`,
          icon: h.role === 'user' ? 'i-lucide-message-square' : 'i-lucide-sparkles',
          onSelect: () => open(h),
        }))
    // Already matched by what was said, so the palette's own filter mustn't drop them.
    return items.length ? [{ id: 'said', label: 'In conversations', ignoreFilter: true, items }] : []
  })

  return { group, loading }
}
