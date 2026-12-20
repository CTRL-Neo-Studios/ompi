<script setup lang="ts">
// The conversation: the settled blocks (`groupItems`), a prompt not yet in the entries, and the
// turn streaming now (PERFORMANCE P1). It stands in for Nuxt UI's UChatMessages, which re-rendered
// every message on each streamed frame. The markup is UChatMessage's, which main.css styles
// (Technical aligns your turns by `article[data-role]` and its container).
//
// Only blocks near the view are mounted (P2, W25.1): the newest when a session opens, then a band
// that follows the view, mounting blocks ahead of it a few per frame and letting go of the ones
// far from it. A block let go leaves its measured height in a spacer, so the scrollbar and the
// view stay put; a block never mounted isn't in the document until the top comes near. No
// `content-visibility`: its placeholder heights were guesses until a block first rendered, and
// the view jumped by the difference. A jump to an entry (`revealEntry`) mounts its block first.
//
// A hidden tab keeps this mounted (its pane is `display: none`): mounting the window again took
// ~150 ms per tab switch in WKWebView. While hidden it renders only the live turn, if any.
import type { Session } from '~/composables/useSession'
import type { ItemGroup } from '~/utils/omp/transcript'
import { activePath, earlierItems, groupItems, rewindable } from '~/utils/omp/transcript'
import { reviewSteps } from '~/utils/omp/insights'
import { bubbleMarkdown } from '~/utils/composer-markdown'
import { findMatches, firstFrom, occurrences, promptNear, stepMatch } from '~/utils/find'
import { matchPattern, searchTerms } from '~/utils/search'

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

/** Blocks mounted when a session opens. */
const WINDOW = 30
/** How far beyond the view blocks are mounted ahead of it, in px. */
const AHEAD = 2500
/** How far beyond the view mounted blocks are let go, in px: past AHEAD, so a block near that
 *  edge isn't mounted and let go by turns. */
const FAR = 6000
/** Time spent mounting or letting go of blocks in one frame, in ms: a mount of 30 at once was a
 *  frame of 89–440 ms (plans/W25-performance.md §6.2). */
const BUDGET = 8

// Groups keep their identity across a sync, so the blocks that didn't change don't re-render.
const currentGroups = computed<ItemGroup[]>(prev => groupItems(props.session.items.value, prev))
// Keep history out of session.items: opening it must not revive prompts, work or Continue.
const boundary = computed(() => {
  const first = props.session.items.value[0]
  const entry = first && props.session.tree.value.byId.get(first.entryId)
  return entry?.type === 'reset_boundary' ? entry : undefined
})
const historyOpen = ref(false)
const history = computed(() => historyOpen.value && boundary.value ? earlierItems(props.session.tree.value, boundary.value) : [])
const visibleItems = computed(() => history.value.length ? history.value.concat(props.session.items.value) : props.session.items.value)
const historical = computed(() => new Set(groupItems(history.value)))
const noRewind = new Set<number>()
const groups = computed(() => historical.value.size ? [...historical.value, ...currentGroups.value] : currentGroups.value)
const canRewind = computed(() => rewindable(props.session.tree.value, props.session.items.value))
/** The turn goes on and continues the reply above it, unless a prompt came in between. Between
 *  two steps nothing is live, and it still does: the reply's work stays "Working" and the
 *  "Thinking" line stands in it (plans/W32-work-rows.md §3.1). */
const continues = computed(() => props.session.streaming.value && !props.session.pendingPrompt.value && groups.value.at(-1)?.steps.at(-1)?.kind === 'assistant')
/** The streaming step joins that reply. */
const joins = computed(() => props.live && !props.session.pendingPrompt.value && groups.value.at(-1)?.steps.at(-1)?.kind === 'assistant')
/** The turn has started and nothing of it shows yet. */
const thinking = computed(() => props.session.streaming.value && !props.live && !continues.value)

