<script setup lang="ts">
// Usage: this session's totals, the provider quota windows of every signed-in account, and
// request history by day and by model. History is `omp stats --json`, which always covers the
// last 24 hours: omp 19.4 offers longer ranges only in its browser dashboard.
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import { host } from '~/utils/omp/host'
import { StatsReport, UsageReport, byDay, costByDayAndModel, quotaWindows } from '~/utils/omp/usage'
import type { QuotaWindow, SessionStats } from '~/utils/omp/usage'

const props = defineProps<{ session: Session }>()

const cost = (n: number) => (n === 0 ? '$0' : n < 0.01 ? '<$0.01' : `$${n.toFixed(2)}`)
const tokens = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n))

// ── This session ──
const stats = ref<SessionStats>()
const statsError = ref('')
async function loadStats(): Promise<void> {
  if (props.session.handle.value === undefined) return
  try {
    stats.value = await props.session.stats()
    statsError.value = ''
  }
  catch (e) {
    statsError.value = errorText(e)
  }
}
watch([() => props.session.settled.value, () => props.session.handle.value], () => void loadStats(), { immediate: true })

// ── Quotas (shared across the app run: omp asks every provider) ──
const quotas = useState<{ at: number, windows: QuotaWindow[] } | undefined>('omp-usage', () => undefined)
const quotaError = ref('')
const quotaLoading = ref(false)
async function loadQuotas(): Promise<void> {
  quotaLoading.value = true
  try {
    quotas.value = { at: Date.now(), windows: quotaWindows(UsageReport.parse(await host.ompUsage())) }
    quotaError.value = ''
  }
  catch (e) {
    quotaError.value = errorText(e)
  }
  finally {
    quotaLoading.value = false
  }
}
if (!quotas.value || Date.now() - quotas.value.at > 5 * 60_000) void loadQuotas()

function resetsIn(at?: number): string {
  if (!at) return ''
  const m = Math.max(0, Math.round((at - Date.now()) / 60_000))
  return m < 60 ? `resets in ${m} min` : m < 48 * 60 ? `resets in ${Math.round(m / 60)} h` : `resets in ${Math.round(m / 1440)} d`
}
const barColor = (w: QuotaWindow) => ((w.used ?? 0) >= 0.9 ? 'error' : (w.used ?? 0) >= 0.7 ? 'warning' : 'primary')

