<script setup lang="ts">
// The conversation: the settled blocks (`groupItems`), a prompt not yet in the entries, and the
// turn streaming now (PERFORMANCE P1). It stands in for Nuxt UI's UChatMessages, which re-rendered
// every message on each streamed frame. The markup is UChatMessage's, which main.css styles
// (Technical aligns your turns by `article[data-role]` and its container).
//
// Only the newest blocks are mounted (P2): scrolling near the top mounts older ones, and a jump
// to an entry (`revealEntry`) mounts its block first. No `content-visibility`: its placeholder
// heights were wrong until a block first rendered, and the view jumped by the difference.
//
// A hidden tab keeps this mounted (its pane is `display: none`): mounting the window again took
// ~150 ms per tab switch in WKWebView. While hidden it renders only the live turn, if any.
import type { Session } from '~/composables/useSession'
import type { ItemGroup } from '~/utils/omp/transcript'
import { groupItems, rewindable } from '~/utils/omp/transcript'
import { bubbleMarkdown } from '~/utils/composer-markdown'

const props = defineProps<{
  session: Session
  /** Something of this turn has streamed in. Only a boolean, so frames don't re-render the list. */
  live: boolean
  /** The first item a pending rewind would drop. */
  cutFrom: number
  /** This tab is the one shown. */
  active: boolean
}>()
const emit = defineEmits<{ rewind: [index: number] }>()
const ui = useUi()
const { settings } = useSettings()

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
const startId = ref(newest())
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

// Scrolling: the transcript opens at its end and holds to it, through streaming, settling and an
// opened session's late layout (markdown parses and highlights asynchronously), until the user
// scrolls up.
const root = useTemplateRef<HTMLElement>('root')
const top = useTemplateRef<HTMLElement>('top')
const scroller = shallowRef<HTMLElement | null>(null)
let stuck = true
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
  if (el.scrollTop < lastTop && away > 1) stuck = false
  else if (away <= 100) stuck = true
  lastTop = el.scrollTop
  noteAnchor(el)
}, { passive: true })

// Blocks change size as they lay out, stream, mount above the view (`extend`), or highlight late.
// At the end, hold the end, whatever is changing and whether or not a step is streaming: between
// steps and as a turn settles, thoughts fold and the live turn becomes a saved message, and
// following only while a step streamed let those put the view back where the user last
// scrolled (QOL1-PATCH1 §3.8). Otherwise keep the block being read where it is: WebKit has no
// CSS scroll anchoring. The anchor is the first step in view, noted at every scroll the user makes.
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
  // Hidden, every block measures 0: nothing to keep (showing the tab restores the place).
  if (!el || !props.active || jumping) return
  if (stuck) return toEnd()
  if (!anchor?.el.isConnected) return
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
  // At the end, before the first paint unless the pane isn't laid out yet.
  if (scroller.value?.clientHeight) toEnd()
  else requestAnimationFrame(toEnd)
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
  if (extending || start.value === 0 || !props.active) return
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

// Hidden, a pane is `display: none`, which can drop its scroller's offset. Note where the view
// was while it is still laid out (before the update hides it), and put it back once shown.
let place: { end: true } | { el: Element, offset: number } | undefined
watch(() => props.active, (on) => {
  const el = scroller.value
  if (on || !el) return
  const t = stuck ? undefined : firstInView(el)?.target
  place = t ? { el: t, offset: t.getBoundingClientRect().top - el.getBoundingClientRect().top } : { end: true }
})
watch(() => props.active, (on) => {
  const el = scroller.value
  const p = place
  if (!on || !el || !p) return
  place = undefined
  if ('end' in p || !p.el.isConnected) {
    stuck = true
    return toEnd()
  }
  scrolledTo(el, el.scrollTop + p.el.getBoundingClientRect().top - el.getBoundingClientRect().top - p.offset)
  noteAnchor(el)
}, { flush: 'post' })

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
          <OmpMarkdown
            v-else-if="b.id === 'pending' && settings.composer.markdown"
            :value="bubbleMarkdown(session.pendingPrompt.value?.text ?? '')"
            class="you ms-auto w-fit max-w-[85%] rounded-[10px] bg-elevated px-3 py-2 text-highlighted *:my-2 *:first:mt-0 *:last:mb-0 [&_p]:whitespace-pre-line"
          />
          <p
            v-else-if="b.id === 'pending'"
            class="you ms-auto w-fit max-w-[85%] rounded-[10px] bg-elevated px-3 py-2 whitespace-pre-wrap text-highlighted"
          >
            {{ session.pendingPrompt.value?.text }}
          </p>
          <LiveTurn
            v-else-if="b.id === 'live'"
            :session="session"
            head
          />
          <ThinkingIndicator
            v-else
            text="Thinking"
            active
          />
        </div>
      </div>
    </article>
  </div>
</template>
