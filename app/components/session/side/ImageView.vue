<script setup lang="ts">
// An image artifact on the stage (plans/W14-artifacts.md §3.5): fitted to the view at first,
// zoomed with the buttons, a pinch or ⌘-scroll, panned by dragging or scrolling, on a chequered,
// light or dark ground, with its size in pixels. A picture that can't be drawn (an SVG half
// typed) keeps the last one that could.
import { vMenu } from '~/utils/menus'

const props = defineProps<{
  src: string
  alt: string
  /** Drawn from shapes, so fitting may enlarge it; a photo is never shown above its own size by itself. */
  vector?: boolean
}>()

const shown = ref<string>()
const size = ref<{ w: number, h: number }>()
const failed = ref(false)
watch(() => props.src, (src) => {
  const probe = new Image()
  probe.onload = () => {
    if (props.src !== src) return
    shown.value = src
    failed.value = false
    // An SVG with no size of its own reports none: the browser's default box.
    size.value = { w: probe.naturalWidth || 300, h: probe.naturalHeight || 150 }
  }
  probe.onerror = () => {
    if (props.src === src) failed.value = true
  }
  probe.src = src
}, { immediate: true })

const GROUNDS = [
  { value: 'checks', label: 'Chequered ground', icon: 'i-lucide-grid-2x2' },
  { value: 'light', label: 'Light ground', icon: 'i-lucide-sun' },
  { value: 'dark', label: 'Dark ground', icon: 'i-lucide-moon' },
] as const
const ground = useLocalStorage<(typeof GROUNDS)[number]['value']>('ompi:image-ground', 'checks')

const box = useTemplateRef<HTMLElement>('box')
const { width, height } = useElementSize(box)
/** The room left around a fitted picture. */
const PAD = 32
const MIN = 0.05
const MAX = 32
const clamp = (z: number) => Math.max(MIN, Math.min(MAX, z))
const fit = computed(() => {
  const s = size.value
  if (!s || !width.value || !height.value) return 1
  return clamp(Math.min(props.vector ? MAX : 1, (width.value - PAD) / s.w, (height.value - PAD) / s.h))
})
/** The zoom the user chose; none while the picture is fitted. */
const chosen = ref<number>()
const zoom = computed(() => chosen.value ?? fit.value)
// ponytail: zooming keeps the middle of the view where it is, not the point under the pointer;
// anchor on the pointer if pinching feels off.
function zoomTo(z: number): void {
  const el = box.value
  const ratio = clamp(z) / zoom.value
  chosen.value = clamp(z)
  if (!el) return
  const cx = el.scrollLeft + el.clientWidth / 2
  const cy = el.scrollTop + el.clientHeight / 2
  void nextTick(() => {
    el.scrollLeft = cx * ratio - el.clientWidth / 2
    el.scrollTop = cy * ratio - el.clientHeight / 2
  })
}
/** A pinch on a trackpad arrives as a wheel with Ctrl held, as ⌘-scroll does with ⌘. */
function onWheel(e: WheelEvent): void {
  if (!e.ctrlKey && !e.metaKey) return
  e.preventDefault()
  zoomTo(zoom.value * Math.exp(-e.deltaY * 0.01))
}
function startPan(e: PointerEvent): void {
  const el = box.value
  if (!el || e.button !== 0) return
  el.setPointerCapture(e.pointerId)
  const from = { x: e.clientX + el.scrollLeft, y: e.clientY + el.scrollTop }
  const move = (m: PointerEvent) => {
    el.scrollLeft = from.x - m.clientX
    el.scrollTop = from.y - m.clientY
  }
  el.addEventListener('pointermove', move)
  el.addEventListener('pointerup', () => el.removeEventListener('pointermove', move), { once: true })
}
const menu = () => [
  [
    { label: 'Zoom in', icon: 'i-lucide-plus', disabled: zoom.value >= MAX, onSelect: () => zoomTo(zoom.value * 1.25) },
    { label: 'Zoom out', icon: 'i-lucide-minus', disabled: zoom.value <= MIN, onSelect: () => zoomTo(zoom.value / 1.25) },
    { label: 'Show at its own size', onSelect: () => zoomTo(1) },
    { label: 'Fit', onSelect: () => (chosen.value = undefined) },
  ],
  GROUNDS.map(g => ({ label: g.label, icon: g.icon, onSelect: () => (ground.value = g.value) })),
]
</script>

