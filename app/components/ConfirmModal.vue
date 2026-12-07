<script setup lang="ts">
// Opened through useOverlay(): resolves true when the user confirms, else false. For actions that
// can't be undone; the action's button is red.
defineProps<{ title: string, description: string, action: string }>()
const emit = defineEmits<{ close: [confirmed: boolean] }>()
</script>

<template>
  <UModal
    :title="title"
    :description="description"
    :close="false"
    :ui="{ footer: 'flex-row-reverse justify-start' }"
  >
    <template #footer>
      <UButton
        color="error"
        :label="action"
        @click="emit('close', true)"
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
