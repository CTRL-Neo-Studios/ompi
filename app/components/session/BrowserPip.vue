<script setup lang="ts">
// omp's page, live, in a small window over the conversation (plans/W34-browser-pip.md §3.1): it
// comes when omp opens or acts in a page during a turn and folds away when the turn ends (Live,
// W34.D2). The page is the real one: the user scrolls, clicks and types in it (W34.D4). Dragged
// anywhere over the conversation, it snaps to a corner; its corner and size are kept for the app.
// Enlarged, it fills the conversation, and stays after the turn until it is made small or closed.
import { openUrl } from '@tauri-apps/plugin-opener'
import type { Session } from '~/composables/useSession'
import { copyItem } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'

const props = defineProps<{ session: Session, active: boolean }>()
const live = useLivePages()
const { settings } = useSettings()
const report = useReport()

/** When this turn began: only a page omp opened or acted in since then brings the window. */
const turn = ref(0)
/** Hide keeps it away for the rest of the turn. */
const hidden = ref(false)
const big = ref(false)
/** A page picked for this turn; otherwise follow the one omp acted in last. */
const picked = ref<number>()
watch(() => props.session.streaming.value, (on, was) => {
  if (!on) return
  // Mounted mid-turn (a reload, a tab shown again): any page omp acted in counts.
  turn.value = was === undefined ? 0 : Date.now()
  hidden.value = false
  picked.value = undefined
}, { immediate: true })

const pages = computed(() => live.of(props.session.handle.value))
const page = computed(() => pages.value.find(p => p.block === picked.value) ?? pages.value[0])
const shown = computed(() => {
  if (!props.active || !settings.value.browser.live) return false
  const p = page.value
  if (!p || live.heldBy(p.block) === 'side') return false
  return big.value || (props.session.streaming.value && !hidden.value && p.acted >= turn.value)
})
// Its page closed, or shown in the sidebar: the next one starts small.
watch(() => !page.value || live.heldBy(page.value.block) === 'side', gone => gone && (big.value = false))
// The dot has one deadline per action, not a clock per mounted conversation.
const acting = ref(false)
watchEffect((cleanup) => {
  const remaining = shown.value ? page.value!.acted + 1500 - Date.now() : 0
  acting.value = remaining > 0
  if (remaining > 0) {
    const timer = setTimeout(() => (acting.value = false), remaining)
    cleanup(() => clearTimeout(timer))
  }
})
/** The user acted in the page after omp did: omp sees it as they leave it. */
const using = computed(() => !!page.value && page.value.used > page.value.acted)
const site = computed(() => {
  try {
    return new URL(page.value?.url ?? '').host
  }
  catch {
    return ''
  }
})

const menu = computed<MenuItems>(() => {
  const p = page.value
  if (!p) return []
  const others = pages.value.filter(o => o.block !== p.block).map(o => ({ label: o.title || o.url || 'Blank page', icon: 'i-lucide-globe', onSelect: () => (picked.value = o.block) }))
  const url = p.url.startsWith('http') ? p.url : ''
  return [
    ...others.length ? [others] : [],
    [{ label: 'Open in the sidebar', icon: 'i-lucide-panel-right', onSelect: () => openView('browser', `#${p.block}`) }],
    ...url ? [[{ label: 'Open in your browser', icon: 'i-lucide-external-link', onSelect: () => void openUrl(url).catch(report('open the page')) }, copyItem('Copy address', url)]] : [],
  ]
})

type Corner = 'tl' | 'tr' | 'bl' | 'br'
const spot = useLocalStorage<{ corner: Corner, w: number, h: number }>('ompi:browser-pip', { corner: 'br', w: 320, h: 240 })
const MIN = { w: 240, h: 180 }
const GAP = 12

/** The part of the conversation it may sit in: under the header, above the composer (the
 *  island it is mounted in). */
const root = ref<HTMLElement>()
const area = ref({ left: 0, top: 0, right: 0, bottom: 0 })
const panelEl = () => root.value?.closest<HTMLElement>('[data-slot="root"][id*="-panel-"]') ?? undefined
const islandEl = () => root.value?.closest<HTMLElement>('.island') ?? undefined
function measure(): void {
  if (!shown.value) return
  const panel = panelEl()
  const island = islandEl()
  if (!panel || !island) return
  const p = panel.getBoundingClientRect()
  const v = getComputedStyle(panel).getPropertyValue('--ui-header-height').trim()
  const header = v.endsWith('rem') ? Number.parseFloat(v) * Number.parseFloat(getComputedStyle(document.documentElement).fontSize) : Number.parseFloat(v) || 64
  // Above the live line as well as the composer: the island's sticky wrapper holds both.
  area.value = { left: p.left + GAP, top: p.top + header + GAP, right: p.right - GAP, bottom: (island.parentElement ?? island).getBoundingClientRect().top - GAP }
}
useResizeObserver(panelEl, measure)
useResizeObserver(() => islandEl()?.parentElement ?? undefined, measure)
useEventListener(window, 'resize', measure)

const size = computed(() => {
  const a = area.value
  if (big.value) return { w: a.right - a.left, h: a.bottom - a.top }
  return {
    w: Math.max(MIN.w, Math.min(spot.value.w, (a.right - a.left) * 0.8)),
    h: Math.max(MIN.h, Math.min(spot.value.h, (a.bottom - a.top) * 0.9)),
  }
})
const drag = ref<{ x: number, y: number }>()
watch(shown, (on) => {
  if (on) measure()
  else drag.value = undefined
}, { flush: 'post' })
const at = computed(() => {
  if (drag.value) return drag.value
  const a = area.value
  if (big.value) return { x: a.left, y: a.top }
  const c = spot.value.corner
  return { x: c.endsWith('r') ? a.right - size.value.w : a.left, y: c.startsWith('b') ? a.bottom - size.value.h : a.top }
})

