<script setup lang="ts">
// The bar chart under a table of numbers (`OmpTable`): one row of bars per table row, one bar per
// number column, in the drawing series colours (`useSvgPalette`). Drawn in the page, so text and
// colours follow the theme; the table's text goes in as text nodes, never as markup.
import type { Chart } from '~/utils/markdown-visuals'

const props = defineProps<{ chart: Chart }>()
const palette = useSvgPalette()

const WIDTH = 640
const LABEL = 160
const VALUE = 72
const BAR = 22
const GAP = 10
const LEGEND = 28

const fmt = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })
const short = (s: string) => (s.length > 24 ? `${s.slice(0, 23)}…` : s)
const colors = computed(() => [palette.value.c1, palette.value.c2, palette.value.c3, palette.value.c4])

const layout = computed(() => {
  const { labels, series } = props.chart
  const top = series.length > 1 ? LEGEND : 0
  const group = series.length * BAR + GAP
  const max = Math.max(...series.flatMap(s => s.values)) || 1
  const span = WIDTH - LABEL - VALUE
  const rows = labels.map((label, r) => ({
    label,
    y: top + r * group,
    bars: series.map((s, i) => ({ w: Math.max(1, (s.values[r]! / max) * span), y: top + r * group + i * BAR, value: fmt.format(s.values[r]!), color: colors.value[i] })),
  }))
  return { rows, height: top + labels.length * group - GAP }
})
</script>

<template>
  <figure class="chart">
    <svg
      :viewBox="`0 0 ${WIDTH} ${layout.height}`"
      :width="WIDTH"
      :height="layout.height"
      role="img"
      :aria-label="`Bar chart of ${chart.series.map(s => s.name).join(', ')} by ${chart.labels.length} rows`"
    >
      <g
        v-if="chart.series.length > 1"
        class="legend"
      >
        <template
          v-for="(s, i) in chart.series"
          :key="s.name"
        >
          <rect
            :x="LABEL + i * 140"
            y="4"
            width="12"
            height="12"
            rx="3"
            :fill="colors[i]"
          />
          <text
            :x="LABEL + i * 140 + 18"
            y="15"
          >{{ short(s.name) }}</text>
        </template>
      </g>
      <g
        v-for="r in layout.rows"
        :key="r.y"
      >
        <text
          :x="LABEL - 10"
          :y="r.y + (chart.series.length * BAR) / 2 + 4.5"
          text-anchor="end"
        >
          <title>{{ r.label }}</title>{{ short(r.label) }}
        </text>
        <template
          v-for="(b, i) in r.bars"
          :key="i"
        >
          <rect
            :x="LABEL"
            :y="b.y + 2"
            :width="b.w"
            :height="BAR - 4"
            rx="3"
            :fill="b.color"
          />
          <text
            :x="LABEL + b.w + 8"
            :y="b.y + BAR / 2 + 4.5"
            class="num"
          >{{ b.value }}</text>
        </template>
      </g>
    </svg>
  </figure>
</template>

<style scoped>
/* Drawn at its own size, one unit a pixel, and only scaled down in a column narrower than that. */
.chart { margin: -.25em 0 1.5em; }
.chart svg { display: block; max-width: 100%; height: auto; overflow: visible; }
.chart text { fill: var(--ui-text-muted); font-size: 13px; }
.chart .legend text { fill: var(--ui-text); }
</style>
