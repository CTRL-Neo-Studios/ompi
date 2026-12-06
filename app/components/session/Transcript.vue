<script lang="ts">
// The conversation: the settled blocks (`groupItems`), a prompt not yet in the entries, and the
// turn streaming now (PERFORMANCE P1). It stands in for Nuxt UI's UChatMessages, which re-rendered
// every message on each streamed frame. The markup is UChatMessage's, which main.css styles
// (Technical aligns your turns by `article[data-role]` and its container).
//
// Only the newest blocks are mounted (P2): scrolling near the top mounts older ones, and a jump
// to an entry (`revealEntry`) mounts its block first. No `content-visibility`: its placeholder
// heights were wrong until a block first rendered, and the view jumped by the difference.
import type { Session } from '~/composables/useSession'
import type { ItemGroup } from '~/utils/omp/transcript'
import { groupItems, rewindable } from '~/utils/omp/transcript'

/** Where a hidden tab's transcript was scrolled, so showing the tab again lands there. */
export interface ScrollPlace {
  /** At the end: show the newest blocks and hold the end. */
  end: boolean
  /** Otherwise the first block in view (`id`), the first step of it in view (`step`, an element
   *  id), and that element's top's distance from the view's top, in px. */
  anchor?: { id: string, step?: string, offset: number }
}
</script>

<script setup lang="ts">
const props = defineProps<{
  session: Session
  /** Something of this turn has streamed in. Only a boolean, so frames don't re-render the list. */
  live: boolean
  /** The first item a pending rewind would drop. */
  cutFrom: number
  /** This tab is the one shown. */
  active: boolean
  /** Where it was when the tab was last hidden (`away`); read when this mounts again. */
  place: ScrollPlace
}>()
const emit = defineEmits<{ rewind: [index: number], away: [place: ScrollPlace] }>()
const ui = useUi()

/** Blocks mounted at first, and added each time the top comes near. */
const WINDOW = 30
/** How far above the view the top of the window starts mounting more, in px. */
const AHEAD = 1500

// Groups keep their identity across a sync, so the blocks that didn't change don't re-render.
const groups = computed<ItemGroup[]>(prev => groupItems(props.session.items.value, prev))
const canRewind = computed(() => rewindable(props.session.tree.value, props.session.items.value))
/** The streaming step continues the reply above it, unless a prompt came in between. */
const joins = computed(() => props.live && !props.session.pendingPrompt.value && groups.value.at(-1)?.steps.at(-1)?.kind === 'assistant')
/** The turn has started and nothing has streamed yet. */
const thinking = computed(() => props.session.streaming.value && !props.live)

// The window: every block from `startId` on. Held by id, since blocks are appended as turns end.
const indexOf = (id: string | undefined) => (id === undefined ? -1 : groups.value.findIndex(g => g.id === id))
const newest = () => groups.value[Math.max(0, groups.value.length - WINDOW)]?.id
const restoring = !props.place.end && props.place.anchor ? props.place.anchor : undefined
const startId = ref(restoring && indexOf(restoring.id) >= 0 ? groups.value[Math.min(indexOf(restoring.id), Math.max(0, groups.value.length - WINDOW))]!.id : newest())
const start = computed(() => {
  const i = indexOf(startId.value)
  return i >= 0 ? i : Math.max(0, groups.value.length - WINDOW)
})

type Block = ItemGroup | { id: 'pending' | 'live' | 'thinking', role: 'user' | 'assistant' }
const blocks = computed(() => {
  const out: Block[] = groups.value.slice(start.value)
  if (props.session.pendingPrompt.value) out.push({ id: 'pending', role: 'user' })
  if (props.live && !joins.value) out.push({ id: 'live', role: 'assistant' })
  else if (thinking.value) out.push({ id: 'thinking', role: 'assistant' })
  return out
})

// Scrolling: the transcript opens at its end and holds to it while a reply streams, unless the
// user scrolled up.
const root = useTemplateRef<HTMLElement>('root')
const top = useTemplateRef<HTMLElement>('top')
const scroller = shallowRef<HTMLElement | null>(null)
let stuck = !restoring
/** Until the user first scrolls up, the end is held whatever grows: an opened session keeps
 *  laying out for a while (markdown parses and highlights asynchronously). */
let opening = !restoring
let lastTop = 0
/** A jump to an entry is under way: blocks changing size must not move the view under it. */
let jumping = false
function toEnd() {
  const el = scroller.value
  if (el) scrolledTo(el, el.scrollHeight)
}
/** Where the last scroll this component made left the view: its own scroll events don't move
 *  the anchor (blocks still growing above would take it over and the view would drift). */