/** Moving: the window follows the pointer, then snaps to the nearest corner. */
function move(e: PointerEvent): void {
  if (big.value || (e.target as HTMLElement).closest('button')) return
  const head = e.currentTarget as HTMLElement
  head.setPointerCapture(e.pointerId)
  const from = { x: e.clientX - at.value.x, y: e.clientY - at.value.y }
  const onMove = (m: PointerEvent) => (drag.value = { x: m.clientX - from.x, y: m.clientY - from.y })
  const onUp = () => {
    head.removeEventListener('pointermove', onMove)
    const d = drag.value
    if (d) {
      const a = area.value
      const right = d.x + size.value.w / 2 > (a.left + a.right) / 2
      const bottom = d.y + size.value.h / 2 > (a.top + a.bottom) / 2
      spot.value = { ...spot.value, corner: `${bottom ? 'b' : 't'}${right ? 'r' : 'l'}` }
    }
    drag.value = undefined
  }
  head.addEventListener('pointermove', onMove)
  head.addEventListener('pointerup', onUp, { once: true })
}

/** Resizing from the handle on the side facing the conversation; the snapped corner stays put. */
function resize(e: PointerEvent): void {
  const grip = e.currentTarget as HTMLElement
  grip.setPointerCapture(e.pointerId)
  const c = spot.value.corner
  const start = { x: e.clientX, y: e.clientY, ...size.value }
  const onMove = (m: PointerEvent) => {
    const dx = (m.clientX - start.x) * (c.endsWith('r') ? -1 : 1)
    const dy = (m.clientY - start.y) * (c.startsWith('b') ? -1 : 1)
    spot.value = { ...spot.value, w: Math.round(start.w + dx), h: Math.round(start.h + dy) }
  }
  grip.addEventListener('pointermove', onMove)
  grip.addEventListener('pointerup', () => grip.removeEventListener('pointermove', onMove), { once: true })
}

function close(): void {
  hidden.value = true
  big.value = false
}
</script>

<template>
  <div
    v-if="shown"
    ref="root"
    class="contents"
  >
    <section
      v-if="page && area.right"
      class="pip layer"
      :class="{ big }"
      :style="{ left: `${at.x}px`, top: `${at.y}px`, width: `${size.w}px`, height: `${size.h}px` }"
      :aria-label="`omp's browser: ${page.title || site || 'a page'}`"
    >
      <header
        class="head"
        @pointerdown="move"
      >
        <span
          v-if="!big"
          class="grip"
          :class="spot.corner"
          title="Resize"
          aria-hidden="true"
          @pointerdown.stop="resize"
        />
        <span
          class="dot"
          :class="{ on: acting }"
          :title="acting ? 'omp is acting in the page' : undefined"
        />
        <span class="min-w-0 flex-1 truncate">
          <b class="font-medium text-highlighted">{{ page.title || 'Blank page' }}</b>
          <span
            v-if="site"
            class="text-dimmed"
          > · {{ site }}</span>
        </span>
        <UButton
          :icon="big ? 'i-lucide-minimize-2' : 'i-lucide-maximize-2'"
          size="xs"
          color="neutral"
          variant="ghost"
          :aria-label="big ? 'Make it small again' : 'Enlarge over the conversation'"
          :title="big ? 'Make it small again' : 'Enlarge over the conversation'"
          @click="big = !big"
        />
        <UButton
          icon="i-lucide-minus"
          size="xs"
          color="neutral"
          variant="ghost"
          :aria-label="session.streaming.value ? 'Hide for this turn' : 'Hide'"
          :title="session.streaming.value ? 'Hide for this turn' : 'Hide'"
          @click="close"
        />
        <UDropdownMenu :items="menu">
          <UButton
            icon="i-lucide-ellipsis"
            size="xs"
            color="neutral"
            variant="ghost"
            aria-label="More"
          />
        </UDropdownMenu>
      </header>
      <p
        v-if="using"
        class="using"
      >
        You're using the page; omp sees it as you leave it.
      </p>
      <LivePage
        :block="page.block"
        :on="shown"
        by="pip"
        class="min-h-0 flex-1"
      />
    </section>
  </div>
</template>

<style scoped>
.pip { position: fixed; z-index: 20; display: flex; flex-direction: column; overflow: hidden; border: 1px solid var(--ui-border); border-radius: 10px; background: var(--ui-bg); box-shadow: var(--float-shadow); animation: pip-in .16s var(--ease-out); }
.head { position: relative; display: flex; align-items: center; gap: 6px; height: 32px; padding: 0 4px 0 10px; font-size: 12.5px; cursor: grab; user-select: none; }
.head:active { cursor: grabbing; }
.big .head { cursor: default; }
.dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--ui-text-dimmed); transition: background .2s ease-out; }
.dot.on { background: var(--ui-primary); }
.grip { position: absolute; top: 0; width: 12px; height: 12px; }
.grip.br, .grip.tr { left: 0; cursor: nwse-resize; }
.grip.bl, .grip.tl { right: 0; cursor: nesw-resize; }
.grip.tr { cursor: nesw-resize; }
.grip.tl { cursor: nwse-resize; }
.using { padding: 4px 10px; font-size: 12px; color: var(--ui-text-muted); border-top: 1px solid var(--ui-border); }
@keyframes pip-in { from { opacity: 0; transform: translateY(4px); } }
@media (prefers-reduced-motion: reduce) { .pip { animation: none; } }
</style>
