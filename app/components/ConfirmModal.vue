<script setup lang="ts">
// Opened through useOverlay(): resolves true when the user confirms, else false. For actions that
// can't be undone; the action's button is red, unless `safe` (a question whose answer loses nothing).
// `other` offers a second way beside the action; picking it resolves 'other'.
defineProps<{ title: string, description: string, action: string, safe?: boolean, other?: string }>()
const emit = defineEmits<{ close: [confirmed: boolean | 'other'] }>()
</script>

<template>
  <UModal
    :title="title"
    :description="description"
    :close="false"
    :ui="{ footer: 'flex-row-reverse justify-start', description: 'whitespace-pre-line' }"
  >
    <template #footer>
      <UButton
        :color="safe ? 'primary' : 'error'"
        :label="action"
        @click="emit('close', true)"
      />
      <UButton
        v-if="other"
        color="neutral"
        variant="outline"
        :label="other"
        @click="emit('close', 'other')"
      />
      <UButton
        color="neutral"
        variant="ghost"
        label="Cancel"
        @click="emit('close', false)"
      />
    </template>
  </UModal>
</template>