let ownTop = -1
function scrolledTo(el: HTMLElement, y: number) {
  el.scrollTop = y
  lastTop = ownTop = el.scrollTop
}

useEventListener(scroller, 'scroll', () => {
  const el = scroller.value!
  if (Math.abs(el.scrollTop - ownTop) < 1) return
  ownTop = -1
  const away = el.scrollHeight - el.scrollTop - el.clientHeight
  // Scrolling up lets go of the end; coming back near it takes hold again.
  if (el.scrollTop < lastTop && away > 1) stuck = opening = false
  else if (away <= 100) stuck = true
  lastTop = el.scrollTop
  noteAnchor(el)
}, { passive: true })

// Blocks change size as they lay out, stream, mount above the view (`extend`), or highlight late.
// At the end, hold the end. Otherwise keep the block being read where it is: WebKit has no CSS
// scroll anchoring. The anchor is the first step in view, noted at every scroll.
let anchor: { el: Element, top: number } | undefined
/** The first block in view and, inside it, the first step in view: a reply can be taller than the
 *  view, and something growing inside it above the step being read must still be compensated. */
function firstInView(el: HTMLElement): { block: HTMLElement, target: HTMLElement } | undefined {
  const blocks = root.value?.querySelectorAll<HTMLElement>(':scope > article')
  if (!blocks?.length) return undefined
  const viewTop = el.getBoundingClientRect().top
  // Blocks are in order: the first whose bottom is below the view's top.
  let lo = 0
  let hi = blocks.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (blocks[mid]!.getBoundingClientRect().bottom > viewTop) hi = mid
    else lo = mid + 1
  }
  const block = blocks[lo]!
  const step = [...block.querySelectorAll<HTMLElement>('.msg')].find(s => s.getBoundingClientRect().bottom > viewTop)
  return { block, target: step ?? block }
}
function noteAnchor(el: HTMLElement) {
  const t = firstInView(el)?.target
  anchor = t && { el: t, top: t.getBoundingClientRect().top }
}
function keepAnchor() {
  const el = scroller.value
  if (!el) return
  if (stuck && (props.live || opening)) return toEnd()
  if (jumping || !anchor?.el.isConnected) return
  const moved = anchor.el.getBoundingClientRect().top - anchor.top
  if (Math.abs(moved) >= 0.5) scrolledTo(el, el.scrollTop + moved)
}
const sizes = new ResizeObserver(keepAnchor)
onBeforeUnmount(() => sizes.disconnect())
const observed = new Set<Element>()
/** Observe the blocks mounted now, and let go of the ones gone. */
function track() {
  for (const a of observed) {
    if (!a.isConnected) {
      sizes.unobserve(a)
      observed.delete(a)
    }
  }
  for (const a of root.value?.children ?? []) {
    if (a.tagName === 'ARTICLE' && !observed.has(a)) {
      observed.add(a)
      sizes.observe(a)
    }
  }
}
watch(blocks, track, { flush: 'post' })

onMounted(() => {
  scroller.value = root.value?.closest<HTMLElement>('.overflow-y-auto') ?? null
  track()
  // Where it was, or the end. Before the first paint, unless the pane isn't laid out yet.
  const land = () => {
    const el = scroller.value
    const a = restoring && ((restoring.step && root.value?.querySelector<HTMLElement>(`#${CSS.escape(restoring.step)}`)) || root.value?.querySelector<HTMLElement>(`article[data-group="${CSS.escape(restoring.id)}"]`))
    if (el && a) {
      scrolledTo(el, el.scrollTop + a.getBoundingClientRect().top - el.getBoundingClientRect().top - restoring.offset)
      return noteAnchor(el)
    }
    stuck = opening = true
    toEnd()
  }
  if (scroller.value?.clientHeight) land()
  else requestAnimationFrame(land)
})

/** Mount older blocks from `index` on, keeping what is in view where it is. */
async function extendTo(index: number) {
  const el = scroller.value
  if (!el || index >= start.value) return
  noteAnchor(el)
  startId.value = groups.value[Math.max(0, index)]?.id
  await nextTick()
  keepAnchor()
}
// The top of the window coming within AHEAD px of the view mounts the next WINDOW blocks. Short
// blocks may leave it in range, so it checks again once those are in.
let extending = false
async function extend() {
  if (extending || start.value === 0) return
  extending = true
  await extendTo(start.value - WINDOW)
  extending = false
  requestAnimationFrame(() => {
    const el = scroller.value
    if (el && top.value && top.value.getBoundingClientRect().bottom > el.getBoundingClientRect().top - AHEAD) void extend()
  })
}
useIntersectionObserver(top, ([e]) => e?.isIntersecting && void extend(), { root: scroller, rootMargin: `${AHEAD}px 0px 0px 0px` })

