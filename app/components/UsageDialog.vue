<script setup lang="ts">
// Usage (UI-OVERHAUL §7): every signed-in account's quota windows (`omp usage --json`) and a
// year of history from omp's own `stats.db` (`omp_history`). Overview: the tightest quota, the
// past year, the last 30 days with a sparkline, the busiest day, quota bars and a year of
// activity. By model: the last 30 days per model. Charts draw once on open; hovering a bar or a
// day reads out that one value. When every model was free (local models), requests stand in
// for spend.
import { errorText } from '~/utils/background'
import { host } from '~/utils/omp/host'
import { fit } from '~/utils/omp/fit'
import { History, UsageReport, heatmap, historyRange, modelShares, quotaWindows, usageSummary } from '~/utils/omp/usage'
import type { HeatCell, HistoryDay, QuotaWindow } from '~/utils/omp/usage'

const ui = useUi()
const pane = ref<'overview' | 'models'>('overview')

// Quotas are shared across the app run (omp asks every provider), kept five minutes.
const quotas = useState<{ at: number, windows: QuotaWindow[] } | undefined>('omp-usage', () => undefined)
const history = shallowRef<{ at: number, data: History }>()
const loading = ref(false)
const error = ref('')

async function load(force = false) {
  loading.value = true
  error.value = ''
  const range = historyRange(new Date())
  const jobs: Promise<unknown>[] = [
    host.ompHistory(range.daysFrom, range.modelsFrom).then((h) => {
      history.value = { at: Date.now(), data: fit(History, h, 'the request for usage history') }
    }),
  ]
  if (force || !quotas.value || Date.now() - quotas.value.at > 5 * 60_000) {
    jobs.push(host.ompUsage().then((u) => {
      quotas.value = { at: Date.now(), windows: quotaWindows(fit(UsageReport, u, 'the request for usage limits')) }
    }))
  }
  const failed = (await Promise.allSettled(jobs)).filter((r): r is PromiseRejectedResult => r.status === 'rejected')
  if (failed.length) error.value = failed.map(f => errorText(f.reason)).join(' · ')
  loading.value = false
}
watch(() => ui.usageOpen.value, o => o && void load(), { immediate: true })

const now = useNow({ interval: 15_000 })
const summary = computed(() => (history.value ? usageSummary(history.value.data.days, now.value) : undefined))
const grid = computed(() => (history.value && summary.value ? heatmap(history.value.data.days, now.value, summary.value.measure) : undefined))
const models = computed(() => (history.value ? modelShares(history.value.data.models) : []))
const tightest = computed(() => quotas.value?.windows.find(w => w.used !== undefined))

const compactFmt = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })
const count = (n: number) => compactFmt.format(n)
const requests = (n: number) => `${count(n)} request${n === 1 ? '' : 's'}`
const money = (n: number) => (n === 0 ? '$0' : n < 0.01 ? '<$0.01' : n < 100 ? `$${n.toFixed(2)}` : `$${Math.round(n).toLocaleString()}`)
const dayLabel = (day: string, weekday = true) => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { ...(weekday ? { weekday: 'short' } : {}), day: 'numeric', month: 'short' })
const amount = (d: { cost: number, requests: number }) => (summary.value?.measure === 'requests' ? `${requests(d.requests)}` : money(d.cost))
const percent = (w?: QuotaWindow) => (w?.used === undefined ? '—' : `${Math.round(w.used * 100)}%`)
const ago = computed(() => {
  const at = history.value?.at
  if (!at) return ''
  const s = Math.max(0, Math.round((now.value.getTime() - at) / 1000))
  return s < 60 ? `Updated ${s}s ago` : `Updated ${Math.round(s / 60)} min ago`
})
function resetsIn(at?: number): string {
  if (!at) return ''
  const m = Math.max(0, Math.round((at - now.value.getTime()) / 60_000))
  if (m < 60) return `resets in ${m}m`
  const h = Math.floor(m / 60)
  return h < 48 ? `resets in ${h}h ${m % 60}m` : `resets in ${Math.floor(h / 24)}d ${h % 24}h`
}
const tone = (w: QuotaWindow) => ((w.used ?? 0) >= 0.9 ? 'var(--ui-error)' : (w.used ?? 0) >= 0.7 ? 'var(--ui-warning)' : 'var(--ui-text-highlighted)')

// Hover readouts: one value at a time, back to the totals on leave.
const sparkPick = ref<HistoryDay>()
const heatPick = ref<HeatCell>()
const sparkTop = computed(() => Math.max(1e-9, ...(summary.value?.series.map(d => d[summary.value!.measure]) ?? [0])))
</script>

