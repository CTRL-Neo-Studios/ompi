<script setup lang="ts">
// Thinking effort: a gradient in Minimal, a pixel meter in Digitization, ticks elsewhere.
// The accent marks the slider head. A native range input under it does the work.
const props = defineProps<{ levels: string[], level?: string, disabled?: boolean }>()
const emit = defineEmits<{ change: [level: string] }>()

const TICKS = 24
const index = computed(() => Math.max(0, props.levels.indexOf(props.level ?? '')))
const max = computed(() => Math.max(1, props.levels.length - 1))
const fraction = computed(() => index.value / max.value)
const lit = computed(() => Math.round(fraction.value * TICKS))

/** The mockup's gradient stops by level, spread over however many levels this model has. */
const STOPS = [
  ['#888', '#888', '#888'],
  ['#3d7bff', '#5cc8ff', '#7c5cff'],
  ['#5c6bff', '#a04dff', '#ff3db8'],
  ['#7c5cff', '#ff3db8', '#ff8a3d'],
  ['#ff3db8', '#ff6a3d', '#ffd23d'],
] as const
const stops = computed(() => STOPS[Math.round(fraction.value * (STOPS.length - 1))]!)

function onInput(e: Event) {
  const l = props.levels[Number((e.target as HTMLInputElement).value)]
  if (l && l !== props.level) emit('change', l)
}
</script>

<template>
  <div
    class="think"
    :data-off="level === 'off'"
    :style="{ '--w': `${fraction * 100}%`, '--c1': stops[0], '--c2': stops[1], '--c3': stops[2] }"
  >
    <div class="label">
      <span>Thinking<span class="plain"> · </span></span>
      <b :key="level">{{ level ?? 'default' }}</b>
    </div>
    <div class="track">
      <div class="fill plain" />
      <div
        class="ticks micro"
        aria-hidden="true"
      >
        <i
          v-for="i in TICKS"
          :key="i"
          :class="{ on: i <= lit, head: i === Math.max(1, lit) }"
          :style="{ '--i': i }"
        />
      </div>
      <input
        type="range"
        min="0"
        :max="levels.length - 1"
        step="1"
        :value="index"
        :disabled="disabled || levels.length < 2"
        :aria-valuetext="level ?? 'default'"
        aria-label="Thinking level"
        @input="onInput"
      >
    </div>
  </div>
</template>

<style scoped>
@property --c1 { syntax: '<color>'; inherits: true; initial-value: #888; }
@property --c2 { syntax: '<color>'; inherits: true; initial-value: #888; }
@property --c3 { syntax: '<color>'; inherits: true; initial-value: #888; }
.think { position: relative; margin: 0 8px 8px; }
.track { position: relative; height: 26px; border-radius: 999px; background: var(--ui-bg-elevated); overflow: hidden; }
.fill { position: absolute; inset: 0 auto 0 0; width: var(--w); min-width: 26px; border-radius: 999px; background: linear-gradient(90deg, var(--c1), var(--c2), var(--c3)); transition: width .22s var(--ease-out), --c1 .22s, --c2 .22s, --c3 .22s, opacity .2s; }
.think[data-off="true"] .fill { opacity: .25; }
.label { position: absolute; inset: 0; z-index: 1; display: flex; align-items: center; justify-content: center; pointer-events: none; font-size: 12px; font-weight: 500; white-space: pre; }
.label > * { background: color-mix(in srgb, var(--ui-bg) 70%, transparent); line-height: 18px; }
.label > span { padding-left: 8px; border-radius: 999px 0 0 999px; }
.label > b { padding-right: 8px; border-radius: 0 999px 999px 0; font-weight: 500; animation: bump .18s var(--ease-out); }
@keyframes bump { from { transform: translateY(3px); opacity: 0; } }
input { position: absolute; inset: 0; z-index: 2; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: ew-resize; }
input:disabled { cursor: default; }
.think:has(input:focus-visible) .track { outline: 2px solid var(--ui-border-inverted); outline-offset: 2px; }
.ticks { position: absolute; inset: 0; display: flex; align-items: center; gap: 3px; }
.ticks i { flex: 1; height: 100%; border-radius: 2px; background: var(--ui-bg-accented); transform: scaleY(.3); transition: transform .18s var(--ease-out), background-color .18s; transition-delay: calc(var(--i) * 2ms); }
.ticks i.on { background: var(--ui-text-highlighted); transform: none; }
.ticks i.head { background: var(--ui-primary); }

/* Minimal keeps the label inside the gradient. Other layouts use a separate label row. */
:root[data-preset="minimal"] .micro, :root:not([data-preset="minimal"]) .plain { display: none; }
:root:not([data-preset="minimal"]) .think { margin: 6px 14px 14px; }
:root:not([data-preset="minimal"]) .label { position: static; justify-content: space-between; padding: 0 0 8px; color: var(--ui-text-muted); }
:root:not([data-preset="minimal"]) .label > * { background: none; padding: 0; }
:root:not([data-preset="minimal"]) .label > b { color: var(--ui-text-highlighted); font-family: var(--font-mono); }
:root:not([data-preset="minimal"]) .track { height: 20px; background: none; border-radius: 0; }
:root[data-preset="digitization"] .ticks { gap: 2px; }
:root[data-preset="digitization"] .ticks i { border-radius: 0; transition-timing-function: steps(4); }
:root[data-preset="digitization"] .ticks i.head { transform: none; }
:root[data-preset="digitization"] .ticks i.on:not(.head) {
  background: var(--ui-primary);
  mask: radial-gradient(circle, #000 var(--dot, 1px), transparent 0) center / 4px 4px;
}
:root[data-preset="digitization"] .ticks i:nth-child(n+7) { --dot: 1.4px; }
:root[data-preset="digitization"] .ticks i:nth-child(n+13) { --dot: 1.8px; }
:root[data-preset="digitization"] .ticks i:nth-child(n+19) { --dot: 2.2px; }
@media (prefers-reduced-motion: reduce) { .ticks i, .fill, .label > b { transition: none; animation: none; } }
</style>
