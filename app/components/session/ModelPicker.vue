<script setup lang="ts">
// Two sources. A running session asks omp's own picker (`get_model_picker`), so ranking,
// search, Recent and role chips match the TUI. With `onPick` (a session omp couldn't start)
// the list is `omp models --json`, which needs no process, searched here.
import type { Session } from '~/composables/useSession'
import { host } from '~/utils/omp/host'
import { Model } from '~/utils/omp/schema'
import type { PickerRow } from '~/utils/omp/schema'
import { formatPrice } from '~/utils/price'

const props = defineProps<{ session: Session, onPick?: (selector: string) => Promise<void> }>()
const open = defineModel<boolean>('open', { default: false })
const toast = useToast()

const offline = computed(() => !!props.onPick)
const search = ref('')
const loading = ref(false)
const picker = shallowRef<{ rows: PickerRow[], recent: number, total: number }>()
// ~170 kB, fetched once per app run.
const catalog = useState<Model[] | undefined>('omp-models-offline', () => undefined)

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
      const r = await props.session.modelPicker(search.value.trim())
      if (mine === seq) picker.value = r
    }
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t load models', description: String(e), color: 'error' })
  }
  finally {
    if (mine === seq) loading.value = false
  }
}

watch(open, (v) => {
  if (!v) return
  search.value = ''
  void load()
}, { immediate: true })
let debounce: ReturnType<typeof setTimeout> | undefined
watch(search, () => {
  if (offline.value) return
  clearTimeout(debounce)
  debounce = setTimeout(() => void load(), 120)
})

async function choose(provider: string, id: string) {
  open.value = false
  try {
    if (props.onPick) await props.onPick(`${provider}/${id}`)
    else await props.session.setModel(provider, id)
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t switch model', description: String(e), color: 'error' })
  }
}

const fmt = (n?: number) => (n === undefined ? '' : n >= 1e6 ? `${(n / 1e6).toFixed(n % 1e6 ? 1 : 0)}M` : `${Math.round(n / 1000)}k`)

const groups = computed(() => {
  if (offline.value) {
    const by = new Map<string, Model[]>()
    for (const m of catalog.value ?? []) by.set(m.provider, [...(by.get(m.provider) ?? []), m])
    return [...by].map(([provider, models]) => ({
      id: provider,
      label: provider,
      items: models.map(m => ({
        label: m.name || m.id,
        suffix: m.id,
        description: [m.contextWindow && `${fmt(m.contextWindow)} context`, m.cost?.input !== undefined && `${formatPrice(m.cost.input)}/${m.cost.output === undefined ? '?' : formatPrice(m.cost.output)} per M`].filter(Boolean).join(' · '),
        icon: m.input?.includes('image') ? 'i-lucide-image' : m.reasoning ? 'i-lucide-brain' : 'i-lucide-cpu',
        onSelect: () => choose(m.provider, m.id),
      })),
    }))
  }
  const r = picker.value
  if (!r) return []
  const item = (row: PickerRow) => ({
    label: row.name || row.id,
    suffix: `${row.provider}/${row.id}`,
    description: [row.roles?.map(x => x.label).join(', '), row.thinkingLevel && `thinking ${row.thinkingLevel}`, row.overContext && 'conversation is larger than its context'].filter(Boolean).join(' · '),
    icon: row.overContext ? 'i-lucide-triangle-alert' : 'i-lucide-cpu',
    active: !!row.current,
    onSelect: () => choose(row.provider, row.id),
  })
  const rest = r.rows.slice(r.recent)
  return [
    ...(r.recent ? [{ id: 'recent', label: 'Recent', items: r.rows.slice(0, r.recent).map(item), ignoreFilter: true }] : []),
    { id: 'all', label: search.value.trim() ? `${r.total} matching` : 'All models', items: rest.map(item), ignoreFilter: true },
  ]
})
</script>

<template>
  <UModal
    v-model:open="open"
    title="Choose a model"
    :ui="{ content: 'max-w-2xl' }"
  >
    <template #content>
      <UCommandPalette
        v-model:search-term="search"
        :groups="groups"
        :loading="loading"
        :virtualize="{ estimateSize: 52 }"
        placeholder="Search models…"
        :fuse="{ resultLimit: 200, fuseOptions: { keys: ['label', 'suffix'] } }"
        class="h-[28rem]"
        close
        @update:open="open = $event"
      >
        <template #footer>
          <div class="flex items-center justify-between text-xs text-muted">
            <span>{{ offline ? `${catalog?.length ?? 0} models` : `${picker?.total ?? 0} models, ranked by omp` }}. Changes apply to this session only.</span>
          </div>
        </template>
      </UCommandPalette>
    </template>
  </UModal>
</template>
