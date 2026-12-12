<script setup lang="ts">
// One thought as a row of work (plans/W32-work-rows.md §3.2): the thought's icon, then its own
// words, italic and dimmed, on as many lines as Settings › Appearance › Thinking says (one, a
// few, all). A click opens the rest; another folds it. While the thought streams it shows in
// full as it arrives, under the thinking glyph, in a short window on its newest lines (so
// folding it moves the page little); it folds AUTO_CLOSE_MS after it ends, unless every line
// shows anyway or the user toggled it while it streamed. Its edges fade where there is more.
import { copyItem, vMenu } from '~/utils/menus'
import { thoughtLine } from '~/utils/omp/work'

const props = defineProps<{ text: string, streaming?: boolean, lines: 'one' | 'few' | 'all' }>()
const open = defineModel<boolean>('open', { required: true })

const AUTO_CLOSE_MS = 500
let userToggled = false
let closing: ReturnType<typeof setTimeout> | undefined
const handOpened = ref(false)
const whole = computed(() => open.value || props.lines === 'all')
const short = computed(() => props.streaming && props.lines !== 'all' && !handOpened.value)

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
  if (v) handOpened.value = true
  open.value = v
}

const body = useTemplateRef<HTMLElement>('body')
watch(() => props.text, () => {
  const el = body.value
  if (!props.streaming || !el || el.scrollHeight - el.scrollTop - el.clientHeight >= 50) return
  void nextTick(() => (el.scrollTop = el.scrollHeight))
})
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
      <ThinkingIndicator
        v-if="streaming"
        text="Thinking"
        bare
        active
      />
      <UIcon
        v-else
        name="i-lucide-brain"
      />
    </button>
    <div
      ref="body"
      v-fade-edges
      class="s overflow-x-hidden overflow-y-auto wrap-anywhere"
      :class="short ? 'max-h-24' : 'max-h-[200px]'"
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