// The window, held by id since blocks are appended as turns end. Blocks from `loId` on are in
// the document; of those, the band from `startId` to before `endId` is mounted, and the rest stand
// as a spacer above it and one below it.
const indexOf = (id: string | undefined) => (id === undefined ? -1 : groups.value.findIndex(g => g.id === id))
const newest = () => groups.value[Math.max(0, groups.value.length - WINDOW)]?.id
const loId = ref(newest())
const startId = ref(loId.value)
/** The first block let go below the band; none: the band runs to the end. */
const endId = ref<string>()
const start = computed(() => {
  const i = indexOf(startId.value)
  return i >= 0 ? i : Math.max(0, groups.value.length - WINDOW)
})
const lo = computed(() => {
  const i = indexOf(loId.value)
  return i >= 0 ? Math.min(i, start.value) : start.value
})
const end = computed(() => {
  const i = indexOf(endId.value)
  return i > start.value ? i : groups.value.length
})
/** The height of each block let go, its top margin included, by group id: taken from the block
 *  as it left, never guessed. */
const heights = new Map<string, number>()
/** The list's gap between blocks, read once mounted. */
let gap = 0
/** What blocks `from` to before `to` took up: their heights and the gaps between them (the
 *  spacer's own gap stands for the one after the last). */
function spaceOf(from: number, to: number): number {
  let sum = 0
  for (let i = from; i < to; i++) sum += heights.get(groups.value[i]!.id) ?? 0
  return to > from ? sum + (to - from - 1) * gap : 0
}
const above = computed(() => spaceOf(lo.value, start.value))
const below = computed(() => spaceOf(end.value, groups.value.length))

type Block = ItemGroup | { id: 'pending' | 'live' | 'thinking', role: 'user' | 'assistant' }
const blocks = computed(() => {
  const out: Block[] = groups.value.slice(start.value, end.value)
  // The prompt and the turn show at the end of the conversation, once the band reaches it.
  if (end.value < groups.value.length) return out
  if (props.session.pendingPrompt.value) out.push({ id: 'pending', role: 'user' })
  if (props.live && !joins.value) out.push({ id: 'live', role: 'assistant' })
  else if (thinking.value) out.push({ id: 'thinking', role: 'assistant' })
  return out
})

// Scrolling: the transcript opens at its end and holds to it, through streaming, settling and an
// opened session's late layout (markdown parses and highlights asynchronously), until the user
// scrolls up.
const root = useTemplateRef<HTMLElement>('root')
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
  noteInView()
  if (Math.abs(el.scrollTop - ownTop) < 1) return
  ownTop = -1
  const away = el.scrollHeight - el.scrollTop - el.clientHeight
  // Scrolling up lets go of the end; coming back near it takes hold again.
  if (el.scrollTop < lastTop && away > 1) stuck = false
  else if (away <= 100) stuck = true
  lastTop = el.scrollTop
  noteAnchor(el)
  schedule()
}, { passive: true })

