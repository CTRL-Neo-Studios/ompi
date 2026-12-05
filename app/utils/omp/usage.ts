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
