<script setup lang="ts">
// A model chosen from omp's catalogue (`omp models --json`), searched by name, id or provider.
// Empty means "omp's default". A value omp no longer lists is kept and shown as it is.
import { host } from '~/utils/omp/host'
import { errorText } from '~/utils/background'
import { Model } from '~/utils/omp/schema'

const props = withDefaults(defineProps<{ emptyLabel?: string, emptyDescription?: string }>(), {
  emptyLabel: 'omp\'s default',
  emptyDescription: 'Whatever omp is set to use',
})
const model = defineModel<string | undefined>()
const toast = useToast()
const DEFAULT = '·default'

// Shared with the resume picker (useModelList): ~170 kB, fetched once per app run.
const catalog = useState<Model[] | undefined>('omp-models-offline', () => undefined)
const revision = useState('omp-model-revision', () => 0)
const loading = ref(false)
watch(revision, async (version) => {
  if (catalog.value) return
  loading.value = true
  try {
    const rows = await host.ompModels()
    if (version !== revision.value) return
    catalog.value = rows.flatMap((m) => {
      const p = Model.safeParse(m)
      return p.success ? [p.data] : []
    })
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t load models', description: errorText(e), color: 'error' })
  }
  finally {
    if (version === revision.value) loading.value = false
  }
}, { immediate: true })

const items = computed(() => {
  const list = (catalog.value ?? []).map(m => ({ label: m.name || m.id, value: `${m.provider}/${m.id}`, description: m.provider }))
  const known = model.value && !list.some(i => i.value === model.value)
  return [
    { label: props.emptyLabel, value: DEFAULT, description: props.emptyDescription },
    ...(known ? [{ label: model.value!, value: model.value!, description: 'not in omp\'s list' }] : []),
    ...list,
  ]
})
const value = computed({
  get: () => model.value || DEFAULT,
  set: (v: string) => (model.value = v === DEFAULT ? undefined : v),
})
</script>

<template>
  <USelectMenu
    v-model="value"
    :items="items"
    value-key="value"
    :loading="loading"
    :filter-fields="['label', 'value', 'description']"
    :virtualize="{ estimateSize: 44 }"
    :search-input="{ placeholder: 'Search models…' }"
    :ui="{ content: 'min-w-80' }"
    class="w-64"
  />
</template>
