<script setup lang="ts">
// One thought, folded under its toggle (QoL1 §3.6). It does what `UChatReasoning` did, whose
// toggle has no slot for the thinking indicator: it opens when the thought starts streaming, folds
// AUTO_CLOSE_MS after it ends (not when `stayOpen`, nor once the user toggled it while it
// streamed), and reads "Thinking", then "Thought for N seconds" (or "Thought" for one it never
// saw streaming). While it streams, the indicator's glyph leads and the chevron waits after the
// label (on hover or focus); settled, the chevron leads and there is no glyph, so folded thoughts
// read as a column of chevrons. The body keeps to its end while streaming unless scrolled up, and
// is a short window on the newest lines then, so folding it moves the page little; opened by
// hand, or with `stayOpen`, it is full height. Its edges fade where there is more to scroll.
import { copyItem, vMenu } from '~/utils/menus'

const props = defineProps<{ text: string, streaming?: boolean, stayOpen?: boolean }>()
const open = defineModel<boolean>('open', { required: true })

const AUTO_CLOSE_MS = 500
let started = props.streaming ? Date.now() : 0
let userToggled = false
let closing: ReturnType<typeof setTimeout> | undefined
const handOpened = ref(false)
const short = computed(() => props.streaming && !props.stayOpen && !handOpened.value)
const seconds = ref<number>()

watch(() => props.streaming, (now, was) => {
  clearTimeout(closing)
  if (now && !was) {
    started = Date.now()
    userToggled = false
    open.value = true
  }
  else if (!now && was) {
    if (started) seconds.value = Math.ceil((Date.now() - started) / 1000)
    started = 0
    if (!props.stayOpen && !userToggled) closing = setTimeout(() => (open.value = false), AUTO_CLOSE_MS)
  }
}, { immediate: true })
onBeforeUnmount(() => clearTimeout(closing))

function setOpen(v: boolean): void {
  clearTimeout(closing)
  if (props.streaming) userToggled = true
  if (v) handOpened.value = true
  open.value = v
}

const label = computed(() => {
  if (props.streaming) return 'Thinking'
  const s = seconds.value
  if (!s) return 'Thought'
  return s < 60 ? `Thought for ${s} second${s === 1 ? '' : 's'}` : `Thought for ${Math.floor(s / 60)} minute${s < 120 ? '' : 's'}`
})

const body = useTemplateRef<HTMLElement>('body')
watch(() => props.text, () => {
  const el = body.value
  if (!props.streaming || !el || el.scrollHeight - el.scrollTop - el.clientHeight >= 50) return
  void nextTick(() => (el.scrollTop = el.scrollHeight))
})
</script>

<template>
  <UCollapsible
    :open="open"
    :ui="{ content: 'rounded-sm' }"
    @update:open="setOpen"
  >
    <button
      v-menu="() => [[{ label: open ? 'Fold' : 'Open', onSelect: () => setOpen(!open) }], [copyItem('Copy thought', text)]]"
      type="button"
      class="group flex w-full min-w-0 items-center gap-1.5 rounded-sm text-sm text-muted outline-primary/25 transition-colors hover:text-default focus-visible:outline-3"
    >
      <UIcon
        v-if="!streaming"
        name="i-lucide-chevron-down"
        class="size-4 shrink-0 transition-transform duration-200 ease-out motion-reduce:transition-none"
        :class="{ 'rotate-180': open }"
      />
      <ThinkingIndicator
        :text="label"
        :active="streaming"
      />
      <UIcon
        v-if="streaming"
        name="i-lucide-chevron-down"
        class="size-4 shrink-0 opacity-0 transition-[opacity,rotate] duration-200 ease-out group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none"
        :class="{ 'rotate-180': open }"
      />
    </button>
    <template #content>
      <div class="pt-2">
        <div
          ref="body"
          v-fade-edges
          class="overflow-x-hidden overflow-y-auto text-sm wrap-anywhere text-dimmed"
          :class="short ? 'max-h-24' : 'max-h-[200px]'"
        >
          <slot />
        </div>
      </div>
    </template>
  </UCollapsible>
</template>
