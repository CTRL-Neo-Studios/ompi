// Usage data: one session's totals (RPC `get_session_stats`), provider quota windows
// (`omp usage --json`) and request history (`omp stats --json`). Parsed leniently: these are
// reports, and a field omp renames should blank one number, not the panel.
import { z } from 'zod'

const num = z.number().catch(0)
const optNum = z.number().optional().catch(undefined)

export const SessionStats = z.object({
  userMessages: num,
  assistantMessages: num,
  toolCalls: num,
  totalMessages: num,
  tokens: z.object({ input: num, output: num, cacheRead: num, cacheWrite: num, total: num }).partial().catch({}),
  premiumRequests: num,
  cost: num,
})
export type SessionStats = z.infer<typeof SessionStats>

const Limit = z.object({
  id: z.string(),
  label: z.string().catch(''),
  window: z.object({ label: z.string().catch(''), resetsAt: optNum, durationMs: optNum }).partial().optional().catch(undefined),
  amount: z.object({ usedFraction: optNum, used: optNum, limit: optNum, unit: z.string().optional().catch(undefined) }).catch({}),
  status: z.string().catch('ok'),
})

const Report = z.object({
  provider: z.string(),
  fetchedAt: optNum,
  limits: z.array(z.unknown()).catch([]).transform(ls => ls.flatMap((l) => {
    const p = Limit.safeParse(l)
    return p.success ? [p.data] : []
  })),
  metadata: z.object({ subscriptionPlan: z.string().optional().catch(undefined) }).partial().optional().catch(undefined),
})

export const UsageReport = z.object({
  generatedAt: optNum,
  reports: z.array(z.unknown()).catch([]).transform(rs => rs.flatMap((r) => {
    const p = Report.safeParse(r)
    return p.success ? [p.data] : []
  })),
})
export type UsageReport = z.infer<typeof UsageReport>

export interface QuotaWindow {
  id: string
  provider: string
  plan?: string
  label: string
  /** 0–1, or undefined when omp reports no fraction. */
  used?: number
  resetsAt?: number
  status: string
}

/** Every limit of every account, flattened, most used first. */
export function quotaWindows(u: UsageReport): QuotaWindow[] {
  return u.reports.flatMap(r => r.limits.map(l => ({
    id: l.id,
    provider: r.provider,
    plan: r.metadata?.subscriptionPlan,
    label: l.label || l.window?.label || l.id,
    used: l.amount.usedFraction ?? (l.amount.used !== undefined && l.amount.limit ? l.amount.used / l.amount.limit : undefined),
    resetsAt: l.window?.resetsAt,
    status: l.status,
  }))).sort((a, b) => (b.used ?? -1) - (a.used ?? -1))
}

const Totals = {
  totalRequests: num,
  failedRequests: num,
  totalInputTokens: num,
  totalOutputTokens: num,
  totalCacheReadTokens: num,
  totalCost: num,
  firstTimestamp: optNum,
  lastTimestamp: optNum,
}

const list = <T extends z.ZodType>(item: T) => z.array(z.unknown()).catch([]).transform(xs => xs.flatMap((x) => {
  const p = item.safeParse(x)
  return p.success ? [p.data as z.infer<T>] : []
}))

export const StatsReport = z.object({
  overall: z.object(Totals).catch({ totalRequests: 0, failedRequests: 0, totalInputTokens: 0, totalOutputTokens: 0, totalCacheReadTokens: 0, totalCost: 0 }),
  byModel: list(z.object({ model: z.string(), provider: z.string().catch(''), ...Totals })),
  byFolder: list(z.object({ folder: z.string(), ...Totals })),
  /** Buckets over time: requests, tokens and cost per bucket. */
  timeSeries: list(z.object({ timestamp: z.number(), requests: num, errors: num, tokens: num, cost: num })),
  /** Cost per day and model. */
  costSeries: list(z.object({ timestamp: z.number(), model: z.string(), provider: z.string().catch(''), cost: num, requests: num })),
})
export type StatsReport = z.infer<typeof StatsReport>

export interface DayTotal {
  /** Local date, `YYYY-MM-DD`. */
  day: string
  requests: number
  tokens: number
  cost: number
}

const dayOf = (ms: number): string => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** omp's time series summed into local calendar days, oldest first. */
export function byDay(s: StatsReport): DayTotal[] {
  const days = new Map<string, DayTotal>()
  for (const b of s.timeSeries) {
    const day = dayOf(b.timestamp)
    const t = days.get(day) ?? { day, requests: 0, tokens: 0, cost: 0 }
    t.requests += b.requests
    t.tokens += b.tokens
    t.cost += b.cost
    days.set(day, t)
  }
  return [...days.values()].sort((a, b) => a.day.localeCompare(b.day))
}

export interface DayModelCost {
  day: string
  model: string
  cost: number
  requests: number
}

/** Cost per local day and model, newest day first, costliest model first within a day. */
export function costByDayAndModel(s: StatsReport): DayModelCost[] {
  const rows = new Map<string, DayModelCost>()
  for (const c of s.costSeries) {
    const day = dayOf(c.timestamp)
    const model = c.provider ? `${c.provider}/${c.model}` : c.model
    const r = rows.get(`${day}\0${model}`) ?? { day, model, cost: 0, requests: 0 }
    r.cost += c.cost
    r.requests += c.requests
    rows.set(`${day}\0${model}`, r)
  }
  return [...rows.values()].sort((a, b) => b.day.localeCompare(a.day) || b.cost - a.cost)
}

