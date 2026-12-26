import { expect, test } from 'bun:test'
import { SessionState } from './omp/schema'
import { shrinkWarning, windowDraft, windowStatus } from './model-window'

const saved = {
  provider: 'local', modelId: 'team/model:high', file: '/profile/models.yml', revision: 'r1',
  rules: ['team/*'], inherited: { contextWindow: 60, maxContextWindow: 120 },
  exact: { contextWindow: 150, maxContextWindow: 300 }, ceiling: 300,
}

test('clearing an exact override removes both fields, never copies inherited tiers or hidden inputs', () => {
  expect(windowDraft('inherit', 'invalid', '0', saved).value).toEqual({})
  expect(windowDraft('fixed', '120', '301', saved).value).toEqual({ contextWindow: 120 })
  expect(windowDraft('fixed', '119', '', saved).standardError).toContain('matching rule')
  expect(windowDraft('paired', '80', '100', saved).value).toEqual({ contextWindow: 80, maxContextWindow: 100 })
})

test('only positive whole safe counts are allowed; reject either tier beyond the ceiling and reversed tiers', () => {
  for (const value of ['', '0', '-1', '1.5', '1e2', '0x80', '8k', '9007199254740993']) {
    expect(windowDraft('fixed', value, '', { ...saved, inherited: {}, ceiling: undefined }).value).toBeUndefined()
  }
  expect(windowDraft('fixed', '301', '', saved).standardError).toContain('ceiling')
  expect(windowDraft('paired', '80', '301', saved).extendedError).toContain('ceiling')
  expect(windowDraft('paired', '80', '300', saved).value?.maxContextWindow).toBe(300)
  for (const value of ['80', '79']) expect(windowDraft('paired', '80', value, saved).extendedError).toContain('exceed')
})

test('warnings use each open session’s tier, including on reset and when usage or inherited input is unknown', () => {
  const off = SessionState.parse({ sessionId: 'off', extendedContextEnabled: false, contextUsage: { tokens: 80, contextWindow: 150, percent: 53 } })
  const on = { ...off, sessionId: 'on', extendedContextEnabled: true }
  expect(shrinkWarning({}, saved, [on])).toBeUndefined()
  expect(shrinkWarning({}, saved, [on, off])).toContain('80 tokens')
  expect(shrinkWarning({ contextWindow: 80, maxContextWindow: 120 }, saved, [on, off])).toBeUndefined()
  expect(shrinkWarning({}, { ...saved, inherited: {} }, [off])).toContain('may not fit')
  expect(shrinkWarning({}, saved, [{ ...on, contextUsage: undefined }])).toContain('may not fit')
})

test('a known clamp is distinct from an unchanged session or a forced extended tier', () => {
  expect(windowStatus({ ...saved, ceiling: 200 }, 200, true)).toBe('Clamped')
  expect(windowStatus({ ...saved, ceiling: 100 }, 100)).toBe('Clamped')
  expect(windowStatus({ ...saved, ceiling: 200 }, 200)).toBeUndefined()
  expect(windowStatus(saved, 120, true)).toBe('Reopen required')
  expect(windowStatus(saved, 300, false)).toBeUndefined()
  expect(windowStatus({ ...saved, exact: { contextWindow: 80 } }, 120, true)).toBeUndefined()
  expect(windowStatus({ ...saved, exact: {}, inherited: {} }, 150, false, 60)).toBe('Reopen required')
  expect(windowStatus(saved, undefined, true)).toBeUndefined()
})
