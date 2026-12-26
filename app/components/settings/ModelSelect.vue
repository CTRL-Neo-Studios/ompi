<script setup lang="ts">
// A model chosen from omp's catalogue (`omp models --json`), searched by name, id or provider.
// Empty means "omp's default". A value omp no longer lists is kept and shown as it is.
import { modelKey } from '~/utils/model-picker'

const props = withDefaults(defineProps<{ emptyLabel?: string, emptyDescription?: string, exact?: boolean }>(), {
  emptyLabel: 'omp\'s default',
  emptyDescription: 'Whatever omp is set to use',
})
const model = defineModel<string | undefined>()
const DEFAULT = '·default'
const { catalog, loading } = useModelCatalog()

const items = computed(() => {
  const list = (catalog.value ?? []).map((m) => {
    const value = modelKey(m)
    return { label: props.exact ? value : m.name || m.id, value, description: props.exact ? m.name : m.provider }
  })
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
