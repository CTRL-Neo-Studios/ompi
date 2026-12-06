<script setup lang="ts">
// The conversation: the settled blocks (`groupItems`), a prompt not yet in the entries, and the
// turn streaming now (PERFORMANCE P1). It stands in for Nuxt UI's UChatMessages, which re-rendered
// every message on each streamed frame. The markup is UChatMessage's, which main.css styles
// (Technical aligns your turns by `article[data-role]` and its container).
import type { Session } from '~/composables/useSession'
import type { ItemGroup } from '~/utils/omp/transcript'
import { groupItems } from '~/utils/omp/transcript'

const props = defineProps<{
  session: Session
  /** Something of this turn has streamed in. Only a boolean, so frames don't re-render the list. */
  live: boolean
  /** The first item a pending rewind would drop. */
  cutFrom: number
}>()
const emit = defineEmits<{ rewind: [index: number] }>()

const groups = computed(() => groupItems(props.session.items.value))
/** The streaming step continues the reply above it, unless a prompt came in between. */
const joins = computed(() => props.live && !props.session.pendingPrompt.value && groups.value.at(-1)?.steps.at(-1)?.kind === 'assistant')
/** The turn has started and nothing has streamed yet. */
const thinking = computed(() => props.session.streaming.value && !props.live)
type Block = ItemGroup | { id: 'pending' | 'live' | 'thinking', role: 'user' | 'assistant' }
const blocks = computed(() => {
  const out: Block[] = [...groups.value]
  if (props.session.pendingPrompt.value) out.push({ id: 'pending', role: 'user' })
  if (props.live && !joins.value) out.push({ id: 'live', role: 'assistant' })
  else if (thinking.value) out.push({ id: 'thinking', role: 'assistant' })
  return out
})

// Scrolling: the transcript opens at its end and holds to it while a reply streams, unless the
// user scrolled up. One ResizeObserver on the list sees it grow.
const root = useTemplateRef<HTMLElement>('root')
const scroller = shallowRef<HTMLElement | null>(null)
let stuck = true
/** Until the user first scrolls up, the end is held whatever grows: an opened session keeps
 *  laying out for a while (markdown parses and highlights asynchronously). */
let opening = true
let lastTop = 0
function toEnd() {
  const el = scroller.value
  if (el) el.scrollTop = el.scrollHeight
}
onMounted(() => {
  scroller.value = root.value?.closest<HTMLElement>('.overflow-y-auto') ?? null
  toEnd()
})
useEventListener(scroller, 'scroll', () => {
  const el = scroller.value!
  const away = el.scrollHeight - el.scrollTop - el.clientHeight
  // Scrolling up lets go of the end; coming back near it takes hold again.
  if (el.scrollTop < lastTop && away > 1) stuck = opening = false
  else if (away <= 100) stuck = true
  lastTop = el.scrollTop
}, { passive: true })
useResizeObserver(root, () => stuck && (props.live || opening) && toEnd())

// A new prompt moves to the top of the view with room under it for the reply: the last block is
// at least the view's height less the prompt and the island (UChatMessages' `spacing-offset`).
const ISLAND = 188
const room = ref(0)
watch(thinking, async (on) => {
  const el = scroller.value
  if (!on || !el || !props.session.pendingPrompt.value) return
  // The prompt is the block before "Thinking…".
  room.value = Math.max(el.clientHeight - (root.value?.lastElementChild?.previousElementSibling?.getBoundingClientRect().height ?? 0) - ISLAND, 0)
  await nextTick()
  stuck = true
  el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
}, { flush: 'post' })
</script>

<template>
  <div
    ref="root"
    role="log"
    :aria-busy="session.streaming.value || undefined"
    class="flex w-full flex-1 flex-col gap-1 px-[13px] [&>article:last-of-type]:min-h-(--room)"
    :style="{ '--room': `${room}px` }"
  >
    <article
      v-for="(b, i) in blocks"
      :key="b.id"
      :data-role="b.role"
      class="relative w-full"
      :class="{ 'mt-2': b.role === 'user' }"
    >
      <div
        data-slot="container"
        class="relative flex items-start pb-7"
        :class="{ 'ms-auto max-w-[75%] justify-end': b.role === 'user' }"
      >
        <div
          class="relative min-w-0 text-pretty wrap-break-word"
          :class="{ 'w-full': b.role === 'assistant' }"
        >
          <MessageGroup
            v-if="'steps' in b"
            :session="session"
            :group="b"
            :live="joins && i === groups.length - 1"
            :cut-from="cutFrom"
            @rewind="emit('rewind', $event)"
          />
          <p
            v-else-if="b.id === 'pending'"
            class="you ms-auto max-w-[85%] rounded-[10px] bg-elevated px-3 py-2 whitespace-pre-wrap text-highlighted"
          >
            {{ session.pendingPrompt.value?.text }}
          </p>
          <LiveTurn
            v-else-if="b.id === 'live'"
            :session="session"
            head
          />
          <UChatShimmer
            v-else
            text="Thinking…"
            class="text-sm"
          />
        </div>
      </div>
    </article>
  </div>
</template>
