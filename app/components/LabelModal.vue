<script setup lang="ts">
// Opened through useOverlay(): resolves with the trimmed label, or undefined when cancelled.
// Replaces window.prompt(), which the macOS webview (WKWebView via wry) doesn't implement.
const props = defineProps<{ title: string, initial?: string }>()
const emit = defineEmits<{ close: [label?: string] }>()
const label = ref(props.initial ?? '')
</script>

<template>
  <UModal
    :title="title"
    :close="false"
  >
    <template #body>
      <form
        id="label-form"
        @submit.prevent="emit('close', label.trim() || undefined)"
      >
        <UInput
          v-model="label"
          autofocus
          class="w-full"
        />
      </form>
    </template>
    <template #footer>
      <UButton
        color="neutral"
        variant="ghost"
        label="Cancel"
        @click="emit('close')"
      />
      <UButton
        type="submit"
        form="label-form"
        label="Save"
      />
    </template>
  </UModal>
</template>
