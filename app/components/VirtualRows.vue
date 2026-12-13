<script setup lang="ts" generic="T">
// A long list of rows of one height, of which only those in view, and a few either side, are
// rendered (W45: 81 changed files with their buttons made the whole app lag). It scrolls with
// whatever scrolls it, so it can sit among other content.
const props = defineProps<{ items: T[], row: number, keyOf: (item: T) => string }>()
defineSlots<{ default(p: { item: T }): unknown }>()

const OVER = 8
const list = ref<HTMLElement>()
const scroller = shallowRef<HTMLElement | null>(null)
const range = ref({ from: 0, to: 40 })

function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return p
  }
  return null
}

let frame = 0
function measure(): void {
  frame = 0
  const el = list.value
  const s = scroller.value
  if (!el || !s) return
  const top = el.getBoundingClientRect().top - s.getBoundingClientRect().top
  const from = Math.max(0, Math.floor(-top / props.row) - OVER)
  const to = Math.max(from, Math.min(props.items.length, Math.ceil((s.clientHeight - top) / props.row) + OVER))
  if (from !== range.value.from || to !== range.value.to) range.value = { from, to }
}
const later = () => (frame ||= requestAnimationFrame(measure))

onMounted(() => {
  scroller.value = scrollParent(list.value!)
  later()
})
onBeforeUnmount(() => cancelAnimationFrame(frame))
useEventListener(scroller, 'scroll', later, { passive: true })
// Shown again after `v-show`, or the panel resized: what is in view changed.
useResizeObserver(scroller, later)
watch(() => props.items.length, later)

const shown = computed(() => props.items.slice(range.value.from, range.value.to))
</script>

<template>
  <div
    ref="list"
    class="relative"
    :style="{ height: `${items.length * row}px` }"
  >
    <div :style="{ transform: `translateY(${range.from * row}px)` }">
      <template
        v-for="item in shown"
        :key="keyOf(item)"
      >
        <slot :item="item" />
      </template>
    </div>
  </div>
</template>