// ── History (app-wide; reloaded when a turn settles) ──
const history = useState<StatsReport | undefined>('omp-stats', () => undefined)
const historyError = ref('')
const historyLoading = ref(false)
async function loadHistory(): Promise<void> {
  historyLoading.value = true
  try {
    history.value = StatsReport.parse(await host.ompStats())
    historyError.value = ''
  }
  catch (e) {
    historyError.value = errorText(e)
  }
  finally {
    historyLoading.value = false
  }
}
watch(() => props.session.settled.value, () => void loadHistory(), { immediate: true })
const days = computed(() => (history.value ? byDay(history.value).reverse() : []))
const models = computed(() => (history.value ? [...history.value.byModel].sort((a, b) => b.totalCost - a.totalCost || b.totalRequests - a.totalRequests) : []))
const dayModels = computed(() => (history.value ? costByDayAndModel(history.value) : []))
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-3 text-xs">
    <section class="flex flex-col gap-1.5">
      <p class="text-sm font-medium text-highlighted">
        This session
      </p>
      <p
        v-if="statsError"
        class="text-error"
      >
        {{ statsError }}
      </p>
      <dl
        v-else-if="stats"
        class="grid grid-cols-2 gap-x-3 gap-y-1"
      >
        <dt class="text-muted">
          Cost
        </dt><dd class="text-end tabular-nums">
          {{ cost(stats.cost) }}
        </dd>
        <dt class="text-muted">
          Input tokens
        </dt><dd class="text-end tabular-nums">
          {{ tokens(stats.tokens.input ?? 0) }}
        </dd>
        <dt class="text-muted">
          Output tokens
        </dt><dd class="text-end tabular-nums">
          {{ tokens(stats.tokens.output ?? 0) }}
        </dd>
        <dt class="text-muted">
          Cache read / write
        </dt><dd class="text-end tabular-nums">
          {{ tokens(stats.tokens.cacheRead ?? 0) }} / {{ tokens(stats.tokens.cacheWrite ?? 0) }}
        </dd>
        <dt class="text-muted">
          Messages
        </dt><dd class="text-end tabular-nums">
          {{ stats.userMessages }} sent · {{ stats.assistantMessages }} replies
        </dd>
        <dt class="text-muted">
          Tool calls
        </dt><dd class="text-end tabular-nums">
          {{ stats.toolCalls }}
        </dd>
      </dl>
      <p
        v-else
        class="text-muted"
      >
        Available while the session runs.
      </p>
    </section>

    <section class="flex flex-col gap-2">
      <div class="flex items-center justify-between">
        <p class="text-sm font-medium text-highlighted">
          Quotas
        </p>
        <UButton
          icon="i-lucide-refresh-cw"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Reload quotas"
          :loading="quotaLoading"
          @click="loadQuotas"
        />
      </div>
      <p
        v-if="quotaError"
        class="text-error"
      >
        {{ quotaError }}
      </p>
      <p
        v-else-if="quotas && !quotas.windows.length"
        class="text-muted"
      >
        No signed-in account reports limits.
      </p>
      <div
        v-for="w in quotas?.windows ?? []"
        :key="w.id"
        class="flex flex-col gap-1"
      >
        <div class="flex items-baseline justify-between gap-2">
          <span class="truncate">{{ w.label }}<span
            v-if="w.plan"
            class="text-dimmed"
          > · {{ w.plan }}</span></span>
          <span class="shrink-0 text-muted tabular-nums">{{ w.used === undefined ? '—' : `${Math.round(w.used * 100)}%` }}</span>
        </div>
        <UProgress
          :model-value="Math.round((w.used ?? 0) * 100)"
          :color="barColor(w)"
          size="xs"
        />
        <span class="text-dimmed">{{ resetsIn(w.resetsAt) }}</span>
      </div>
    </section>

    <section class="flex flex-col gap-2">
      <div class="flex items-center justify-between gap-2">
        <p class="text-sm font-medium text-highlighted">
          History
        </p>
        <span class="flex items-center gap-1 text-muted">Last 24 hours<UButton
          icon="i-lucide-refresh-cw"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Reload history"
          :loading="historyLoading"
          @click="loadHistory"
        /></span>
      </div>
      <p
        v-if="historyError"
        class="text-error"
      >
        {{ historyError }}
      </p>
      <template v-else-if="history">
        <p class="text-muted">
          {{ history.overall.totalRequests.toLocaleString() }} requests ·
          {{ tokens(history.overall.totalInputTokens + history.overall.totalOutputTokens) }} tokens ·
          {{ cost(history.overall.totalCost) }}
        </p>
        <p class="pt-1 font-medium">
          By model
        </p>
        <div
          v-for="m in models"
          :key="`${m.provider}/${m.model}`"
          class="flex items-baseline justify-between gap-2"
        >
          <span class="min-w-0 truncate">{{ m.model }}<span class="text-dimmed"> · {{ m.provider }}</span></span>
          <span class="shrink-0 text-muted tabular-nums">{{ m.totalRequests }} req · {{ cost(m.totalCost) }}</span>
        </div>
        <p class="pt-1 font-medium">
          By day
        </p>
        <UCollapsible
          v-for="d in days"
          :key="d.day"
        >
          <button
            type="button"
            class="flex w-full items-baseline justify-between gap-2 text-left hover:text-highlighted"
          >
            <span>{{ d.day }}</span>
            <span class="text-muted tabular-nums">{{ d.requests }} req · {{ cost(d.cost) }}</span>
          </button>
          <template #content>
            <div
              v-for="r in dayModels.filter(x => x.day === d.day)"
              :key="r.model"
              class="flex justify-between gap-2 ps-3 text-dimmed"
            >
              <span class="truncate">{{ r.model }}</span>
              <span class="shrink-0 tabular-nums">{{ r.requests }} req · {{ cost(r.cost) }}</span>
            </div>
          </template>
        </UCollapsible>
      </template>
    </section>
  </div>
</template>
