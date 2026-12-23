import { describe, expect, test } from 'bun:test'
import { finishedUnseen, notificationFor, sessionSignal } from './notify'
import type { HostStatus } from './omp/types'

const st = (phase: HostStatus['phase'], o: Partial<HostStatus> = {}): HostStatus => ({ handle: 1, phase, needsInput: false, sessionFile: '/s.jsonl', exit: null, ...o })

test('a request wins over work from either source, then agents, then an unread reply', () => {
  const waiting = { needsInput: true, streaming: true }
  const running = { needsInput: false, streaming: true }
  expect(sessionSignal(waiting, running, true)).toBe('Needs you')
  expect(sessionSignal(running, waiting, false)).toBe('Needs you')
  expect(sessionSignal(undefined, running, true)).toBe('Working')
  expect(sessionSignal({ needsInput: false, streaming: false, agents: 1 }, undefined, true)).toBe('Working')
  expect(sessionSignal(undefined, undefined, true)).toBe('Unread reply')
  expect(sessionSignal(undefined, undefined, false)).toBeUndefined()
})

describe('a session finished unseen (W48)', () => {
  test('a turn ending in a session not in front is unseen; in front, or waiting on the user, it is not', () => {
    expect(finishedUnseen(st('streaming'), st('idle'), 2)).toBe(true)
    expect(finishedUnseen(st('streaming'), st('idle'), undefined)).toBe(true)
    expect(finishedUnseen(st('streaming'), st('idle'), 1)).toBe(false)
    expect(finishedUnseen(st('streaming'), st('idle', { needsInput: true }), 2)).toBe(false)
  })

  test('only the end of a turn counts', () => {
    expect(finishedUnseen(st('idle'), st('idle'), 2)).toBe(false)
    expect(finishedUnseen(undefined, st('idle'), 2)).toBe(false)
    expect(finishedUnseen(st('streaming'), st('exited'), 2)).toBe(false)
  })
})

test('in focus mode a finished turn elsewhere is only listed; one that asks still shows', () => {
  const status = (patch: Partial<HostStatus>) => ({ handle: 2, phase: 'idle', needsInput: false, sessionFile: '/s.jsonl', ...patch }) as HostStatus
  const say = (next: Partial<HostStatus>, focused = true) => notificationFor(status({ phase: 'streaming' }), status(next), {
    focused, frontHandle: 1, quiet: true, prefs: { needsInput: true, finished: true, inApp: true, system: true }, titleOf: () => 'T',
  })
  expect(say({})).toMatchObject({ kind: 'finished', show: undefined })
  expect(say({ needsInput: true })).toMatchObject({ kind: 'needs', show: 'app' })
  // Away from ompi there is nothing to cover.
  expect(say({}, false)).toMatchObject({ kind: 'finished', show: 'system' })
})
