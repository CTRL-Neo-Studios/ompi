<script setup lang="ts">
// Twelve weeks of a project's sessions as dots (QoL1 §3.1, §3.4), from `activityByDay`: seven
// rows (a column per week, oldest on the left) or one row (a dot per week). Brighter for more
// sessions that day. With `animate` it draws in once, left to right; a hidden view that shows
// again replays CSS animations, so lists of strips (Home) don't.
const props = defineProps<{ days: number[], rows: 1 | 7, animate?: boolean }>()

const DAY_MS = 86_400_000
const dateLabel = (daysAgo: number) =>
  new Date(Date.now() - daysAgo * DAY_MS).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

const dots = computed(() => {
  const n = props.days.length
  if (props.rows === 7) {
    return props.days.map((v, i) => ({ v, label: `${dateLabel(n - 1 - i)}: ${v} ${v === 1 ? 'session' : 'sessions'}` }))
  }
  return Array.from({ length: Math.ceil(n / 7) }, (_, w) => {
    const v = props.days.slice(w * 7, w * 7 + 7).reduce((a, b) => a + b, 0)
    return { v, label: `Week of ${dateLabel(n - 1 - w * 7)}: ${v} ${v === 1 ? 'session' : 'sessions'}` }
  })
})
/** 0 to 3: none, one, a few, many. A week holds more than a day, so it needs more for each. */
const level = (v: number) => {
  const k = props.rows === 7 ? 1 : 3
  return v === 0 ? 0 : v <= k ? 1 : v <= 3 * k ? 2 : 3
}
</script>

<template>
  <div
    class="strip"
    :class="[rows === 7 ? 'days' : 'weeks', { animate }]"
    role="img"
    :aria-label="`Sessions over the last ${Math.round(days.length / 7)} weeks: ${days.reduce((a, b) => a + b, 0)}`"
  >
    <i
      v-for="(d, i) in dots"
      :key="i"
      :data-l="level(d.v)"
      :title="d.label"
      :style="{ '--i': rows === 7 ? Math.floor(i / 7) : i }"
    />
  </div>
</template>

<style scoped>
.strip { display: grid; gap: 2px; }
.strip.days { grid-auto-flow: column; grid-template-rows: repeat(7, 6px); grid-auto-columns: 6px; }
.strip.weeks { grid-auto-flow: column; grid-auto-columns: 6px; grid-template-rows: 6px; }
.strip i { border-radius: 50%; background: var(--ui-border-accented); }
.strip.animate i { animation: strip-in .24s var(--ease-out) backwards; animation-delay: calc(var(--i) * 18ms); }
.strip i[data-l="1"] { background: color-mix(in srgb, var(--ui-primary) 40%, transparent); }
.strip i[data-l="2"] { background: color-mix(in srgb, var(--ui-primary) 70%, transparent); }
.strip i[data-l="3"] { background: var(--ui-primary); }
:root[data-preset="minimal"] .strip i:not([data-l="0"]) { background: var(--ui-text-muted); }
@keyframes strip-in { from { opacity: 0; transform: scale(.4); } }
@media (prefers-reduced-motion: reduce) { .strip i { animation: none; } }
</style>
