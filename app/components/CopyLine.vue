<script setup lang="ts">
// A command to run elsewhere, with Copy.
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { background } from '~/utils/background'

const props = defineProps<{ text: string }>()
const report = useReport()
const copied = ref(false)
const { start } = useTimeoutFn(() => (copied.value = false), 2000, { immediate: false })
async function copy() {
  await writeText(props.text)
  copied.value = true
  start()
}
</script>

<template>
  <div class="flex items-center gap-2 rounded-md bg-accented/50 py-1 ps-2.5 pe-1">
    <code class="min-w-0 flex-1 overflow-x-auto font-mono text-xs whitespace-nowrap text-default">{{ text }}</code>
    <UButton
      :icon="copied ? 'i-lucide-check' : 'i-lucide-copy'"
      :aria-label="copied ? 'Copied' : 'Copy'"
      size="xs"
      color="neutral"
      variant="ghost"
      @click="background(copy, report('copy the line'))"
    />
  </div>
</template>
