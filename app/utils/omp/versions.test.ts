import { expect, test } from 'bun:test'
import type { Entry } from './schema'
import type { Version } from './types'
import { versionsAt } from './versions'

const user = (id: string): Entry => ({ type: 'message', id, parentId: null, timestamp: '', message: { role: 'user', content: 'x' } } as unknown as Entry)
const other = (id: string): Entry => ({ type: 'model_change', id, parentId: null, timestamp: '' } as unknown as Entry)
const version = (first: string, branchAt: string | null): Version => ({ file: `/s/${first}.jsonl`, branchAt, first, prompt: null, turns: 1, answered: false, lastActivityMs: 0, bytes: 0 })

test('a version sits at the first prompt after where it left; one off the path sits nowhere', () => {
  const path = [user('u1'), other('a1'), other('m'), user('u2'), other('a2')]
  const at = versionsAt(path, [version('x', 'a1'), version('y', 'a1'), version('z', null), version('gone', 'elsewhere'), version('past', 'a2')])
  expect(at.get('u2')?.map(v => v.first)).toEqual(['x', 'y'])
  expect(at.get('u1')?.map(v => v.first)).toEqual(['z'])
  expect([...at.keys()].sort()).toEqual(['u1', 'u2'])
})

test('files that left from the same place the same way are one version, the newest', () => {
  const newer = { ...version('x', 'a1'), file: '/s/new.jsonl' }
  const older = { ...version('x', 'a1'), file: '/s/old.jsonl' }
  expect(versionsAt([user('u1'), other('a1'), user('u2')], [newer, older]).get('u2')?.map(v => v.file)).toEqual(['/s/new.jsonl'])
})
