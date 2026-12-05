<script setup lang="ts">
// A blur that grows toward one edge (UI-POLISH B3), after motion-primitives' ProgressiveBlur:
// `layers` stacked panes, each blurring a little more than the one before and masked to its own
// band, so the blur rises in small steps instead of ending in a visible line. A tint in the panel's
// colour runs the same way, so text under the strongest blur fades out rather than smears.
// Place it in a positioned box; it fills it and takes no clicks.
const props = withDefaults(defineProps<{
  /** The edge where the blur is strongest. */
  edge?: 'top' | 'bottom'
  layers?: number
  /** Blur added per layer, in px: the strongest layer blurs `(layers - 1) × step`. */
  step?: number
  /** How far the tint covers before it fades, as a fraction of the height. */
  tint?: number
}>(), { edge: 'top', layers: 8, step: 1.5, tint: 0.45 })

// The gradient runs from the weak edge to the strong one.
const angle = computed(() => (props.edge === 'top' ? 0 : 180))
const bands = computed(() => {
  const n = Math.max(props.layers, 2)
  const seg = 1 / (n + 1)
  return Array.from({ length: n }, (_, i) => {
    const stops = [i, i + 1, i + 2, i + 3].map((k, j) => `#000${j === 1 || j === 2 ? 'f' : '0'} ${Math.min(k * seg, 1) * 100}%`)
    const mask = `linear-gradient(${angle.value}deg, ${stops.join(', ')})`
    const blur = `blur(${i * props.step}px)`
    return { maskImage: mask, WebkitMaskImage: mask, backdropFilter: blur, WebkitBackdropFilter: blur }
  })
})
const tintStyle = computed(() => ({
  background: `linear-gradient(${angle.value + 180}deg, var(--blur-tint) 0%, color-mix(in srgb, var(--blur-tint) 70%, transparent) ${props.tint * 55}%, transparent ${props.tint * 100}%)`,
}))
</script>

<template>
  <div
    class="pointer-events-none absolute inset-0"
    aria-hidden="true"
  >
    <div
      v-for="(s, i) in bands"
      :key="i"
      class="absolute inset-0"
      :style="s"
    />
    <div
      class="absolute inset-0"
      :style="tintStyle"
    />
  </div>
</template>