// Blocks change size as they lay out, stream, mount above the view (`tend`), or highlight late.
// At the end, hold the end, whatever is changing and whether or not a step is streaming: between
// steps and as a turn settles, thoughts fold and the live turn becomes a saved message, and
// following only while a step streamed let those put the view back where the user last
// scrolled (QOL1-PATCH1 §3.8). Otherwise keep the block being read where it is: WebKit has no
// CSS scroll anchoring. The anchor is the first step in view, noted at every scroll the user makes.
let anchor: { el: Element, top: number } | undefined
/** The first block reaching the reading line. Both articles and prose blocks are in order. */
function firstBelow<T extends Element>(blocks: ArrayLike<T>, viewTop: number): T | undefined {
  if (!blocks.length) return
  let lo = 0
  let hi = blocks.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (blocks[mid]!.getBoundingClientRect().bottom > viewTop) hi = mid
    else lo = mid + 1
  }
  return blocks[lo]
}
function blockInView(viewTop: number) {
  return root.value && firstBelow(root.value.querySelectorAll<HTMLElement>(':scope > article'), viewTop)
}
/** A long answer rewraps when a sidebar opens. Hold the paragraph being read, not the start of the answer. */
function readingTarget(el: HTMLElement) {
  const top = readingLine(el)
  const block = blockInView(top)
  if (!block) return
  for (const step of block.querySelectorAll<HTMLElement>('.msg')) {
    const rect = step.getBoundingClientRect()
    if (rect.bottom <= top) continue
    if (rect.top >= top) return step
    for (const answer of step.querySelectorAll<HTMLElement>(':scope > .answer')) {
      const bounds = answer.getBoundingClientRect()
      if (bounds.top <= top && bounds.bottom > top) return firstBelow(answer.children, top) ?? step
    }
    return step
  }
  return block
}
// Where the view is, for the outline's mark (plans/W29 §3.3): the entry of the block at the
// reading line, just under the header (the scroller's scroll padding), where a jump to an entry
// puts it. Read once a frame while the view moves, its own scrolls too. A prompt not yet saved or
// the turn streaming has none: the mark stays where it was.
const readingLine = (el: HTMLElement) => el.getBoundingClientRect().top + (Number.parseFloat(getComputedStyle(el).scrollPaddingTop) || 0)
const noteGroup = (id: string | undefined) => {
  if (id) ui.inView.value = id.startsWith('ev-') ? id.slice(3) : id
}
let noting = false
function noteInView() {
  if (noting) return
  noting = true
  requestAnimationFrame(() => {
    noting = false
    const el = scroller.value
    noteGroup(el && props.active ? blockInView(readingLine(el))?.dataset.group : undefined)
  })
}
function noteAnchor(el: HTMLElement) {
  const t = readingTarget(el)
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
const sizes = new ResizeObserver(() => {
  if (props.active && promptSpace !== undefined) fitReply()
  keepAnchor()
  schedule()
})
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
  gap = root.value ? Number.parseFloat(getComputedStyle(root.value).rowGap) || 0 : 0
  // The sticky composer can grow after the last article has settled.
  if (root.value?.parentElement) sizes.observe(root.value.parentElement)
  if (scroller.value) sizes.observe(scroller.value)
  track()
  // At the end, before the first paint unless the pane isn't laid out yet.
  if (scroller.value?.clientHeight) toEnd()
  else requestAnimationFrame(toEnd)
  schedule()
  noteInView()
})

/** The blocks of groups mounted now, in order: `groups[start]` first. */
const mounted = () => [...(root.value?.querySelectorAll<HTMLElement>(':scope > article[data-group]') ?? [])]
/** Keep a block's height as it leaves, its top margin included. */
function record(a: HTMLElement) {
  heights.set(a.dataset.group!, a.getBoundingClientRect().height + (Number.parseFloat(getComputedStyle(a).marginTop) || 0))
}
/** Back to the newest blocks, mounted to the end, as when the session opened. */
function reset() {
  loId.value = startId.value = newest()
  endId.value = undefined
}
/** Mount blocks `from` to before `to` alone, the rest in spacers. Every block outside them must be
 *  measured already: `from` and `to` lie inside what is in the document, or `to` is where it
 *  began (`extendTo`). */
function seat(from: number, to: number) {
  for (const a of mounted()) record(a)
  const g = groups.value
  loId.value = g[Math.min(lo.value, from)]?.id
  startId.value = g[from]?.id
  endId.value = g[to]?.id
}
/** Change the window keeping what is in view where it is. */
async function change(el: HTMLElement, apply: () => void): Promise<true> {
  noteAnchor(el)
  // The ids may still be unset (the window is the newest by default): pin them first.
  loId.value = groups.value[lo.value]?.id
  startId.value = groups.value[start.value]?.id
  apply()
  await nextTick()
  keepAnchor()
  return true
}
/** The block of a spacer at `y` (px in the viewport). */
function inSpacer(which: 'above' | 'below', y: number): number | undefined {
  const s = root.value?.querySelector<HTMLElement>(`:scope > [data-spacer="${which}"]`)
  if (!s) return undefined
  const to = which === 'above' ? start.value : groups.value.length
  let i = which === 'above' ? lo.value : end.value
  for (let at = s.getBoundingClientRect().top; i < to - 1; i++) {
    at += (heights.get(groups.value[i]!.id) ?? 0) + gap
    if (at > y) break
  }
  return i
}
/** The bottom of the band stays mounted while a turn is under way: the prompt and the turn show
 *  after it. */
