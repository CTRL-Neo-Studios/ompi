import { describe, expect, test } from 'bun:test'
import { finishedUnseen } from './notify'
import type { HostStatus } from './omp/types'

const st = (phase: HostStatus['phase'], o: Partial<HostStatus> = {}): HostStatus => ({ handle: 1, phase, needsInput: false, sessionFile: '/s.jsonl', exit: null, ...o })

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