<template>
  <UModal
    v-model:open="ui.usageOpen.value"
    title="Usage"
    :ui="{ content: 'max-w-[864px]' }"
  >
    <template #content>
      <div class="usage">
        <header>
          <b class="flex items-center gap-2">
            <UIcon
              name="i-mg-dot-grid"
              class="deco size-4 shrink-0 text-dimmed"
            />
            Usage
          </b>
          <div
            class="seg"
            role="tablist"
          >
            <button
              type="button"
              role="tab"
              :aria-selected="pane === 'overview'"
              @click="pane = 'overview'"
            >
              Overview
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="pane === 'models'"
              @click="pane = 'models'"
            >
              By model
            </button>
          </div>
          <span class="note ms-auto">{{ loading ? 'Updating…' : ago }}</span>
          <UButton
            label="Refresh"
            size="sm"
            variant="outline"
            :loading="loading"
            @click="load(true)"
          />
          <UButton
            label="Close"
            size="sm"
            variant="outline"
            @click="ui.usageOpen.value = false"
          >
            <template #trailing>
              <kbd class="text-xs opacity-60">esc</kbd>
            </template>
          </UButton>
        </header>

        <p
          v-if="error"
          class="mb-4 text-sm text-error"
        >
          {{ error }}
        </p>

        <div
          v-if="pane === 'overview'"
          :key="history?.at"
        >
          <div class="stats">
            <div>
              <small>Tightest quota</small>
              <b class="num">{{ percent(tightest) }}<i v-if="tightest"> used</i></b>
              <small>{{ tightest ? `${tightest.label} · ${tightest.provider}` : quotas ? 'No account reports limits' : '' }}</small>
            </div>
            <div>
              <small>Past year</small>
              <b class="num">{{ summary ? amount(summary.year) : '—' }}</b>
              <small v-if="summary">{{ summary.measure === 'cost' ? `${requests(summary.year.requests)}` : money(summary.year.cost) }}</small>
            </div>
            <div>
              <small>Last 30 days</small>
              <b class="num">{{ summary ? amount(summary.month) : '—' }}</b>
              <div
                v-if="summary"
                class="spark"
                aria-hidden="true"
              >
                <!-- Each bar's hover target is the full height, so short bars are easy to point at. -->
                <span
                  v-for="(d, i) in summary.series"
                  :key="d.day"
                  @mouseenter="sparkPick = d"
                  @mouseleave="sparkPick = undefined"
                ><i :style="{ '--v': (d[summary.measure] / sparkTop) * 100, '--i': i }" /></span>
              </div>
              <small
                v-if="summary"
                class="num"
              >{{ sparkPick ? `${dayLabel(sparkPick.day, false)} · ${amount(sparkPick)}` : summary.measure === 'cost' ? `${requests(summary.month.requests)}` : money(summary.month.cost) }}</small>
            </div>
            <div>
              <small>Busiest day</small>
              <b class="num">{{ summary?.busiest ? amount(summary.busiest) : '—' }}</b>
              <small v-if="summary?.busiest">{{ dayLabel(summary.busiest.day) }}<template v-if="summary.measure === 'cost'"> · {{ requests(summary.busiest.requests) }}</template></small>
            </div>
          </div>

          <div class="sec">
            <span>Quotas</span>
          </div>
          <div
            v-if="quotas?.windows.length"
            class="quotas"
          >
            <template
              v-for="w in quotas.windows"
              :key="`${w.provider}:${w.id}`"
            >
              <span class="truncate">{{ w.label }}<span
                v-if="w.plan"
                class="text-dimmed"
              > · {{ w.plan }}</span></span>
              <div class="meter">
                <i :style="{ width: `${Math.round((w.used ?? 0) * 100)}%`, background: tone(w) }" />
              </div>
              <span class="num">{{ percent(w) }} used</span>
              <small class="num">{{ resetsIn(w.resetsAt) }}</small>
            </template>
          </div>
          <p
            v-else
            class="note"
          >
            {{ quotas ? 'No signed-in account reports limits.' : loading ? 'Asking each provider…' : '' }}
          </p>

          <template v-if="grid">
            <div class="sec">
              <span>Activity</span>
              <span class="num">{{ dayLabel(grid.cells[0]!.day, false) }} – {{ dayLabel(grid.cells.at(-1)!.day, false) }}</span>
            </div>
            <div class="heat-wrap">
              <div class="months">
                <span
                  v-for="m in grid.months"
                  :key="`${m.label}-${m.col}`"
                  :style="{ gridColumn: m.col + 1 }"
                >{{ m.label }}</span>
              </div>
              <div
                class="heat"
                role="img"
                :aria-label="`Activity over the past year: ${summary?.activeDays} active days`"
              >
                <i
                  v-for="c in grid.cells"
                  :key="c.day"
                  :style="{ '--l': c.level, '--c': c.col }"
                  @mouseenter="heatPick = c"
                  @mouseleave="heatPick = undefined"
                />
              </div>
            </div>
            <p class="note num">
              <template v-if="heatPick">
                {{ dayLabel(heatPick.day) }} · {{ heatPick.requests ? `${money(heatPick.cost)} · ${requests(heatPick.requests)}` : 'nothing' }}
              </template>
              <template v-else>
                {{ summary?.activeDays }} active day{{ summary?.activeDays === 1 ? '' : 's' }} · longest streak {{ summary?.longestStreak }} day{{ summary?.longestStreak === 1 ? '' : 's' }}
              </template>
            </p>
          </template>
        </div>

        <div v-else>
          <div
            v-if="models.length"
            class="bymodel"
          >
            <template
              v-for="m in models"
              :key="`${m.provider}/${m.model}`"
            >
              <span
                class="truncate"
                :title="`${m.provider}/${m.model}`"
              >{{ m.model }}</span>
              <div class="meter">
                <i :style="{ width: `${Math.max(0.5, m.share * 100)}%` }" />
              </div>
              <span class="num">{{ requests(m.requests) }}</span>
              <span class="num">{{ money(m.cost) }}</span>
            </template>
          </div>
          <p class="note">
            {{ models.length ? `Last 30 days. Bars show each model's share of ${models.some(m => m.cost > 0) ? 'spend' : 'requests'}.` : 'Nothing in the last 30 days.' }}
          </p>
        </div>
      </div>
    </template>
  </UModal>