const holdEnd = () => props.live || props.session.streaming.value || !!props.session.pendingPrompt.value
/** One change to the window, if one is due: the band seated where the view is when a jump
 *  left it behind; a block far from the view let go; or a block mounted ahead of the view, above
 *  (from the spacer, or older than any so far) or below. Letting go comes before mounting, so
 *  the band stays its size while the view waits at the top for older blocks. */
function step(el: HTMLElement): Promise<boolean> | false {
  const list = mounted()
  const first = list[0]
  const last = list.at(-1)
  if (!first || !last) return false
  const view = el.getBoundingClientRect()
  const top = first.getBoundingClientRect().top
  const bottom = last.getBoundingClientRect().bottom
  const g = groups.value
  if (bottom < view.top - AHEAD || top > view.bottom + AHEAD) {
    const i = inSpacer(bottom < view.top ? 'below' : 'above', view.top)
    return i !== undefined && change(el, () => seat(i, i + 1))
  }
  if (list.length > 1 && first.getBoundingClientRect().bottom < view.top - FAR) {
    return change(el, () => {
      record(first)
      startId.value = g[start.value + 1]?.id
    })
  }
  if (list.length > 1 && !holdEnd() && last.getBoundingClientRect().top > view.bottom + FAR) {
    return change(el, () => {
      record(last)
      endId.value = g[end.value - 1]?.id
    })
  }
  if (start.value > 0 && top > view.top - AHEAD) {
    const id = g[start.value - 1]!.id
    return change(el, () => {
      if (start.value === lo.value) loId.value = id
      startId.value = id
    })
  }
  if (end.value < g.length && bottom < view.bottom + AHEAD) return change(el, () => (endId.value = g[end.value + 1]?.id))
  return false
}
// Tending the window: once a frame while something is due, one change after another until
// BUDGET ms of the frame are spent.
let tending = false
function schedule() {
  if (tending) return
  tending = true
  requestAnimationFrame(() => void tend())
}
async function tend() {
  const el = scroller.value
  let due = false
  if (el && props.active && !jumping) {
    const t0 = performance.now()
    do due = await step(el)
    while (due && performance.now() - t0 < BUDGET)
  }
  tending = false
  if (due) schedule()
}

/** "Scroll to bottom": hold the end again. Far up, the band is seated on the newest block and the
 *  view goes there at once: a smooth scroll through the spacer would stop where the band first
 *  mounted blocks under it. Near the end, the scroll is smooth as before. */
async function toNewest() {
  const el = scroller.value
  if (!el) return
  stuck = true
  const g = groups.value
  if (end.value < g.length) {
    await change(el, () => seat(g.length - 1, g.length))
    return toEnd()
  }
  el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
}
defineExpose({ toNewest, find: openFind, prompt: toPrompt })

/** Mount the block at `index`, keeping what is in view where it is. A block never mounted is
 *  mounted with every block down to those in the document, which go to the spacer below. */
async function extendTo(index: number) {
  const el = scroller.value
  if (!el || (index >= start.value && index < end.value)) return
  const from = lo.value
  await change(el, () => (index < from ? seat(index, from) : seat(index, index + 1)))
}

// Blocks gone (a rewind, another branch) put the window back on the newest. At the end with
// nothing streaming, it shrinks back to them too, so a long session doesn't keep every turn it
// streamed in the document.
watch(groups, (g) => {
  if (indexOf(startId.value) < 0 || indexOf(loId.value) < 0 || (endId.value !== undefined && indexOf(endId.value) < 0)) reset()
  else if (stuck && !props.live && lo.value < g.length - 2 * WINDOW) {
    reset()
    void nextTick(toEnd)
  }
  schedule()
})