// --- the Usage dialog (UI-OVERHAUL §7, Usage): a year by day and 30 days by model, from omp's
// `stats.db` through the host (`omp_history`)

const DayRow = z.object({ day: z.string(), requests: num, tokens: num, cost: num })
const ModelRow = z.object({ provider: z.string().catch(''), model: z.string(), requests: num, tokens: num, cost: num })
export const History = z.object({ days: list(DayRow), models: list(ModelRow) })
export type History = z.infer<typeof History>
export type HistoryDay = z.infer<typeof DayRow>

const DAY_MS = 86_400_000

/** Local `YYYY-MM-DD` for a date, as the host sums days. */
export const localDay = dayOf

/** The local date `n` days before `d`, at midnight. */
const daysBefore = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - n)

/** Where the dialog's two ranges start: a year of days, 30 days of models (ms). */
export function historyRange(now: Date): { daysFrom: number, modelsFrom: number } {
  return { daysFrom: daysBefore(now, 364 + mondayOffset(daysBefore(now, 364))).getTime(), modelsFrom: daysBefore(now, 29).getTime() }
}

/** Days from Monday: Monday 0 … Sunday 6. */
const mondayOffset = (d: Date) => (d.getDay() + 6) % 7

export interface UsageSummary {
  year: { cost: number, requests: number }
  month: { cost: number, requests: number }
  /** The last 30 days, oldest first, one entry per day (zero when idle). */
  series: HistoryDay[]
  busiest?: HistoryDay
  activeDays: number
  longestStreak: number
  /** Spend says nothing when every model was free (local models): requests stand in. */
  measure: 'cost' | 'requests'
}

export function usageSummary(days: readonly HistoryDay[], now: Date): UsageSummary {
  const byDay = new Map(days.map(d => [d.day, d]))
  const sum = (list: readonly HistoryDay[]) => list.reduce((t, d) => ({ cost: t.cost + d.cost, requests: t.requests + d.requests }), { cost: 0, requests: 0 })
  const series = Array.from({ length: 30 }, (_, i) => {
    const day = dayOf(daysBefore(now, 29 - i).getTime())
    return byDay.get(day) ?? { day, requests: 0, tokens: 0, cost: 0 }
  })
  const measure = days.some(d => d.cost > 0) ? 'cost' : 'requests'
  const active = days.filter(d => d.requests > 0).sort((a, b) => a.day.localeCompare(b.day))
  let longest = 0
  let run = 0
  let prev: number | undefined
  for (const d of active) {
    const t = Date.parse(`${d.day}T12:00:00`)
    run = prev !== undefined && Math.round((t - prev) / DAY_MS) === 1 ? run + 1 : 1
    longest = Math.max(longest, run)
    prev = t
  }
  return {
    year: sum(days),
    month: sum(series),
    series,
    busiest: [...active].sort((a, b) => b[measure] - a[measure])[0],
    activeDays: active.length,
    longestStreak: longest,
    measure,
  }
}

export interface HeatCell {
  day: string
  requests: number
  cost: number
  /** 0 (idle) to 4, by quartile of the active days. */
  level: number
  /** Week column, from 0. */
  col: number
}

/** A year of days as a GitHub-style grid: weeks in columns, Monday at the top, ending today. */
export function heatmap(days: readonly HistoryDay[], now: Date, measure: 'cost' | 'requests'): { cells: HeatCell[], months: { label: string, col: number }[] } {
  const byDay = new Map(days.map(d => [d.day, d]))
  const start = daysBefore(now, 364 + mondayOffset(daysBefore(now, 364)))
  const values = days.filter(d => d.requests > 0).map(d => d[measure]).sort((a, b) => a - b)
  const quartile = (q: number) => values[Math.floor(q * (values.length - 1))] ?? 0
  const cuts = [quartile(0.25), quartile(0.5), quartile(0.75)]
  const cells: HeatCell[] = []
  const months: { label: string, col: number }[] = []
  let lastMonth = -1
  for (let i = 0; ; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)
    if (d > now) break
    const day = dayOf(d.getTime())
    const v = byDay.get(day)
    const amount = v?.[measure] ?? 0
    const level = !v?.requests ? 0 : 1 + cuts.filter(c => amount > c).length
    const col = Math.floor(i / 7)
    cells.push({ day, requests: v?.requests ?? 0, cost: v?.cost ?? 0, level, col })
    if (mondayOffset(d) === 0 && d.getMonth() !== lastMonth && d.getDate() <= 7) {
      lastMonth = d.getMonth()
      months.push({ label: d.toLocaleString(undefined, { month: 'short' }), col })
    }
  }
  return { cells, months }
}

/** Each model's share of the 30 days' spend (or of its requests, when nothing cost anything). */
export function modelShares(models: History['models']): (History['models'][number] & { share: number })[] {
  const measure = models.some(m => m.cost > 0) ? 'cost' : 'requests'
  const total = models.reduce((n, m) => n + m[measure], 0)
  return models.map(m => ({ ...m, share: total ? m[measure] / total : 0 }))
}
