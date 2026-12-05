// bun test app/utils/omp
import { describe, expect, test } from 'bun:test'
import { History, heatmap, historyRange, localDay, modelShares, usageSummary } from './usage'

const NOW = new Date(2026, 11, 5, 15, 0) // Sat 5 Dec 2026, local
const day = (offset: number) => localDay(new Date(2026, 11, 5 - offset).getTime())

describe('usage dialog', () => {
  test('a year ends today and starts on a Monday; models cover 30 days', () => {
    const r = historyRange(NOW)
    expect(new Date(r.daysFrom).getDay()).toBe(1)
    expect((NOW.getTime() - r.daysFrom) / 86_400_000).toBeGreaterThan(364)
    expect(localDay(r.modelsFrom)).toBe(day(29))
  })

  test('the summary sums the year and 30 days, finds the busiest day and the longest streak', () => {
    const days = [
      { day: day(100), requests: 5, tokens: 0, cost: 9 },
      { day: day(3), requests: 2, tokens: 0, cost: 1 },
      { day: day(2), requests: 4, tokens: 0, cost: 2 },
      { day: day(1), requests: 1, tokens: 0, cost: 0.5 },
    ]
    const s = usageSummary(days, NOW)
    expect([s.year.cost, s.year.requests, s.month.cost, s.month.requests]).toEqual([12.5, 12, 3.5, 7])
    expect(s.series.length).toBe(30)
    expect(s.series.at(-1)!.day).toBe(day(0))
    expect(s.series.at(-2)!.cost).toBe(0.5)
    expect([s.busiest?.day, s.activeDays, s.longestStreak, s.measure]).toEqual([day(100), 4, 3, 'cost'])
    // Free local models: requests decide.
    expect(usageSummary([{ day: day(1), requests: 3, tokens: 0, cost: 0 }], NOW).measure).toBe('requests')
  })

  test('the heatmap runs Monday-first weeks up to today, with levels by quartile', () => {
    const days = [1, 2, 3, 4].map(n => ({ day: day(n), requests: n, tokens: 0, cost: n }))
    const { cells, months } = heatmap(days, NOW, 'cost')
    expect(cells.at(-1)!.day).toBe(day(0))
    expect(new Date(`${cells[0]!.day}T12:00:00`).getDay()).toBe(1)
    expect(cells.length).toBeGreaterThanOrEqual(365)
    expect(cells.filter(c => c.level > 0).map(c => c.level)).toEqual([4, 3, 2, 1])
    expect(months.length).toBeGreaterThanOrEqual(12)
  })

  test('shares follow spend, or requests when nothing cost anything; the report parses leniently', () => {
    expect(modelShares([{ provider: 'a', model: 'x', requests: 1, tokens: 0, cost: 3 }, { provider: 'a', model: 'y', requests: 9, tokens: 0, cost: 1 }]).map(m => m.share)).toEqual([0.75, 0.25])
    expect(modelShares([{ provider: 'o', model: 'g', requests: 1, tokens: 0, cost: 0 }, { provider: 'o', model: 'h', requests: 3, tokens: 0, cost: 0 }]).map(m => m.share)).toEqual([0.25, 0.75])
    expect(History.parse({ days: [{ day: '2026-12-01', requests: 'x' }, { nope: 1 }], models: null })).toEqual({ days: [{ day: '2026-12-01', requests: 0, tokens: 0, cost: 0 }], models: [] })
  })
})
