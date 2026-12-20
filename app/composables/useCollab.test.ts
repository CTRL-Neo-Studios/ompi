import { expect, test } from 'bun:test'
import { mockIPC } from '@tauri-apps/api/mocks'
import { useCollab } from './useCollab'
import type { CollabRoom } from '../utils/omp/collab'

const room: CollabRoom = { instanceId: 'a', generation: 1, sessionName: 'Work', cwd: '/work', participants: 1, access: 'control', relayConnected: true }
const view = `https://my.omp.sh/#example-room.${'a'.repeat(43)}`
const control = `https://my.omp.sh/#example-room.${'b'.repeat(64)}`

// Use the real plugin wrappers, without touching the machine's clipboard or browser.
async function withPlugins(run: (calls: string[]) => Promise<void>) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const calls: string[] = []
  try {
    Object.assign(globalThis, { window: {} })
    mockIPC((cmd, args) => {
      const { url, text } = args as { url?: string, text?: string }
      const value = cmd === 'plugin:opener|open_url' ? url : text
      if (!value) throw new Error('Unexpected plugin call')
      calls.push(value)
      if (calls.length === 1) throw new Error(`Plugin refused ${value}`)
    })
    await run(calls)
  }
  finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  }
}

test('custom clients need consent; failed handoff keeps the field, success and dismissal erase it', () => withPlugins(async (calls) => {
  const custom = view.replace('my.omp.sh', 'client.test')
  let allow = false
  const c = useCollab(custom, { collabList: async () => [], collabLink: async () => view }, async (q) => {
    expect(q.description).toContain('https://client.test')
    expect(q.description).not.toContain('#')
    return allow
  })
  expect(await c.join()).toBe(false)
  expect(calls).toEqual([])
  allow = true
  expect(await c.join()).toBe(false)
  expect(c.openError.value).toBe(true)
  expect(c.invite.value).toBe(custom)
  expect(await c.join()).toBe(true)
  expect(calls).toEqual([custom, custom])
  expect(c.invite.value).toBe('')
  const other = useCollab(view, { collabList: async () => [], collabLink: async () => view }, async () => true)
  other.dismiss()
  expect(other.invite.value).toBe('')
  expect(await other.join()).toBe(false)
  expect(calls).toHaveLength(2)
}))

test('listing and declining fetch no links; permissions, clipboard errors and late replies are handled locally', () => withPlugins(async (calls) => {
  const other = { ...room, instanceId: 'b', access: 'view' as const }
  let allow = false
  const fetched: string[] = []
  const c = useCollab('', {
    collabList: async () => [room, other],
    collabLink: async (r, access) => {
      fetched.push(r.instanceId)
      return access === 'control' ? control : view
    },
  }, async () => allow)
  await c.refresh()
  await c.copy(room, 'control')
  await c.copy(other, 'control')
  await c.copy({ ...room, relayConnected: false }, 'view')
  expect(fetched).toEqual([])
  await c.copy(other, 'view')
  expect(c.notice.value).toContain('clipboard')
  expect(c.notice.value).not.toContain('#')
  allow = true
  await c.copy(room, 'control')
  allow = false
  await c.copy(room, 'control')
  const late = c.copy(other, 'view')
  c.dismiss()
  await late
  expect(fetched).toEqual(['b', 'a', 'b'])
  expect(calls).toEqual([view, control])
}))

test('stopped, rotated or mismatched rooms refresh without copying; list errors are distinct from empty', () => withPlugins(async (calls) => {
  let failure = 'unsupported'
  const c = useCollab('', {
    collabList: async () => {
      if (failure) throw new Error(failure)
      return []
    },
    collabLink: async r => r.generation === 1 ? Promise.reject('changed') : control,
  }, async () => true)
  for (const expected of ['unsupported', 'failed', 'ready'] as const) {
    failure = expected === 'ready' ? '' : expected
    await c.refresh()
    expect(c.status.value).toBe(expected)
  }
  for (const generation of [1, 2]) {
    c.rooms.value = [{ ...room, generation }]
    await c.copy(c.rooms.value[0]!, 'view')
    expect(c.rooms.value).toEqual([])
    expect(c.notice.value).toContain('changed')
  }
  expect(calls).toEqual([])
}))
