import { describe, expect, test } from 'bun:test'
import { advisorState, afterCheck, goalEnd, goalLine, loopLine, loopStep, modeLabel, parseTokens } from './modes'
import type { Loop } from './modes'
import type { Goal } from './schema'

const goal = (over: Partial<Goal>): Goal => ({ id: 'g', objective: 'ship it', status: 'active', tokensUsed: 12_400, timeUsedSeconds: 372, ...over })
const loop = (over: Partial<Loop> & { stop: Loop['spec']['stop'] }): Loop => ({ spec: { prompt: 'again', stop: over.stop, compact: false }, startedAt: 0, rounds: 1, paused: false, ...over })

describe('modes', () => {
  test('a goal\'s line: spent of the budget, its time; paused and out of budget say so; finished ones have none', () => {
    expect(goalLine(goal({ tokenBudget: 50_000 }))).toBe('Goal · 12.4k of 50k tokens · 6m')
    expect(goalLine(goal({}))).toBe('Goal · 12.4k tokens · 6m')
    expect(goalLine(goal({ status: 'paused', timeUsedSeconds: 4000 }))).toBe('Goal paused · 12.4k tokens · 1h 6m')
    expect(goalLine(goal({ status: 'budget-limited', tokenBudget: 10_000 }))).toStartWith('Goal reached its budget')
    expect(goalLine(goal({ status: 'complete' }))).toBeUndefined()
    expect(goalEnd(goal({ status: 'complete', timeUsedSeconds: 45 }))?.text).toBe('Goal complete · 12.4k tokens · 45s')
    expect(goalEnd(goal({ status: 'dropped' }))).toBeUndefined()
  })

  test('the Mode button names Prewalk before a goal before a loop, and warns while paused', () => {
    expect(modeLabel({ prewalk: true, goal: goal({}), loop: { paused: false } })?.name).toBe('Prewalk')
    expect(modeLabel({ prewalk: false, goal: goal({ status: 'paused' }) })).toMatchObject({ name: 'Goal', warn: true })
    expect(modeLabel({ prewalk: false, goal: goal({ status: 'complete' }), loop: { paused: true } })).toMatchObject({ name: 'Loop', warn: true })
    expect(modeLabel({ prewalk: false })).toBeUndefined()
  })

  test('a loop stops after its rounds or its time, and asks its command otherwise', () => {
    expect(loopStep(loop({ stop: { kind: 'rounds', n: 3 }, rounds: 2 }), 0)).toEqual({ do: 'send' })
    expect(loopStep(loop({ stop: { kind: 'rounds', n: 3 }, rounds: 3 }), 0)).toEqual({ do: 'stop', why: 'Loop finished after 3 rounds' })
    expect(loopStep(loop({ stop: { kind: 'time', minutes: 10 } }), 9 * 60_000).do).toBe('send')
    expect(loopStep(loop({ stop: { kind: 'time', minutes: 10 } }), 10 * 60_000).do).toBe('stop')
    expect(loopStep(loop({ stop: { kind: 'until', command: 'bun test' } }), 0)).toEqual({ do: 'check', command: 'bun test' })
    expect(loopStep(loop({ stop: { kind: 'never' }, rounds: 99 }), 0)).toEqual({ do: 'send' })
  })

  test('a condition\'s exit code reads as in omp: until stops on 0, while on 1, anything else fails', () => {
    expect(afterCheck('until', 'x', 0, '').do).toBe('stop')
    expect(afterCheck('until', 'x', 1, '').do).toBe('send')
    expect(afterCheck('while', 'x', 0, '').do).toBe('send')
    expect(afterCheck('while', 'x', 1, '').do).toBe('stop')
    expect(afterCheck('until', 'x', 2, 'a\nb\nc\nd')).toEqual({ do: 'stop', why: 'Loop stopped: `x` exited 2: b · c · d', failed: true })
    expect(afterCheck('while', 'x', -1, '')).toMatchObject({ failed: true, why: 'Loop stopped: `x` didn\'t finish' })
  })

  test('a loop\'s line: round of rounds, time left, paused', () => {
    expect(loopLine(loop({ stop: { kind: 'rounds', n: 10 }, rounds: 3 }), 0)).toBe('Loop · round 3 of 10')
    expect(loopLine(loop({ stop: { kind: 'time', minutes: 30 } }), 18 * 60_000)).toBe('Loop · 12m left')
    expect(loopLine(loop({ stop: { kind: 'never' }, rounds: 2, paused: true }), 0)).toBe('Loop paused · round 2')
  })

  test('the advisors\' one state is the worst of them', () => {
    expect(advisorState([{ status: 'running' }, { status: 'quota_exhausted' }])).toBe('quota')
    expect(advisorState([{ status: 'no_model' }, { status: 'quota_exhausted' }])).toBe('error')
    expect(advisorState([{ status: 'running' }])).toBe('running')
    expect(advisorState([])).toBe('idle')
  })

  test('a budget as typed', () => {
    expect(parseTokens('50k')).toBe(50_000)
    expect(parseTokens(' 1.5M ')).toBe(1_500_000)
    expect(parseTokens('12000')).toBe(12_000)
    expect(parseTokens('')).toBeUndefined()
    expect(parseTokens('lots')).toBeUndefined()
    expect(parseTokens('0')).toBeUndefined()
  })
})
