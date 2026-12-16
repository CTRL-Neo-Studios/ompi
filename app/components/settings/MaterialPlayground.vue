<script setup lang="ts">
import { MATERIALS, SOURCES, lightField, materialMask } from '~/utils/materials'
import type { Pattern } from '~/utils/materials'
import { BUILT_IN, COLOUR_FIELDS, accentColour } from '~/utils/palettes'
import type { ColourKey } from '~/utils/palettes'

const { settings, night } = useSettings()
const palettes = usePalettes()
const colors = COLOUR_FIELDS.map(f => ({ value: f.key, label: f.label }))
const choices = computed(() => [{ label: 'Current', value: 'current' }, ...palettes.all.value.map(p => ({ label: p.name, value: p.id }))])
const sources = [...SOURCES]
const families = MATERIALS.map(m => ({ name: m.name, items: [...m.patterns] as Pattern[] }))
const controls = [
  { key: 'scale', label: 'Scale', unit: ' px', min: 1, max: 6, step: 1 },
  { key: 'density', label: 'Density', unit: '%', min: 0, max: 100, step: 1 },
  { key: 'duration', label: 'Duration', unit: ' ms', min: 100, max: 1600, step: 50 },
] as const
function defaults() {
  return {
    source: SOURCES[0] as typeof SOURCES[number], scale: 2, density: 50, duration: 600,
    palette: 'current', ink: 'accent' as ColourKey, paper: 'panel' as ColourKey,
    patterns: families.map(m => m.items[0]!),
  }
}
const demo = reactive(defaults())
const palette = computed(() => {
  const a = settings.value.appearance
  const id = demo.palette === 'current' ? (night.value ? a.night : a.day) : demo.palette
  return palettes.find(id) ?? BUILT_IN[night.value ? 1 : 0]!
})
function color(key: ColourKey) {
  if (key !== 'accent') return palette.value.colors[key]
  const accent = settings.value.appearance.accent
  return accentColour(palette.value, demo.palette !== 'current' || accent === 'palette' ? undefined : accent)
}
function swap() {
  const ink = demo.ink
  demo.ink = demo.paper
  demo.paper = ink
}

const grid = useTemplateRef('grid')
const visible = useElementVisibility(grid)
const visibility = useDocumentVisibility()
const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
const width = ref(0)
const height = ref(0)
useResizeObserver(grid, () => {
  const canvas = grid.value?.querySelector('canvas')
  width.value = canvas?.clientWidth ?? 0
  height.value = canvas?.clientHeight ?? 0
})

// One low-resolution field for all six samples. Diffuse once per change, not per frame.
const field = computed(() => {
  if (!visible.value || visibility.value !== 'visible' || !width.value || !height.value) return
  const w = Math.ceil(width.value / demo.scale)
  const h = Math.ceil(height.value / demo.scale)
  return { w, h, light: lightField(w, h, demo.source, demo.density / 100) }
})
const masks = families.map((_, i) => computed(() => field.value && materialMask(demo.patterns[i]!, field.value.light, field.value.w)))
const samples: { ctx: CanvasRenderingContext2D, image: ImageData, mask: Uint8Array }[] = []

function draw(progress: number) {
  const ink = color(demo.ink)
  const threshold = Math.round(progress * 255)
  for (const { ctx, mask, image } of samples) {
    const pixels = image.data
    for (let i = 0; i < mask.length; i++) pixels[4 * i + 3] = mask[i] && mask[i]! <= threshold ? 255 : 0
    ctx.putImageData(image, 0, 0)
    ctx.globalCompositeOperation = 'source-in'
    ctx.fillStyle = ink
    ctx.fillRect(0, 0, image.width, image.height)
  }
}

let frame = 0
function stop() {
  cancelAnimationFrame(frame)
  frame = 0
}
function replay() {
  stop()
  const start = performance.now()
  const tick = (now: number) => {
    const progress = Math.min(1, (now - start) / demo.duration)
    draw(progress)
    if (progress < 1) frame = requestAnimationFrame(tick)
  }
  tick(start)
}
watch([...masks, () => color(demo.ink), () => color(demo.paper), () => demo.duration, reduced], () => {
  stop()
  if (!field.value) return
  const { w, h } = field.value
  grid.value?.querySelectorAll('canvas').forEach((canvas, i) => {
    const mask = masks[i]!.value!
    const sample = samples[i]
    if (sample && sample.image.width === w && sample.image.height === h) sample.mask = mask
    else {
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')!
      samples[i] = { ctx, mask, image: ctx.createImageData(w, h) }
    }
  })
  draw(1)
}, { flush: 'post' })
onBeforeUnmount(stop)
</script>

