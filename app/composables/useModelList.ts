// The model list behind the composer's model popover and the resume picker. Two sources. A
// running session asks omp's own picker (`get_model_picker`), so ranking, search, Recent and role
// chips match the TUI. Offline (a session omp couldn't start) the list is `omp models --json`,
// which needs no process, searched in the palette. A strip of providers beside the list narrows
// it to one of them; that view lists the provider's whole catalog, searched in the palette too.
import type { Ref } from 'vue'
import { errorText } from '~/utils/background'
import type { Session } from '~/composables/useSession'
import { host } from '~/utils/omp/host'
import { Model } from '~/utils/omp/schema'
import type { PickerRow } from '~/utils/omp/schema'
import { formatPrice } from '~/utils/price'
import { countProviders, providerIcon } from '~/utils/providers'

export function useModelList(session: Session, open: Ref<boolean>, onPick?: (selector: string) => Promise<void>) {
  const toast = useToast()
  const offline = computed(() => !!onPick)
  const search = ref('')
  const loading = ref(false)
  const picker = shallowRef<{ rows: PickerRow[], recent: number, total: number }>()
  // ~170 kB, fetched once per app run.
  const catalog = useState<Model[] | undefined>('omp-models-offline', () => undefined)
  /** Every model the running session can use (`get_available_models`), for the provider strip. */
  const available = shallowRef<Model[]>()
  /** The provider the list is narrowed to; undefined shows all. */
  const provider = ref<string>()
  const all = computed(() => (offline.value ? catalog.value : available.value) ?? [])
  const providers = computed(() => countProviders(all.value))

  let seq = 0
  async function load(): Promise<void> {
    const mine = ++seq
    loading.value = true
    try {
      if (offline.value) {
        catalog.value ??= (await host.ompModels()).flatMap((m) => {
          const p = Model.safeParse(m)
          return p.success ? [p.data] : []
        })
      }
      else {
        // The full list only feeds the strip and a provider's view: the picker doesn't wait for it.
        if (!available.value || !search.value) void session.models().then(m => (available.value = m)).catch(() => undefined)
        const r = await session.modelPicker(search.value.trim())
        if (mine === seq) picker.value = r
      }
    }
    catch (e) {
      toast.add({ title: 'Couldn\'t load models', description: errorText(e), color: 'error' })
    }
    finally {
      if (mine === seq) loading.value = false
    }
  }

  watch(open, (v) => {
    if (!v) return
    search.value = ''
    provider.value = undefined
    void load()
  }, { immediate: true })
  let debounce: ReturnType<typeof setTimeout> | undefined
  watch(search, () => {
    if (offline.value || provider.value) return
    clearTimeout(debounce)
    debounce = setTimeout(() => void load(), 120)
  })

  async function choose(provider: string, id: string) {
    open.value = false
    try {
      if (onPick) await onPick(`${provider}/${id}`)
      else await session.setModel(provider, id)
    }
    catch (e) {
      toast.add({ title: 'Couldn\'t switch model', description: errorText(e), color: 'error' })
    }
  }

  const fmt = (n?: number) => (n === undefined ? '' : n >= 1e6 ? `${(n / 1e6).toFixed(n % 1e6 ? 1 : 0)}M` : `${Math.round(n / 1000)}k`)

  /** A row from the catalog: what the model is, since omp's ranking and roles aren't known here. */
  const catalogItem = (m: Model, current?: Model) => ({
    label: m.name || m.id,
    suffix: m.id,
    description: [m.contextWindow && `${fmt(m.contextWindow)} context`, m.cost?.input !== undefined && `${formatPrice(m.cost.input)}/${m.cost.output === undefined ? '?' : formatPrice(m.cost.output)} per M`, m.input?.includes('image') && 'images', m.reasoning && 'thinking'].filter(Boolean).join(' · '),
    icon: providerIcon(m.provider) ?? 'i-lucide-cpu',
    active: current?.provider === m.provider && current.id === m.id,
    onSelect: () => choose(m.provider, m.id),
  })

  const groups = computed(() => {
    const only = provider.value
    if (only) {
      const current = session.state.value?.model
      return [{ id: `provider:${only}`, label: only, items: all.value.filter(m => m.provider === only).map(m => catalogItem(m, current)) }]
    }
    if (offline.value) {
      const by = new Map<string, Model[]>()
      for (const m of catalog.value ?? []) by.set(m.provider, [...(by.get(m.provider) ?? []), m])
      return [...by].map(([id, models]) => ({ id, label: id, items: models.map(m => catalogItem(m)) }))
    }
    const r = picker.value
    if (!r) return []
    const item = (row: PickerRow) => ({
      label: row.name || row.id,
      suffix: `${row.provider}/${row.id}`,
      description: [row.roles?.map(x => x.label).join(', '), row.thinkingLevel && `thinking ${row.thinkingLevel}`, row.overContext && 'conversation is larger than its context'].filter(Boolean).join(' · '),
      icon: row.overContext ? 'i-lucide-triangle-alert' : providerIcon(row.provider) ?? 'i-lucide-cpu',
      active: !!row.current,
      onSelect: () => choose(row.provider, row.id),
    })
    const rest = r.rows.slice(r.recent)
    return [
      ...(r.recent ? [{ id: 'recent', label: 'Recent', items: r.rows.slice(0, r.recent).map(item), ignoreFilter: true }] : []),
      { id: 'all', label: search.value.trim() ? `${r.total} matching` : 'All models', items: rest.map(item), ignoreFilter: true },
    ]
  })

  return { offline, search, loading, picker, catalog, groups, provider, providers, all }
}
