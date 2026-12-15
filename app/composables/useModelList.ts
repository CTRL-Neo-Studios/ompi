import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import { modelIndex, modelKey } from '~/utils/model-picker'
import { host } from '~/utils/omp/host'
import { Model, type PickerRow } from '~/utils/omp/schema'
import { countProviders } from '~/utils/providers'

// Mounted only while choosing. A failed session has no RPC; it shares Settings' offline catalogue.
export function useModelList(session: Session, offline: boolean) {
  const toast = useToast()
  const search = ref('')
  const provider = ref<string>()
  const scope = ref<'all' | 'recent' | 'favourites'>('all')
  const favourites = useLocalStorage<string[]>('ompi:model-favourites', [])
  const catalog = useState<Model[] | undefined>('omp-models-offline', () => undefined)
  const available = shallowRef<Model[]>()
  const models = computed(() => (offline ? catalog.value : available.value) ?? [])
  const providers = computed(() => countProviders(models.value))
  const ranked = computed(() => !offline && !provider.value && scope.value === 'all')
  const query = computed(() => ranked.value ? search.value.trim() : '')
  type Page = Awaited<ReturnType<Session['modelPicker']>>
  const initial = shallowRef<Page>()
  const matches = shallowRef<Page>()
  const page = computed(() => query.value ? matches.value : initial.value)
  const pending = ref(0)
  const searching = ref(false)
  // Size for the unfiltered list so typing never moves the search field.
  const capacity = computed(() => initial.value?.total ?? (offline ? catalog.value?.length : available.value?.length))

  function report(e: unknown) {
    toast.add({ title: 'Couldn\'t load models', description: errorText(e), color: 'error' })
  }
  function load<T>(request: Promise<T>, apply: (result: T) => void) {
    pending.value++
    void request.then(apply).catch(report).finally(() => pending.value--)
  }
  if (offline) {
    if (!catalog.value) load(host.ompModels(), (rows) => {
      catalog.value = rows.flatMap((m) => {
        const p = Model.safeParse(m)
        return p.success ? [p.data] : []
      })
    })
  }
  else {
    // Never block the ranked list on the much larger catalogue.
    load(session.models(), m => (available.value = m))
    load(session.modelPicker(), r => (initial.value = r))
    watch(query, (q, _, cleanup) => {
      matches.value = undefined
      searching.value = !!q
      if (!q) return
      let stale = false
      const timer = setTimeout(async () => {
        try {
          const result = await session.modelPicker(q)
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
    })
  }

  const current = computed(() => offline ? undefined : session.state.value?.model)
  const index = computed(() => modelIndex(models.value, initial.value?.rows ?? [], current.value))
  const rows = computed<(Model & PickerRow)[]>(() => {
    if (ranked.value) return page.value?.rows ?? []
    const recent = initial.value
    let list: (Model & PickerRow)[] = models.value
    if (scope.value === 'recent') list = recent?.rows.slice(0, recent.recent) ?? []
    if (scope.value === 'favourites') list = favourites.value.flatMap(key => index.value.get(key) ?? [])
    return provider.value ? list.filter(m => m.provider === provider.value) : list
  })
  function toggleFavourite(key: string) {
    favourites.value = favourites.value.includes(key) ? favourites.value.filter(k => k !== key) : [key, ...favourites.value]
  }
  const loading = computed(() => searching.value || (pending.value > 0 && !rows.value.length))
  const total = computed(() => ranked.value ? page.value?.total : search.value ? undefined : rows.value.length)
  const items = computed(() => rows.value.map(row => ({ label: row.name || row.id, suffix: modelKey(row), row })))
  return { search, provider, providers, scope, favourites, toggleFavourite, loading, index, ranked, current, items, total, capacity }
}