<template>
  <div class="flex min-h-0 min-w-0 flex-col gap-1.5">
    <div
      ref="box"
      v-menu="menu"
      class="view"
      :class="ground"
      @wheel="onWheel"
      @pointerdown="startPan"
    >
      <div class="inner">
        <img
          v-if="shown && size"
          :src="shown"
          :alt="alt"
          draggable="false"
          :class="{ pixels: !vector && zoom >= 2 }"
          :style="{ width: `${size.w * zoom}px`, height: `${size.h * zoom}px` }"
        >
        <p
          v-else-if="failed"
          class="rounded-md bg-default px-3 py-2 text-sm text-muted"
        >
          This picture can't be drawn.
        </p>
      </div>
    </div>
    <div class="flex flex-wrap items-center gap-1 text-xs text-muted">
      <UButton
        icon="i-lucide-minus"
        size="xs"
        variant="ghost"
        color="neutral"
        aria-label="Zoom out"
        :disabled="zoom <= MIN"
        @click="zoomTo(zoom / 1.25)"
      />
      <button
        type="button"
        class="num w-11 rounded-sm text-center hover:text-highlighted"
        title="Show at its own size"
        :aria-label="`Zoom ${Math.round(zoom * 100)}%. Show at its own size`"
        @click="zoomTo(1)"
      >
        {{ Math.round(zoom * 100) }}%
      </button>
      <UButton
        icon="i-lucide-plus"
        size="xs"
        variant="ghost"
        color="neutral"
        aria-label="Zoom in"
        :disabled="zoom >= MAX"
        @click="zoomTo(zoom * 1.25)"
      />
      <UButton
        label="Fit"
        size="xs"
        color="neutral"
        :variant="chosen === undefined ? 'soft' : 'ghost'"
        :aria-pressed="chosen === undefined"
        @click="chosen = undefined"
      />
      <span
        class="mx-1 h-4 w-px bg-accented"
        aria-hidden="true"
      />
      <UButton
        v-for="g in GROUNDS"
        :key="g.value"
        :icon="g.icon"
        size="xs"
        color="neutral"
        :variant="ground === g.value ? 'soft' : 'ghost'"
        :aria-label="g.label"
        :title="g.label"
        :aria-pressed="ground === g.value"
        @click="ground = g.value"
      />
      <span
        v-if="failed && shown"
        class="ml-2 text-warning"
      >Can't draw it as typed: this is the last picture that could be.</span>
      <span
        v-if="size"
        class="num ml-auto"
      >{{ size.w.toLocaleString() }} × {{ size.h.toLocaleString() }} px</span>
    </div>
  </div>
</template>

<style scoped>
.view { flex: 1; min-height: 0; overflow: auto; border-radius: 8px; cursor: grab; }
.view:active { cursor: grabbing; }
.inner { display: grid; place-items: center; width: max-content; min-width: 100%; height: max-content; min-height: 100%; padding: 16px; }
/* Sized in pixels from its own size and the zoom, so the app's `max-width: 100%` must not hold it. */
.view img { display: block; max-width: none; user-select: none; }
/* A photo enlarged shows its pixels as they are, not blurred. */
.view img.pixels { image-rendering: pixelated; }
.checks { background: repeating-conic-gradient(#e7e7e7 0% 25%, #fff 0% 50%) 0 0 / 16px 16px; }
.light { background: #fff; }
.dark { background: #111; }
</style>
