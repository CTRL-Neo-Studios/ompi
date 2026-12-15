<script setup lang="ts">
import { providerIcon, type ProviderCount } from '~/utils/providers'

const props = defineProps<{ providers: ProviderCount[] }>()
const provider = defineModel<string | undefined>('provider')
const emit = defineEmits<{ add: [], returnFocus: [] }>()
function returnFocus(event: Event) {
  event.preventDefault()
  emit('returnFocus')
}
const items = computed(() => [
  [{ label: 'All providers', icon: 'i-lucide-layers', active: !provider.value, onSelect: () => { provider.value = undefined } }],
  props.providers.map(p => ({
    label: p.id, icon: providerIcon(p.id) ?? 'i-lucide-cpu', count: p.count, active: provider.value === p.id,
    onSelect: () => { provider.value = p.id },
  })),
  [{ label: 'Add a provider…', icon: 'i-lucide-plus', onSelect: () => emit('add') }],
])
</script>

<template>
  <UDropdownMenu
    :items="items"
    :content="{ align: 'end', onCloseAutoFocus: returnFocus }"
    :ui="{ content: 'w-56 max-h-72' }"
  >
    <UButton
      :label="provider || 'Providers'"
      :aria-label="`Filter by provider: ${provider || 'All providers'}`"
      :color="provider ? 'primary' : 'neutral'"
      :variant="provider ? 'soft' : 'ghost'"
      size="xs"
      trailing-icon="i-lucide-chevron-down"
      class="max-w-32"
      truncate
    />
    <template #item-trailing="{ item }">
      <span
        v-if="'count' in item"
        class="num text-xs text-muted"
      >{{ item.count }}</span>
      <UIcon
        v-if="'active' in item && item.active"
        name="i-lucide-check"
        class="size-3.5"
      />
    </template>
  </UDropdownMenu>
</template>