<template>
  <SettingsSection
    title="Material playground"
    description="Compare the same light across six patterns. Changes stay here."
  >
    <template #actions>
      <UButton
        label="Reset"
        icon="i-lucide-rotate-ccw"
        variant="ghost"
        color="neutral"
        size="sm"
        @click="Object.assign(demo, defaults())"
      />
    </template>
    <div class="lab">
      <div class="controls rounded-xl bg-muted p-3">
        <div class="pairs">
          <UFormField
            label="Source"
            size="xs"
          >
            <USelect
              v-model="demo.source"
              :items="sources"
              aria-label="Source"
              class="w-full"
            />
          </UFormField>
          <UFormField
            label="Palette"
            size="xs"
          >
            <USelect
              v-model="demo.palette"
              :items="choices"
              aria-label="Preview palette"
              class="w-full"
            />
          </UFormField>
          <div class="flex min-w-0 items-end gap-1">
            <UFormField
              v-for="key in (['ink', 'paper'] as const)"
              :key="key"
              :label="key === 'ink' ? 'Ink' : 'Paper'"
              size="xs"
              class="min-w-0 flex-1"
            >
              <USelect
                v-model="demo[key]"
                :items="colors"
                :aria-label="key === 'ink' ? 'Ink' : 'Paper'"
                class="w-full"
              >
                <template #leading>
                  <span
                    class="size-2.5 rounded-full ring ring-default"
                    :style="{ background: color(demo[key]) }"
                  />
                </template>
              </USelect>
            </UFormField>
            <UButton
              icon="i-lucide-arrow-left-right"
              color="neutral"
              variant="ghost"
              size="xs"
              aria-label="Swap ink and paper"
              title="Swap ink and paper"
              @click="swap"
            />
          </div>
        </div>
        <div class="sliders">
          <UFormField
            v-for="c in controls"
            :key="c.key"
            :label="c.label"
            :hint="`${demo[c.key]}${c.unit}`"
            size="xs"
          >
            <USlider
              v-model="demo[c.key]"
              :min="c.min"
              :max="c.max"
              :step="c.step"
              :aria-label="c.label"
              :aria-valuetext="`${demo[c.key]}${c.unit}`"
              :disabled="reduced && c.key === 'duration'"
              class="my-2.5"
            />
          </UFormField>
        </div>
      </div>
      <div class="mt-3 flex items-center gap-2">
        <span class="min-w-0 flex-1 truncate text-xs text-muted">{{ palette.name }} · {{ reduced ? 'Reduced motion' : 'One-shot reveal' }}</span>
        <UButton
          icon="i-lucide-play"
          label="Replay"
          color="neutral"
          variant="soft"
          size="xs"
          :disabled="reduced"
          @click="replay"
        />
      </div>
      <p
        v-if="color(demo.ink) === color(demo.paper)"
        class="mt-1 text-xs text-warning"
        role="status"
      >
        Ink and paper are the same colour.
      </p>
      <div
        ref="grid"
        class="specimens"
      >
        <figure
          v-for="(family, i) in families"
          :key="family.name"
          class="min-w-0"
        >
          <figcaption class="flex min-h-8 items-center justify-between gap-1 text-xs font-medium">
            {{ family.name }}
            <USelect
              v-if="family.items.length > 1"
              v-model="demo.patterns[i]"
              :aria-label="`${family.name} pattern`"
              :items="family.items"
              size="xs"
              variant="ghost"
              class="max-w-1/2 text-muted"
            />
            <span
              v-else
              class="font-normal text-muted"
            >{{ family.items[0] }}</span>
          </figcaption>
          <canvas
            class="block h-26 w-full rounded-lg ring ring-default"
            :style="{ background: color(demo.paper) }"
            role="img"
            :aria-label="`${demo.source} in ${family.name}, ${demo.patterns[i]}`"
          />
        </figure>
      </div>
    </div>
  </SettingsSection>
</template>

<style scoped>
.lab { container-type: inline-size; }
.pairs, .sliders, .specimens { display: grid; gap: 10px; }
.pairs { grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr) minmax(0, 2.6fr); }
.sliders { margin-top: 14px; gap: 22px; grid-template-columns: repeat(3, minmax(0, 1fr)); }
.specimens { grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: 16px; }
canvas { image-rendering: pixelated; }
@container (width < 560px) {
  .pairs { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .pairs > :last-child { grid-column: 1 / -1; }
  .sliders { gap: 12px; }
}
@container (width < 460px) {
  .sliders, .specimens { grid-template-columns: minmax(0, 1fr); gap: 4px; }
}
</style>
