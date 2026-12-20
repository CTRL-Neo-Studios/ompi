import { describe, expect, test } from 'bun:test'
import { linkPieces, mentionRows, mentionToken } from './mention-kinds'
import type { MentionRow } from './mention-kinds'

const rows: MentionRow[] = [
  { kind: 'models', label: 'gemma4:latest', detail: 'ollama', insert: '^ollama/gemma4:latest', icon: '' },
  { kind: 'models', label: 'claude-opus', detail: 'anthropic', insert: '^anthropic/claude-opus', icon: '' },
  { kind: 'git', label: 'main', detail: 'branch', insert: 'git://branch/main', icon: '' },
  { kind: 'git', label: 'remains', detail: 'branch', insert: 'git://branch/remains', icon: '' },
  { kind: 'github', label: '#12 Fix the parser', insert: 'pr://12', icon: '' },
]

describe('mention kinds', () => {
  test('omp\'s triggers and namespaces name a kind; a plain @ names none', () => {
    expect(mentionToken('see @m:gem')).toMatchObject({ trigger: '@', query: 'gem', scope: 'models', length: 6 })
    expect(mentionToken('see ^cla')).toMatchObject({ trigger: '^', query: 'cla', scope: 'models', length: 4 })
    expect(mentionToken('fixes #12')).toMatchObject({ trigger: '#', query: '12', scope: 'github' })
    expect(mentionToken('see @src/a.ts')?.scope).toBeUndefined()
    // An unknown namespace is part of a path.
    expect(mentionToken('see @foo:bar')).toEqual({ trigger: '@', length: 8, query: 'foo:bar', quoted: false })
    expect(mentionToken('a^b')).toBeUndefined()
    expect(mentionToken('done. ')).toBeUndefined()
  })

  test('a kind lists all its rows, best match first; without one only strong matches join the files', () => {
    expect(mentionRows({ trigger: '@', length: 2, query: 'ma', quoted: false, scope: 'git' }, rows, 'all').map(r => r.label)).toEqual(['main', 'remains'])
    expect(mentionRows({ trigger: '^', length: 1, query: '', quoted: false, scope: 'models' }, rows, 'all')).toHaveLength(2)
    // "ma" only inside "remains": too weak to show among the files.
    expect(mentionRows({ trigger: '@', length: 3, query: 'ma', quoted: false }, rows, 'all').map(r => r.label)).toEqual(['main'])
    expect(mentionRows({ trigger: '@', length: 1, query: '', quoted: false }, rows, 'all')).toEqual([])
    expect(mentionRows({ trigger: '@', length: 3, query: 'ma', quoted: false }, rows, 'files')).toEqual([])
    // The scopes row picks a kind for a plain @.
    expect(mentionRows({ trigger: '@', length: 1, query: '', quoted: false }, rows, 'github').map(r => r.insert)).toEqual(['pr://12'])
  })

  test('the links omp\'s mentions write become chips; the rest stays text', () => {
    const p = linkPieces('look at pr://3, git://branch/feat/x and ^ollama/gemma4:latest; also git://diff/staged')
    expect(p.map(x => (typeof x === 'string' ? x : `[${x.label}]`)).join('')).toBe('look at [#3], [feat/x] and [gemma4:latest]; also [staged changes]')
    expect(linkPieces('commit git://commit/0123456789abcdef')[1]).toMatchObject({ label: '0123456', kind: 'git' })
    expect(linkPieces('review pr://team/fork/42')[1]).toMatchObject({ label: 'team/fork#42', link: 'pr://team/fork/42' })
    expect(linkPieces('ask session://abc-1 and @s:token')).toMatchObject(['ask ', { kind: 'chats' }, ' and ', { kind: 'secrets', label: 'token' }])
    // Not a model: a path or a word with ^ inside.
    expect(linkPieces('src/^a/b x^y/z')).toEqual(['src/^a/b x^y/z'])
  })
})
