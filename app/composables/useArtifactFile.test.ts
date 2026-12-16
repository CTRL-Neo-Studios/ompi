import { expect, test } from 'bun:test'
import { computed } from 'vue'
import type { ArtifactContent, ArtifactVersion } from '~/utils/omp/host'
import { useArtifactFile } from './useArtifactFile'

const body = (text: string): ArtifactContent => ({ kind: 'text', text, truncated: false })
const version = (tool: ArtifactVersion['tool'], at: number): ArtifactVersion => ({ tool, at, size: 5, agent: '' })

async function open() {
  const pending = new Map<string, () => Promise<void>>()
  const errors: unknown[] = []
  const edits: string[] = []
  const versions = [version('write', 1), version('edit', 2)]
  const api = {
    artifactHistory: async () => [{ name: 'notes.md', versions: versions.slice() }],
    artifactVersion: async (_file: string, _name: string, i: number) => body(['first', 'today'][i]!),
    artifactWrite: async (_file: string, _name: string, _text: string, _base: string) => {
      versions.push(version('user', 3))
      return true
    },
  }
  const file = useArtifactFile({ sessionFile: computed(() => 's.jsonl'), artifactSaves: pending, noteEdited: name => edits.push(name) }, 'notes.md', e => errors.push(e), api)
  await file.load()
  return { file, api, pending, errors, edits, versions }
}

test('a slow previous version cannot replace a newer selection or a draft', async () => {
  const { file, api } = await open()
  const slow = Promise.withResolvers<ArtifactContent>()
  const read = api.artifactVersion
  api.artifactVersion = (_, __, i) => i === 0 ? slow.promise : read(_, __, i)
  const earlier = file.load(0)
  await file.load(1)
  slow.resolve(body('first'))
  await earlier
  expect(file.text.value).toBe('today')
  const refresh = file.load(undefined, true)
  file.edit('mine')
  await refresh
  await file.load(0)
  expect(file.text.value).toBe('mine')
  expect(file.index.value).toBe(1)
  await file.flush()
})

test('typing while saving drains in order over the acknowledged base, including an empty file', async () => {
  const { file, api, pending, versions } = await open()
  const writes: string[][] = []
  const first = Promise.withResolvers<boolean>()
  api.artifactWrite = async (_, __, text, base) => {
    writes.push([base, text])
    if (writes.length === 1) return first.promise
    versions.push(version('user', 3))
    return true
  }
  file.edit('one')
  const saving = file.flush()
  file.edit('')
  const closing = pending.get('notes.md')!()
  expect(file.text.value).toBe('')
  first.resolve(true)
  await Promise.all([saving, closing])
  expect(writes).toEqual([['today', 'one'], ['one', '']])
  expect(file.text.value).toBe('')
  expect(pending.size).toBe(0)
})

test('an external write keeps my version open, not the changed disk file', async () => {
  const { file, api, versions, edits } = await open()
  api.artifactWrite = async () => {
    versions.push(version('user', 3), version('disk', 4))
    return false
  }
  file.edit('mine')
  await file.flush()
  await file.load()
  expect(file.text.value).toBe('mine')
  expect(file.index.value).toBe(2)
  expect(file.keptAt.value).toBe(2)
  expect(file.newest.value).toBe(false)
  expect(edits).toEqual([])
  api.artifactVersion = async () => body('theirs')
  await file.load(3)
  expect(file.text.value).toBe('theirs')
})

test('restore refuses to overwrite a newer disk version that was never shown', async () => {
  const { file, api, edits, versions } = await open()
  await file.load(0)
  versions.push(version('disk', 4))
  api.artifactVersion = async () => body('outside change')
  await expect(file.restore()).rejects.toThrow('changed')
  expect(file.text.value).toBe('outside change')
  expect(edits).toEqual([])
})

test('a failed save blocks closing and stays retryable across refresh', async () => {
  const { file, api, pending, errors, edits } = await open()
  const write = api.artifactWrite
  api.artifactWrite = async () => {
    throw new Error('disk full')
  }
  file.edit('keep this')
  await file.flush()
  await file.load()
  expect(errors).toHaveLength(1)
  expect(file.saveError.value).toContain('disk full')
  expect(file.text.value).toBe('keep this')
  api.artifactWrite = write
  await pending.get('notes.md')!()
  expect(file.text.value).toBe('keep this')
  expect(edits).toEqual(['notes.md'])
  expect(pending.size).toBe(0)
})
