<script setup lang="ts">
// Find in the conversation (plans/W42-composer.md §3.10): asked for, so a bar over it while open.
// Enter and ⇧Enter step through the matches, Esc closes.
defineProps<{ count: number, current: number }>()
const query = defineModel<string>({ required: true })
const emit = defineEmits<{ step: [dir: 1 | -1], close: [] }>()
const input = useTemplateRef<{ inputRef?: HTMLInputElement }>('input')
defineExpose({
  focus: () => {
    input.value?.inputRef?.focus()
    input.value?.inputRef?.select()
  },
})

function onKey(e: KeyboardEvent) {
  if (e.isComposing) return
  if (e.key === 'Enter') emit('step', e.shiftKey ? -1 : 1)
  else if (e.key === 'Escape') emit('close')
  else return
  e.preventDefault()
}
</script>

<template>
  <div
    role="search"
    class="layer flex items-center gap-1 rounded-lg border border-default bg-default p-1 shadow-lg"
  >
    <UInput
      ref="input"
      v-model="query"
      autofocus
      size="sm"
      variant="none"
      icon="i-lucide-search"
      placeholder="Find in conversation"
      aria-label="Find in conversation"
      class="w-56"
      @keydown="onKey"
    />
    <span
      class="num px-1 text-xs whitespace-nowrap text-muted"
      aria-live="polite"
    >{{ count ? `${current + 1} of ${count}` : query ? 'No matches' : '' }}</span>
    <UButton
      icon="i-lucide-chevron-up"
      size="xs"
      color="neutral"
      variant="ghost"
      aria-label="Previous match"
      :disabled="!count"
      @click="emit('step', -1)"
    />
    <UButton
      icon="i-lucide-chevron-down"
      size="xs"
      color="neutral"
      variant="ghost"
      aria-label="Next match"
      :disabled="!count"
      @click="emit('step', 1)"
    />
    <UButton
      icon="i-lucide-x"
      size="xs"
      color="neutral"
      variant="ghost"
      aria-label="Close find"
      @click="emit('close')"
    />
  </div>
</template>
