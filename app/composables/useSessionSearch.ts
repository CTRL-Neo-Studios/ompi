import type { Ref } from 'vue'
import { host } from '~/utils/omp/host'
import type { SearchHit } from '~/utils/omp/types'
import { groupHits, searchIndex } from '~/utils/search'

export function useSessionSearch(scope: Ref<string>, enabled: Ref<boolean>) {
  const ws = useWorkspaces()
  const ui = useUi()
  const files = computed(() => scope.value ? ws.byId(scope.value)?.sessions ?? [] : ws.sessions.value)
  const index = computed(() => searchIndex(files.value))
  const hits = shallowRef<SearchHit[]>([])
  const loading = ref(false)
  const failed = ref(false)
  const query = computed(() => enabled.value ? ui.paletteTerm.value.trim() : '')
  const tooShort = computed(() => query.value.length < 3)
  const retry = ref(0)

  // Invalidate the previous request immediately, not after the next debounce expires.
  watch([query, scope, retry], ([q, id], _, cleanup) => {
    hits.value = []
    failed.value = false
    loading.value = !tooShort.value
    if (!loading.value) return
    let current = true
    const timer = setTimeout(async () => {
      try {
        const found = await host.searchSessions(q, id ? files.value.map(m => m.file) : undefined)
        if (current) hits.value = found
      }
      catch {
        if (current) failed.value = true
      }
      finally {
        if (current) loading.value = false
      }
    }, 200)
    cleanup(() => {
      current = false
      clearTimeout(timer)
    })
  }, { immediate: true })

  return {
    index, loading, failed, tooShort,
    retry: () => retry.value++,
    groups: computed(() => hits.value.length ? groupHits(index.value.byFile, hits.value) : []),
  }
}
