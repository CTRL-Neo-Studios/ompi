import { describe, expect, test } from 'bun:test'
import { decideAttachments } from './attachment-policy'
import type { AttachmentPolicy, FileInfo } from './attachment-policy'

const MiB = 1024 * 1024
const policy: AttachmentPolicy = { limit: 0, include: 'auto', overflow: 'ask' }
const budget = { draft: 100, available: 10 * MiB, progressive: true, uncertain: false }
const text = (size: number): FileInfo => ({ path: 'notes', kind: 'text', size, stamp: '1', tokens: Math.ceil(size / 3) })
const long = text(30000)
const first = 100 + 128 + Math.ceil(8192 / 3)

describe('attachment decisions', () => {
  test('count the draft once and every envelope, even for empty text', () => {
    const files = [long, text(0)]
    const available = 100 + 128 + long.tokens + 128 + 1
    expect(decideAttachments(policy, files, { ...budget, available })).toMatchObject({ action: 'full', tokens: available })
    expect(decideAttachments(policy, files, { ...budget, available: available - 1 })).toMatchObject({ action: 'ask', choices: ['progressive', 'preview'] })
  })

  test('native media stays on its own path; binary or invalid text never silently becomes a mention', () => {
    const native: FileInfo = { ...text(30 * MiB), kind: 'native', tokens: 0 }
    expect(decideAttachments({ ...policy, limit: 5 }, [native], { ...budget, uncertain: true }).action).toBe('native')
    expect(decideAttachments(policy, [native, text(3)], budget)).toMatchObject({ action: 'full', tokens: 229 })
    expect(decideAttachments(policy, [{ ...native, kind: 'binary' }, long], budget)).toMatchObject({ action: 'hold', choices: [], overLimit: false })
  })

  test('a per-file limit allows equality, never splitting, preview or a path instead', () => {
    const limited = { ...policy, limit: 5 } as const
    expect(decideAttachments(limited, [text(5 * MiB), text(5 * MiB)], budget).action).toBe('full')
    for (const include of ['always', 'auto', 'preview'] as const) {
      expect(decideAttachments({ ...limited, include, overflow: 'progressive' }, [text(5 * MiB + 1)], budget))
        .toMatchObject({ action: 'hold', choices: [], overLimit: true })
    }
    expect(decideAttachments(policy, [{ ...long, kind: 'over' }], budget)).toMatchObject({ action: 'hold', overLimit: true })
  })

  test('confirm large full sends even when they fit, never bypass the combined transport bound', () => {
    const always = { ...policy, include: 'always' } as const
    expect(decideAttachments(policy, [text(5 * MiB + 1)], budget)).toMatchObject({ action: 'ask', choices: ['full', 'progressive', 'preview'] })
    expect(decideAttachments(always, [text(8 * MiB), text(8 * MiB)], budget)).toMatchObject({ action: 'ask', choices: ['full'] })
    const files = [text(8 * MiB), text(8 * MiB + 1)]
    expect(decideAttachments(always, files, budget)).toMatchObject({ action: 'hold', overLimit: false })
    expect(decideAttachments(policy, files, budget)).toMatchObject({ action: 'ask', choices: ['progressive', 'preview'], overLimit: false })
  })

  test('preview and progressive require the first range per file to fit, not the tail', () => {
    const files = [long, text(3)]
    const available = first + 128 + 1
    const preview = { ...policy, include: 'preview', overflow: 'refuse' } as const
    const progressive = { ...policy, overflow: 'progressive' } as const
    expect(decideAttachments(preview, files, { ...budget, available })).toMatchObject({ action: 'preview', tokens: available })
    expect(decideAttachments(progressive, files, { ...budget, available })).toMatchObject({ action: 'progressive', tokens: available })
    for (const pref of [policy, preview, progressive]) {
      expect(decideAttachments(pref, files, { ...budget, available: available - 1 })).toMatchObject({ action: 'hold', choices: [] })
    }
    expect(decideAttachments(progressive, files, { ...budget, available, progressive: false })).toMatchObject({ action: 'ask', choices: ['preview'] })
  })

  test('Always and Refuse hold instead of downgrading', () => {
    const limited = { ...budget, available: first }
    expect(decideAttachments({ ...policy, include: 'always', overflow: 'progressive' }, [long], limited).action).toBe('hold')
    expect(decideAttachments({ ...policy, overflow: 'refuse' }, [long], limited).action).toBe('hold')
  })

  test('unknown usage or media cost requires consent and respects the selected modes', () => {
    for (const uncertain of [{ ...budget, available: undefined }, { ...budget, uncertain: true }]) {
      expect(decideAttachments({ ...policy, overflow: 'progressive' }, [long], uncertain)).toMatchObject({ action: 'ask', choices: ['full', 'progressive', 'preview'] })
      expect(decideAttachments({ ...policy, include: 'always', overflow: 'refuse' }, [long], uncertain)).toMatchObject({ action: 'ask', choices: ['full'] })
      expect(decideAttachments({ ...policy, include: 'preview' }, [long], uncertain)).toMatchObject({ action: 'ask', choices: ['preview'], tokens: first })
      expect(decideAttachments({ ...policy, overflow: 'refuse' }, [long], uncertain).action).toBe('hold')
    }
    expect(decideAttachments(policy, [long], { ...budget, uncertain: true, available: first })).toMatchObject({ action: 'ask', choices: ['progressive', 'preview'] })
  })
})
