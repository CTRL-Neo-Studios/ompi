// bun test app/utils
// ompi's stores (plans/W26-error-handling.md §3.5, W26.D7) against a fake store plugin.
import { expect, mock, test } from 'bun:test'

const saved: string[] = []
let unreadable: string | null = null
let saveFails = false
mock.module('@tauri-apps/plugin-store', () => ({
  load: async (name: string) => ({
    get: async () => undefined,
    set: async () => undefined,
    save: async () => {
      if (saveFails) throw new Error('disk full')
      saved.push(name)
    },
  }),
}))
// Bun keeps a replaced module for the test files after this one: everything else in it stays real.
const core = { ...await import('@tauri-apps/api/core') }
mock.module('@tauri-apps/api/core', () => ({
  ...core,
  invoke: async (cmd: string, args?: Record<string, unknown>) => (cmd === 'store_unreadable' ? unreadable : core.invoke(cmd, args)),
}))
const { openStore, storeTrouble } = await import('./store')

test('a store whose file can\'t be read is never saved over, and is said once', async () => {
  unreadable = '/data/tabs.json: expected value at line 1 column 1'
  const s = await openStore('tabs.json')
  await s.save()
  await s.save()
  expect(saved).not.toContain('tabs.json')
  expect(storeTrouble.value.filter(t => t.name === 'tabs.json').map(t => t.title)).toEqual(['Couldn\'t read your open tabs'])
})

test('a failed save goes to the log; a second in a row is said; saves never throw', async () => {
  unreadable = null
  const s = await openStore('modes.json')
  saveFails = true
  await s.save()
  expect(storeTrouble.value.some(t => t.name === 'modes.json')).toBe(false)
  await s.save()
  expect(storeTrouble.value.filter(t => t.name === 'modes.json').map(t => t.title)).toEqual(['Couldn\'t save your modes'])
  saveFails = false
  await s.save()
  expect(saved).toEqual(['modes.json'])
})
