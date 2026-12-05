<script setup lang="ts">
// What a session shows while it starts: a dot-matrix sketch of a conversation (a short message
// from the right, a longer reply from the left) that a bright column sweeps across, and under it
// the three real steps of starting, the current one lit. The sweep runs only while loading; with
// reduced motion the sketch is still and only the steps change.
const props = defineProps<{ stage: 'process' | 'session' | 'tools', resumed: boolean }>()

const COLS = 44
const ROWS = 11
/** Rows of the sketch as [row, from column, to column): the message, then the reply's lines. */
const BARS: [number, number, number][] = [[1, 26, 44], [2, 31, 44], [5, 0, 30], [6, 0, 38], [7, 0, 34], [8, 0, 21], [10, 0, 12]]
const dots = Array.from({ length: COLS * ROWS }, (_, i) => {
  const x = i % COLS
  const y = Math.floor(i / COLS)
  return { x, y, on: BARS.some(([r, a, b]) => r === y && x >= a && x < b) }
})

const STEPS = computed(() => [
  { id: 'process', label: 'Starting omp' },
  { id: 'session', label: props.resumed ? 'Reading the session' : 'Opening a session' },
  { id: 'tools', label: 'Loading tools and commands' },
] as const)
const at = computed(() => STEPS.value.findIndex(s => s.id === props.stage))
</script>

<template>
  <div
    class="loading"
    role="status"
    aria-live="polite"
  >
    <svg
      :viewBox="`0 0 ${COLS * 6} ${ROWS * 6}`"
      class="sketch"
      aria-hidden="true"
    >
      <circle
        v-for="(d, i) in dots"
        :key="i"
        :cx="3 + d.x * 6"
        :cy="3 + d.y * 6"
        r="1.3"
        :class="{ on: d.on }"
        :style="{ animationDelay: `${d.x * 34 + d.y * 12}ms` }"
      />
    </svg>
    <ol class="steps">
      <li
        v-for="(s, i) in STEPS"
        :key="s.id"
        :class="{ done: i < at, now: i === at }"
        :aria-current="i === at ? 'step' : undefined"
      >
        <UIcon
          v-if="i < at"
          name="i-lucide-check"
        />
        <span
          v-else
          class="pip"
        />
        {{ s.label }}
      </li>
    </ol>
  </div>
</template>

<style scoped>
.loading { display: flex; flex: 1; flex-direction: column; align-items: center; justify-content: center; gap: 28px; padding-bottom: 8vh; }
.sketch { width: min(264px, 70%); fill: currentColor; color: var(--ui-text-highlighted); }
/* Every dot is hit by the sweep once per pass, the ones that draw the conversation keep more of
   its light. The delay per dot (by column, a little by row) makes the bright column lean. */
circle { opacity: .1; animation: sweep-off 1.9s var(--ease-out, ease-out) infinite; }
circle.on { opacity: .42; animation-name: sweep-on; }
@keyframes sweep-on { 0%, 100% { opacity: .42; } 6% { opacity: 1; } 34% { opacity: .42; } }
@keyframes sweep-off { 0%, 100% { opacity: .1; } 6% { opacity: .34; } 22% { opacity: .1; } }
.steps { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px 18px; font-family: var(--font-mono); font-size: 12px; color: var(--ui-text-dimmed); }
.steps li { display: inline-flex; align-items: center; gap: 6px; transition: color .2s ease-out; }
.steps li.done { color: var(--ui-text-muted); }
.steps li.now { color: var(--ui-text-highlighted); }
.steps li :deep(svg), .steps li > span.iconify { width: 12px; height: 12px; }
.pip { width: 5px; height: 5px; margin: 0 3.5px; border-radius: 50%; background: currentColor; opacity: .5; transition: opacity .2s ease-out; }
.now .pip { opacity: 1; }
@media (prefers-reduced-motion: reduce) { circle { animation: none; } }
</style>
