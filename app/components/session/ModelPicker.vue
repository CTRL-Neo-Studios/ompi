<script setup lang="ts">
// The catalog is ~1.6 MB (576 models on a typical setup), so it's fetched once per app run.
import type { Session } from '~/composables/useSession'
import { host } from '~/utils/omp/host'
import { Model } from '~/utils/omp/schema'
import { formatPrice } from '~/utils/price'

/** Without `onPick` the choice switches the session's model. With it, the list comes from
 *  `omp models` (no running process needed) and the choice goes to `onPick`. */
const props = defineProps<{ session: Session, onPick?: (selector: string) => Promise<void> }>()
const open = defineModel<boolean>('open', { default: false })
const toast = useToast()

const catalog = useState<Model[] | undefined>(props.onPick ? 'omp-models-offline' : 'omp-models', () => undefined)
const loading = ref(false)

async function load(force = false) {
  if (catalog.value && !force) return
  loading.value = true
  try {
    catalog.value = props.onPick
      ? (await host.ompModels()).flatMap((m) => {
          const p = Model.safeParse(m)
          return p.success ? [p.data] : []
        })
      : await props.session.models()
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t load models', description: String(e), color: 'error' })
  }
  finally {
    loading.value = false
  }
}
watch(open, v => v && void load(), { immediate: true })

const fmt = (n?: number) => (n === undefined ? '' : n >= 1e6 ? `${(n / 1e6).toFixed(n % 1e6 ? 1 : 0)}M` : `${Math.round(n / 1000)}k`)
const current = computed(() => (props.onPick ? undefined : props.session.state.value?.model))

const groups = computed(() => {
  const by = new Map<string, Model[]>()
  for (const m of catalog.value ?? []) {
    const list = by.get(m.provider) ?? []
    list.push(m)
    by.set(m.provider, list)
  }
  return [...by.entries()].map(([provider, models]) => ({
    id: provider,
    label: provider,
    items: models.map(m => ({
      label: m.name || m.id,
      suffix: m.id,
      description: [m.contextWindow && `${fmt(m.contextWindow)} context`, m.cost?.input !== undefined && `${formatPrice(m.cost.input)}/${m.cost.output === undefined ? '?' : formatPrice(m.cost.output)} per M`].filter(Boolean).join(' · '),
      icon: m.input?.includes('image') ? 'i-lucide-image' : m.reasoning ? 'i-lucide-brain' : 'i-lucide-cpu',
      active: current.value?.provider === m.provider && current.value.id === m.id,
      onSelect: async () => {
        open.value = false
        try {
          if (props.onPick) await props.onPick(`${m.provider}/${m.id}`)
          else await props.session.setModel(m.provider, m.id)
        }
        catch (e) {
          toast.add({ title: 'Couldn\'t switch model', description: String(e), color: 'error' })
        }
      },
    })),
  }))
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
            <span>{{ catalog?.length ?? 0 }} models. Changes apply to this session only.</span>
            <UButton
              label="Refresh"
              icon="i-lucide-refresh-cw"
              size="xs"
              color="neutral"
              variant="ghost"
              :loading="loading"
              @click="load(true)"
            />
          </div>
        </template>
      </UCommandPalette>
    </template>
  </UModal>
</template>