// Leave room under a new prompt for the reply. Queue rows and recovered drafts can grow the
// sticky composer mid-turn; a fixed spacer would scroll both prompt and reply out of view.
let promptSpace: number | undefined
const room = ref(0)
function fitReply() {
  const list = root.value
  const height = scroller.value?.clientHeight
  if (!height || !list?.parentElement || promptSpace === undefined) return
  const footer = list.parentElement.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom
  room.value = Math.max(height - promptSpace - Math.max(188, Math.ceil(footer) + 24), 0)
}
watch(() => boundary.value?.id, () => {
  historyOpen.value = false
  promptSpace = undefined
  room.value = 0
}, { flush: 'sync' })
watch(thinking, async (on) => {
  const el = scroller.value
  const list = root.value
  if (!on || !el || !list || !props.session.pendingPrompt.value) return
  // Sent from far up: the band goes back to the newest blocks, where the prompt shows.
  if (end.value < groups.value.length) {
    reset()
    await nextTick()
  }
  // The prompt is the block before "Thinking…".
  const prompt = list.lastElementChild?.previousElementSibling?.getBoundingClientRect().height ?? 0
  promptSpace = prompt + Number.parseFloat(getComputedStyle(list).paddingTop)
  fitReply()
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
  const t = stuck ? undefined : readingTarget(el)
  place = t ? { el: t, offset: t.getBoundingClientRect().top - el.getBoundingClientRect().top } : { end: true }
})
watch(() => props.active, (on) => {
  noteInView()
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

async function toggleHistory() {
  historyOpen.value = !historyOpen.value
  if (!historyOpen.value) return
  const last = history.value.at(-1)
  if (last) await jumpTo({ entryId: last.entryId })
}

// A hit in the saved file is itself a request to see earlier history.
function revealHistory(entryId: string) {
  const b = boundary.value
  if (!b || historyOpen.value || groupOf(entryId) >= 0) return
  const tree = props.session.tree.value
  if (tree.byId.has(entryId) && activePath(tree, b.parentId).some(e => e.id === entryId)) historyOpen.value = true
}

// A deep result may arrive before the tab mounts or before its older pages have loaded.
watchPostEffect(() => {
  const hit = ui.searchTarget.value
  if (!hit || !props.active || !scroller.value) return
  revealHistory(hit.entryId)
  if (groupOf(hit.entryId) < 0) return
  ui.searchTarget.value = undefined
  void jumpTo(hit, hit.query)
})

function flashMatch(target: HTMLElement, query: string) {
  const pattern = matchPattern(searchTerms(query))
  if (!pattern) return
  const walk = document.createTreeWalker(target, NodeFilter.SHOW_TEXT)
  for (let node = walk.nextNode() as Text | null; node; node = walk.nextNode() as Text | null) {
    const match = pattern.exec(node.data)
    if (!match) continue
    const range = new Range()
    range.setStart(node, match.index)
    range.setEnd(node, match.index + match[0].length)
    const rect = range.getBoundingClientRect()
    if (!rect.height) continue
    const mark = new Highlight(range)
    CSS.highlights.set('search-result', mark)
    const el = scroller.value!
    el.scrollTop += rect.top - el.getBoundingClientRect().top - el.clientHeight / 2
    setTimeout(() => {
      if (CSS.highlights.get('search-result') === mark) CSS.highlights.delete('search-result')
    }, 1800)
    return
  }
  // Rendered Markdown may not contain the literal source.
  target.animate({ backgroundColor: 'var(--ui-bg-accented)' }, 1200)
}

// Show in transcript (the sidebar's changed files, the browser's screenshot, the outline): mount
// the block, then scroll it to the reading line, under the header, where the outline's mark reads
// (§3.3); a step folded into a run of work (W18) has its block gone to. Blocks it passes may change
// size on the way (late highlighting, blocks never mounted before filling in), so it checks once
// the scroll has settled and goes again until the block is there, or the view can't go further;
// the band is tended once it has landed. The outline's Rewind to here asks for the rewind's
// preview as it goes.
watch(ui.revealRequest, r => r && jumpTo(r))
async function jumpTo(r: { entryId: string, action?: string }, search?: string) {
  const el = scroller.value
  if (!props.active || !el) return
  revealHistory(r.entryId)
  const i = groupOf(r.entryId)
  if (i < 0) return
  if (r.action === 'rewind' && !historical.value.has(groups.value[i]!)) emit('rewind', props.session.items.value.findIndex(s => s.entryId === r.entryId))
  await extendTo(i)
  await nextTick()
  const target = entryEl(r.entryId)
  if (!target) return
  jumping = true
  for (let tries = 0; tries < 4; tries++) {
    target.scrollIntoView({ behavior: search ? 'instant' : 'smooth', block: 'start' })
    await new Promise(resolve => setTimeout(resolve, 600))
    const atEnd = el.scrollTop + el.clientHeight >= el.scrollHeight - 1
    if (atEnd || Math.abs(target.getBoundingClientRect().top - readingLine(el)) <= 24) break
  }
  jumping = false
  if (!props.active || !target.isConnected) return
  if (search) flashMatch(target, search)
  // The turn gone to is the one marked, also when the view ends before it reaches the line.
  const group = groups.value[groupOf(r.entryId)]
  if (group) noteGroup(group.id)
  schedule()
}

/** The block of an entry, by index. */
function groupOf(entryId: string): number {
  return groups.value.findIndex(g => g.steps.some(s => s.entryId === entryId))
}
/** An entry in the document: its step, or its block for one shown without a step (an event). */
function entryEl(entryId: string): HTMLElement | undefined {
  const i = groupOf(entryId)
  return root.value?.querySelector<HTMLElement>(`#${CSS.escape(`entry-${entryId}`)}`)
    ?? (i < 0 ? undefined : root.value?.querySelector<HTMLElement>(`:scope > article[data-group="${CSS.escape(groups.value[i]!.id)}"]`) ?? undefined)
}

// Find (⌘F, plans/W42-composer.md §3.10). Matches come from the entries, since most blocks aren't
// in the document; a step mounts the match's block, and the matches mounted are marked with the
// CSS Custom Highlight API, re-marked as the document changes (blocks mounting, markdown
// rendering late, streaming).
const findBar = useTemplateRef<{ focus: () => void }>('findBar')
const finding = ref(false)
const query = ref('')
const current = ref(0)
const matches = computed(() => (finding.value ? findMatches(visibleItems.value, query.value) : []))
watch(() => matches.value.length, (n) => {
  if (current.value >= n) current.value = 0
})
/** Scroll to the current match once marked: `entry` goes to its entry first, while its text may
 *  not be in the document yet. */
let seek: 'entry' | 'match' | false = false
let going = 0

async function openFind() {
  finding.value = true
  await nextTick()
  findBar.value?.focus()
}
function closeFind() {
  finding.value = false
  seek = false
  // Back to the composer: it is this session's, below the transcript in the same panel.
  root.value?.closest('[id^="chat-"]')?.querySelector<HTMLElement>('.composer textarea, .composer [contenteditable="true"]')?.focus()
}
async function goTo(i: number) {
  current.value = i
  const m = matches.value[i]
  seek = m ? 'entry' : false
  if (m) {
    const mine = ++going
    await extendTo(groupOf(m.entryId))
    await nextTick()
    if (mine !== going) return
  }
  remark()
}
function stepFind(dir: 1 | -1) {
  if (matches.value.length) void goTo(stepMatch(current.value, matches.value.length, dir))
}
// A new search starts at the view.
watchDebounced(query, () => {
  void goTo(firstFrom(matches.value, visibleItems.value.findIndex(x => x.entryId === ui.inView.value)))
}, { debounce: 200 })

/** This transcript's marks: the registry is the document's, shared with hidden tabs. */
let marks: [Highlight, Highlight] | undefined
let marking = false
function remark() {
  if (marking) return
  marking = true
  requestAnimationFrame(mark)
}
function mark() {
  marking = false
  if (marks && CSS.highlights.get('find') === marks[0]) {
    CSS.highlights.delete('find')
    CSS.highlights.delete('find-current')
  }
  marks = undefined
  const q = query.value
  if (!finding.value || !props.active || !q || !root.value) return
  const all: Range[] = []
  for (const a of root.value.querySelectorAll(':scope > article')) {
    const walk = document.createTreeWalker(a, NodeFilter.SHOW_TEXT)
    for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
      for (const at of occurrences(n.data, q)) {
        const r = new Range()
        r.setStart(n, at)
        r.setEnd(n, at + q.length)
        all.push(r)
      }
    }
  }
  const m = matches.value[current.value]
  const el = m && entryEl(m.entryId)
  // shortcut: the nth match in the entry's text is taken as its nth in the document, which differs
  // when markdown hides characters or a tool row's text matches too; fine until it misleads.
  const own = el ? all.filter(r => el.contains(r.startContainer)) : []
  const r = m && own[Math.min(m.nth, own.length - 1)]
  marks = [new Highlight(...all), new Highlight(...(r ? [r] : []))]
  marks[1].priority = 1
  CSS.highlights.set('find', marks[0]).set('find-current', marks[1])
  if (seek && r) {
    r.startContainer.parentElement?.scrollIntoView({ block: 'center' })
    seek = false
  }
  else if (seek === 'entry' && el) {
    el.scrollIntoView({ block: 'start' })
    seek = 'match'
  }
}
const changes = new MutationObserver(remark)
watch(() => finding.value && props.active && !!query.value, (on) => {
  changes.disconnect()
  if (on && root.value) changes.observe(root.value, { childList: true, subtree: true, characterData: true })
  remark()
}, { flush: 'post' })
onBeforeUnmount(() => {
  changes.disconnect()
  finding.value = false
  mark()
})

/** ⌥⌘↑ and ⌥⌘↓: to the prompt before or after the entry at the top of the view. */
function toPrompt(dir: 1 | -1) {
  const id = promptNear(visibleItems.value, ui.inView.value, dir)
  if (id) revealEntry(id)
}
</script>

<template>
  <div
    ref="root"
    role="log"
    :aria-busy="session.streaming.value || undefined"
    class="flex w-full flex-1 flex-col gap-1 [&>article:last-of-type]:min-h-(--room)"
    :style="{ '--room': `${room}px` }"
  >
    <!-- Find, over the conversation under the header wherever it is scrolled. -->
    <div
      v-if="finding"
      class="sticky top-[calc(var(--ui-header-height)+0.5rem)] z-10 -mb-1 h-0"
    >
      <FindBar
        ref="findBar"
        v-model="query"
        :count="matches.length"
        :current="current"
        class="absolute top-0 right-[13px]"
        @step="stepFind"
        @close="closeFind"
      />
    </div>
    <!-- Older blocks were never mounted: reaching the top mounts them. -->
    <div
      v-if="lo > 0"
      class="h-px"
      aria-hidden="true"
    />
    <!-- Blocks let go stand as their height. -->
    <div
      v-if="start > lo"
      data-spacer="above"
      class="shrink-0"
      :style="{ height: `${above}px` }"
    />
    <!-- The column's side padding is on each block, as UChatMessage had it on its container. -->
    <article
      v-for="b in blocks"
      :key="b.id"
      :data-role="b.role"
      :data-group="'steps' in b ? b.id : undefined"
      class="relative w-full px-[13px]"
      :class="{ 'mt-4': b.role === 'user' }"
    >
      <p
        v-if="b === blocks[0] && 'steps' in b && historical.has(b)"
        class="mb-1 text-xs text-dimmed"
      >
        Earlier history · outside the active context
      </p>
      <div
        v-if="boundary?.parentId && b === currentGroups[0] && session.tree.value.byId.has(boundary.parentId)"
        class="mb-1 text-center"
      >
        <UButton
          size="xs"
          color="neutral"
          variant="ghost"
          :label="historyOpen ? 'Hide earlier history' : 'Show earlier history'"
          :aria-expanded="historyOpen"
          @click="toggleHistory"
        />
      </div>
      <div
        data-slot="container"
        class="relative flex items-start pb-7"
        :class="{ 'ms-auto max-w-[85%] justify-end': b.role === 'user' }"
      >
        <!-- Keep room for actions even on a short prompt. -->
        <div class="relative w-full min-w-0 text-pretty wrap-break-word">
          <MessageGroup
            v-if="'steps' in b"
            :session="session"
            :group="b"
            :historical="historical.has(b)"
            :review-steps="reviewSteps(historical.has(b) ? history : session.items.value, b)"
            :live="joins && b === groups.at(-1)"
            :going="continues && b === groups.at(-1)"
            :cut-from="historical.has(b) ? Infinity : cutFrom"
            :rewindable="historical.has(b) ? noRewind : canRewind"
            @rewind="emit('rewind', $event)"
          />
          <OmpMarkdown
            v-else-if="b.id === 'pending' && settings.composer.markdown"
            :value="bubbleMarkdown(session.pendingPrompt.value?.text ?? '')"
            class="you ms-auto w-fit max-w-full rounded-[10px] bg-elevated px-3 py-2 text-highlighted *:my-2 *:first:mt-0 *:last:mb-0 [&_p]:whitespace-pre-line"
          />
          <p
            v-else-if="b.id === 'pending'"
            class="you ms-auto w-fit max-w-full rounded-[10px] bg-elevated px-3 py-2 whitespace-pre-wrap text-highlighted"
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
    <div
      v-if="end < groups.length"
      data-spacer="below"
      class="shrink-0"
      :style="{ height: `${below}px` }"
    />
  </div>
</template>

<style>
/* Keep prose at reading width. Tables, code, images and diffs can use the full column. */
[role="log"] :is(.answer, .you) { font-size: 15px; line-height: 1.65; overflow-wrap: anywhere; }
[role="log"] .answer { width: 100%; }
[role="log"] .answer :is(p, ul, ol, blockquote) { max-width: 74ch; margin-block: .75em; line-height: inherit; }
[role="log"] .answer :is(ul, ol) { padding-inline-start: 1.4em; }
[role="log"] .answer li { margin-block: .25em; line-height: inherit; }
[role="log"] :is(.answer, .you) li::marker { color: var(--ui-text-muted); }
[role="log"] .you :is(p, li) { line-height: inherit; }
[role="log"] .answer pre { overflow-x: auto; white-space: pre; font-size: 13px; line-height: 1.6; }
[role="log"] .answer li > :is(p, ul, ol) { margin-block: .25em; }
[role="log"] :is(.answer, .you) :is(h1, h2, h3, h4) {
  margin-block: 1.35em .4em;
  font-weight: 600;
  line-height: 1.35;
  letter-spacing: -.015em;
  border: 0;
  padding: 0;
}
[role="log"] .answer h1 { font-size: 1.4em; }
[role="log"] .answer h2 { font-size: 1.2em; }
[role="log"] .answer h3 { font-size: 1.07em; }
[role="log"] .answer h4, [role="log"] .you :is(h1, h2, h3, h4) { font-size: 1em; }
[role="log"] .answer :is(h1, h2, h3, h4) + :is(p, ul, ol) { margin-top: 0; }
[role="log"] :is(.answer, .you) > :first-child,
[role="log"] .answer.stream-water > :first-child > :first-child { margin-top: 0; }
[role="log"] :is(.answer, .you) > :last-child,
[role="log"] .answer.stream-water > :last-child > :last-child { margin-bottom: 0; }

/* Find's matches (FindBar), the current one stronger. */
::highlight(search-result) { background-color: color-mix(in oklab, var(--ui-primary) 40%, transparent); }
::highlight(find) { background-color: color-mix(in oklab, var(--ui-warning) 30%, transparent); }
::highlight(find-current) { background-color: color-mix(in oklab, var(--ui-warning) 75%, transparent); }
</style>
