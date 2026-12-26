<script setup lang="ts">
// One thought as a row of work (plans/W32-work-rows.md §3.2): the thought's icon, then its own
// words, italic and dimmed, on as many lines as Settings › Appearance › Thinking says (one, a
// few, all). Live reasoning grows with the transcript, unless folded by hand. It folds
// AUTO_CLOSE_MS after it ends, unless every line shows or the user toggled it while it streamed.
import { copyItem, vMenu } from '~/utils/menus'
import { thoughtLine } from '~/utils/omp/work'

const props = defineProps<{ text: string, streaming?: boolean, lines: 'one' | 'few' | 'all' }>()
const open = defineModel<boolean>('open', { required: true })

const AUTO_CLOSE_MS = 500
let userToggled = false
let closing: ReturnType<typeof setTimeout> | undefined
const whole = computed(() => open.value || props.lines === 'all')

watch(() => props.streaming, (now, was) => {
  clearTimeout(closing)
  if (now && !was) {
    userToggled = false
    open.value = true
  }
  else if (!now && was && !userToggled) {
    closing = setTimeout(() => (open.value = false), AUTO_CLOSE_MS)
  }
}, { immediate: true })
onBeforeUnmount(() => clearTimeout(closing))

function setOpen(v: boolean): void {
  clearTimeout(closing)
  if (props.streaming) userToggled = true
  open.value = v
}
</script>

<template>
  <div
    v-if="whole"
    v-menu="() => [[{ label: 'Fold', disabled: lines === 'all', onSelect: () => setOpen(false) }], [copyItem('Copy thought', text)]]"
    class="wrow thought-row whole"
    :class="{ live: streaming }"
  >
    <button
      type="button"
      class="ico"
      :disabled="lines === 'all'"
      aria-expanded="true"
      :aria-label="streaming ? 'Thinking; fold the thought' : 'Fold the thought'"
      @click="setOpen(false)"
    >
      <UIcon name="i-lucide-brain" />
    </button>
    <div
      v-fade-edges="!streaming"
      class="s wrap-anywhere"
      :class="{ 'max-h-[200px] overflow-x-hidden overflow-y-auto': !streaming }"
    >
      <slot />
    </div>
  </div>
  <button
    v-else
    v-menu="() => [[{ label: 'Open', onSelect: () => setOpen(true) }], [copyItem('Copy thought', text)]]"
    type="button"
    class="wrow thought-row"
    :class="lines"
    aria-expanded="false"
    @click="setOpen(true)"
  >
    <UIcon
      name="i-lucide-brain"
      class="ico"
    />
    <span class="sr-only">Thought: </span>
    <span class="s">{{ thoughtLine(text) }}</span>
  </button>
</template>