</template>

<style scoped>
.usage { padding: 0 24px 22px; overflow: auto; max-height: calc(100dvh - 4rem); }
header { display: flex; align-items: center; gap: 8px; padding: 14px 0; margin-bottom: 18px; border-bottom: 1px solid var(--ui-border); }
header b { font-weight: 500; margin-right: 8px; color: var(--ui-text-highlighted); }
.note { font-size: 12px; color: var(--ui-text-dimmed); }
.seg { display: flex; gap: 2px; }
.seg button { padding: 3px 8px; border-radius: 6px; font-size: 13px; color: var(--ui-text-muted); }
.seg button:hover { background: var(--ui-bg-elevated); }
.seg button[aria-selected="true"] { background: var(--ui-bg-accented); color: var(--ui-text-highlighted); }
.sec { display: flex; justify-content: space-between; margin: 26px 0 10px; font-size: 12px; color: var(--ui-text-dimmed); }
.stats { display: grid; grid-template-columns: 1fr 1fr 1.5fr 1fr; }
.stats > div { position: relative; display: flex; flex-direction: column; gap: 2px; min-width: 0; padding: 0 16px; border-left: 1px solid var(--ui-border); }
.stats > div:first-child { padding-left: 0; border: 0; }
.stats small { display: -webkit-box; overflow: hidden; font-size: 12px; color: var(--ui-text-muted); -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.stats b { font: 500 24px/1.3 var(--font-mono); letter-spacing: -.03em; color: var(--ui-text-highlighted); }
.stats b i { font: 400 13px var(--font-sans); letter-spacing: 0; color: var(--ui-text-muted); }
.spark { position: absolute; top: 22px; right: 16px; display: flex; height: 26px; }
.spark > span { display: flex; align-items: flex-end; height: 100%; padding: 0 0.5px; }
.spark i { width: 3px; height: calc(var(--v) * 1%); min-height: 1px; background: var(--ui-text-dimmed); transform-origin: bottom; animation: grow .22s var(--ease-out) backwards; animation-delay: calc(var(--i) * 5ms); }
.spark > span:hover i { background: var(--ui-primary); }
@keyframes grow { from { transform: scaleY(0); } }
.quotas, .bymodel { display: grid; grid-template-columns: 190px 1fr auto 110px; gap: 8px 16px; align-items: center; font-size: 13px; }
.bymodel { grid-template-columns: 190px 1fr 110px 70px; margin-bottom: 14px; }
.bymodel .num { text-align: right; }
.quotas small { font-size: 12px; color: var(--ui-text-dimmed); text-align: right; }
.meter { height: 4px; overflow: hidden; border-radius: 2px; background: var(--ui-bg-accented); }
.meter i { display: block; height: 100%; border-radius: 2px; background: var(--ui-text-highlighted); transform-origin: left; animation: fill .22s var(--ease-out) backwards; }
@keyframes fill { from { transform: scaleX(0); } }
.heat-wrap { overflow-x: auto; }
.months, .heat { display: grid; grid-template-columns: repeat(53, 12px); grid-auto-columns: 12px; gap: 3px; width: max-content; }
.months { height: 16px; margin-bottom: 4px; font-size: 11px; color: var(--ui-text-dimmed); }
.months span { white-space: nowrap; }
.heat { grid-template-rows: repeat(7, 12px); grid-auto-flow: column; margin-bottom: 10px; }
.heat i { border-radius: 3px; background: color-mix(in srgb, var(--ui-text-highlighted) calc(var(--l) * 22%), var(--ui-bg-accented)); animation: fade .2s ease-out backwards; animation-delay: calc(var(--c) * 4ms); }
.heat i:hover { outline: 1px solid var(--ui-text-highlighted); outline-offset: 1px; }
@keyframes fade { from { opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .spark i, .meter i, .heat i { animation: none; } }
</style>