// Blocks gone (a rewind, another branch) put the window back on the newest. At the end with
// nothing streaming, it shrinks back to them too, so a long session doesn't keep every turn it
// streamed mounted.
watch(groups, (g) => {
  if (indexOf(startId.value) < 0) startId.value = newest()
  else if (stuck && !props.live && start.value < g.length - 2 * WINDOW) {
    startId.value = newest()
    void nextTick(toEnd)
  }
})

// A new prompt moves to the top of the view with room under it for the reply: the last block is
// at least the view's height less the prompt, the header over the list's top (its top padding)
// and the island (UChatMessages' `spacing-offset`).
const ISLAND = 188
const room = ref(0)
watch(thinking, async (on) => {
  const el = scroller.value
  const list = root.value
  if (!on || !el || !list || !props.session.pendingPrompt.value) return
  // The prompt is the block before "Thinking…".
  const prompt = list.lastElementChild?.previousElementSibling?.getBoundingClientRect().height ?? 0
  room.value = Math.max(el.clientHeight - prompt - Number.parseFloat(getComputedStyle(list).paddingTop) - ISLAND, 0)
  await nextTick()
  stuck = true
  el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
}, { flush: 'post' })

// Hidden, the tab unmounts this (SessionTab); note where it was while it is still laid out.
watch(() => props.active, (on) => {
  const el = scroller.value
  if (on || !el) return
  const first = stuck ? undefined : firstInView(el)
  const viewTop = el.getBoundingClientRect().top
  emit('away', first ? { end: false, anchor: { id: first.block.dataset.group ?? '', step: first.target.id || undefined, offset: first.target.getBoundingClientRect().top - viewTop } } : { end: true })
})

// Show in transcript (the sidebar's changed files, the browser's screenshot): mount the block,
// then scroll to it. Blocks it passes may change size on the way (late highlighting), so it
// checks once the scroll has settled.
watch(() => ui.revealRequest.value, async (r) => {
  const el = scroller.value
  if (!r || !props.active || !el) return
  const i = groups.value.findIndex(g => g.steps.some(s => s.entryId === r.entryId))
  if (i < 0) return
  await extendTo(i)
  await nextTick()
  const target = document.getElementById(`entry-${r.entryId}`)
  if (!target) return
  jumping = true
  target.scrollIntoView({ behavior: 'smooth', block: 'center' })
  await new Promise(resolve => setTimeout(resolve, 600))
  const t = target.getBoundingClientRect()
  const v = el.getBoundingClientRect()
  if (Math.abs(t.top + t.height / 2 - (v.top + v.height / 2)) > 48) target.scrollIntoView({ behavior: 'smooth', block: 'center' })
  jumping = false
})
</script>

<template>
  <div
    ref="root"
    role="log"
    :aria-busy="session.streaming.value || undefined"
    class="flex w-full flex-1 flex-col gap-1 [&>article:last-of-type]:min-h-(--room)"
    :style="{ '--room': `${room}px` }"
  >
    <!-- Reaching this mounts older blocks. -->
    <div
      v-if="start > 0"
      ref="top"
      class="h-px"
      aria-hidden="true"
    />
    <!-- The column's side padding is on each block, as UChatMessage had it on its container. -->
    <article
      v-for="b in blocks"
      :key="b.id"
      :data-role="b.role"
      :data-group="'steps' in b ? b.id : undefined"
      class="relative w-full px-[13px]"
      :class="{ 'mt-2': b.role === 'user' }"
    >
      <div
        data-slot="container"
        class="relative flex items-start pb-7"
        :class="{ 'ms-auto max-w-[75%] justify-end': b.role === 'user' }"
      >
        <!-- `w-full` on both sides, as SessionTab passed it to UChatMessages: a user turn's action
             row spans the column's 75%, not just the bubble. -->
        <div class="relative w-full min-w-0 text-pretty wrap-break-word">
          <MessageGroup
            v-if="'steps' in b"
            :session="session"
            :group="b"
            :live="joins && b === groups.at(-1)"
            :cut-from="cutFrom"
            :rewindable="canRewind"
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
