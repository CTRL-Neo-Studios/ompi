import { expect, test } from 'bun:test'
import type { SessionMeta } from './omp/types'
import { sameFolder } from './paths'
import { migrateProjects, projectIndex, projectInfo } from './projects'
import type { Project } from './projects'
import { recentThreads } from './home'
import { conversations } from './sessions'

const session = (file: string, cwd: string): SessionMeta => ({ file, cwd, id: file, title: null, created: '', modifiedMs: 0, lastActivityMs: 0, lastPrompt: null, parentSession: null, continuationOf: null })
const index = (projects: Project[], sessions: SessionMeta[], owners: Record<string, string> = {}) => projectIndex(projects, owners, sessions, cwd => cwd === '/tree' ? '/app' : cwd, cwd => cwd.startsWith('/one-offs/'))
const hub: Project = { id: 'hub', path: '/app', prefs: { name: 'Drive', scope: 'write', extraDirs: ['/lib'], tags: { '/app': ['main'], '/lib': ['strings'] } } }

test('only deliberately opened or configured projects migrate, keeping overlay ids and settings', () => {
  const prefs = { ...hub.prefs, model: 'local', rules: { read: 'allow' as const } }
  const projects = migrateProjects(['C:/A', 'c:\\a\\'], { '/app': prefs }, ['/app'], sameFolder)
  const result = index(projects, [session('cli', '/other'), session('ask', '/one-offs/a'), session('editor', '/lib')])
  expect(result.all.map(w => w.id)).toEqual(['c:/a', '/app'])
  expect(result.byId.get('/app')).toMatchObject({ name: 'Drive', hidden: true, prefs, sessions: [{ file: 'editor' }] })
  expect(result.outside.map(g => g.path)).toEqual(['/other'])
  expect(result.oneOffs.map(s => s.file)).toEqual(['ask'])
})

test('stored sessions stay in their project even when two projects share the main folder', () => {
  const other: Project = { id: 'other', path: '/app', prefs: { name: 'Editor', extraDirs: [], scope: 'always-ask' } }
  const lib: Project = { id: 'lib', path: '/lib', prefs: { name: 'Library', extraDirs: [], scope: 'write' } }
  const result = index([other, hub, lib], [session('a', '/app'), session('b', '/tree'), session('c', '/lib'), session('d', '/lib')], { a: 'hub', b: 'other', c: 'hub' })
  expect(result.byId.get('hub')?.sessions.map(s => s.file)).toEqual(['a', 'c'])
  expect(result.byId.get('other')?.sessions.map(s => s.file)).toEqual(['b'])
  expect(result.byId.get('lib')?.sessions.map(s => s.file)).toEqual(['d'])
  expect(result.lookup('/app')?.id).toBe('other')
  expect(result.lookup('/app', 'a')?.id).toBe('hub')
  expect(result.lookup('/tree', 'a')?.id).toBe('hub')
  expect(result.outside).toEqual([])
})

test('Continue keeps identical titles in their own project, folds copies and ignores pins, blanks and outside history', () => {
  const other = { ...hub, id: 'other' }
  const history = [
    { ...session('blank', '/app'), title: null },
    { ...session('outside', '/old'), title: 'Old' },
    { ...session('copy', '/app'), continuationOf: 'original', title: 'API' },
    { ...session('once', '/one-offs/a'), lastPrompt: 'Translate this' },
    { ...session('second', '/app'), title: 'API' },
    { ...session('original', '/app'), title: 'API' },
    { ...session('fourth', '/lib'), title: 'Settings' },
    ...Array.from({ length: 6 }, (_, i) => ({ ...session(`old${i}`, '/app'), title: 'Pinned', pinned: true })),
  ].map((s, i) => ({ ...s, lastActivityMs: 100 - i }))
  const { all, oneOffs } = index([hub, other], history, { second: 'other' })
  const one = { ...all[0]!, id: 'no-project', sessions: oneOffs }
  const rows = recentThreads([...all, one].map(project => ({ project, threads: conversations(project.sessions) })))
  expect(rows.map(r => [r.project.id, r.thread.meta.file])).toEqual([
    ['hub', 'copy'], ['no-project', 'once'], ['other', 'second'], ['hub', 'fourth'],
  ])
})

test('resuming in another member folder or worktree preserves every other folder and the right tags', () => {
  const w = index([hub], []).byId.get('hub')!
  expect(projectInfo(w, '/lib', '/lib').folders).toEqual([{ path: '/lib', tags: ['strings'] }, { path: '/app', tags: ['main'] }])
  expect(projectInfo(w, '/tree', '/app').folders).toEqual([{ path: '/tree', tags: ['main'] }, { path: '/lib', tags: ['strings'] }])
  const changed = { ...hub, path: '/lib', prefs: { ...hub.prefs, extraDirs: [], dropped: ['/app'] } }
  const result = index([changed], [session('old', '/app')], { old: 'hub' })
  expect(result.outside[0]?.sessions[0]?.file).toBe('old')
  expect(projectInfo(result.byId.get('hub')!, '/lib', '/lib').drop).toEqual(['/app'])
})
