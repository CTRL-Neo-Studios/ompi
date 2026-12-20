import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import { modelIndex, modelItems, modelKey } from '~/utils/model-picker'
import { host } from '~/utils/omp/host'
import { Model, type PickerRow } from '~/utils/omp/schema'
import { countProviders } from '~/utils/providers'

// Mounted only while choosing. A failed session has no RPC; it shares Settings' offline catalogue.
export function useModelList(session: () => Session, offline: boolean) {
  const toast = useToast()
  const search = ref('')
  const provider = ref<string>()
  const scope = ref<'all' | 'recent' | 'favourites'>('all')
  const favourites = useLocalStorage<string[]>('ompi:model-favourites', [])
  const revision = useState('omp-model-revision', () => 0)
  const catalog = useState<Model[] | undefined>('omp-models-offline', () => undefined)
  const available = shallowRef<Model[]>()
  const models = computed(() => (offline ? catalog.value : available.value) ?? [])
  const providers = computed(() => countProviders(models.value))
  const current = computed(() => offline ? undefined : session().state.value?.model)
  const target = [revision, session, () => session().state.value?.sessionId, () => current.value && modelKey(current.value)] as const
  const query = computed(() => offline || scope.value === 'recent' ? '' : search.value.trim())
  type Page = { rows: PickerRow[], recent: number, total: number }
  const initial = shallowRef<Page>()
  const matches = shallowRef<Page>()
  const pending = ref(0)
  const searching = ref(false)
  // Size for the unfiltered list so typing never moves the search field.
  const capacity = computed(() => initial.value?.total ?? (offline ? catalog.value?.length : available.value?.length))

  function report(e: unknown) {
    toast.add({ title: 'Couldn\'t load models', description: errorText(e), color: 'error' })
  }
  watch(target, ([rev], [previous], cleanup) => {
    let stale = false
    cleanup(() => {
      stale = true
    })
    pending.value = 0
    function load<T>(request: Promise<T>, apply: (result: T) => void) {
      pending.value++
      void request.then((result) => {
        if (!stale) apply(result)
      }).catch((e) => {
        if (!stale) report(e)
      }).finally(() => {
        if (!stale) pending.value--
      })
    }
    if (offline) {
      if (!catalog.value || (previous !== undefined && previous !== rev)) load(host.ompModels(), (rows) => {
        catalog.value = rows.flatMap((m) => {
          const p = Model.safeParse(m)
          return p.success ? [p.data] : []
        })
      })
    }
    else {
      // Never block the ranked list on the much larger catalogue.
      available.value = undefined
      initial.value = undefined
      load(session().models(), m => (available.value = m))
      load(session().modelPicker(), r => (initial.value = r))
    }
  }, { immediate: true, flush: 'sync' })
  if (!offline) {
    watch([query, ...target] as const, ([q], _, cleanup) => {
      matches.value = undefined
      searching.value = !!q
      if (!q) return
      let stale = false
      const timer = setTimeout(async () => {
        try {
          const result = await session().modelPicker(q, Math.max(100, capacity.value ?? 0))
          if (!stale) matches.value = result
        }
        catch (e) {
          if (!stale) report(e)
        }
        finally {
          if (!stale) searching.value = false
        }
      }, 120)
      cleanup(() => {
        stale = true
        clearTimeout(timer)
      })
    }, { flush: 'sync' })
  }

  const index = computed(() => {
    const waiting = !offline && !initial.value && pending.value
    return modelIndex(waiting ? [] : models.value, initial.value?.rows ?? [], current.value, session().state.value?.contextUsage?.contextWindow)
  })
  const recent = computed(() => initial.value?.rows.slice(0, initial.value.recent) ?? [])
  const list = computed(() => modelItems(index.value, {
    favourites: favourites.value,
    provider: provider.value,
    onlyFavourites: scope.value === 'favourites',
    recent: scope.value === 'recent' ? recent.value : undefined,
    search: search.value.trim(),
    matches: query.value ? matches.value?.rows ?? [] : undefined,
  }))
  function toggleFavourite(key: string) {
    favourites.value = favourites.value.includes(key) ? favourites.value.filter(k => k !== key) : [key, ...favourites.value]
  }
  const items = computed(() => list.value.items)
  const loading = computed(() => searching.value || (pending.value > 0 && !items.value.length))
  const total = computed(() => {
    if (loading.value) return
    const page = query.value ? matches.value : available.value ? undefined : initial.value
    if (page && !provider.value && scope.value === 'all' && page.total > page.rows.length) return page.total
    return list.value.total
  })
  return { search, provider, providers, scope, favourites, toggleFavourite, loading, current, items, total, capacity }
}
