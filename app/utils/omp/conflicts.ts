import { z } from 'zod'

const Stage = z.object({ oid: z.string(), mode: z.string() })
export const ConflictFile = z.object({
  path: z.string(), original: z.string().optional(), kind: z.string(),
  base: Stage.optional(), ours: Stage.optional(), theirs: Stage.optional(),
})
export type ConflictFile = z.infer<typeof ConflictFile>
export const ConflictList = z.object({
  root: z.string(), step: z.string(), index: z.string(), operation: z.enum(['merge', 'rebase', 'cherry-pick', 'revert', 'am', 'unmerged-index']),
  ours: z.string(), theirs: z.string(), files: z.array(ConflictFile), staged: z.array(z.string()),
})
export type ConflictList = z.infer<typeof ConflictList>

// All offsets are UTF-16 in the original result. Text retains exact line endings and EOF.
export const MergeInput = z.object({
  ours: z.string(), theirs: z.string(), base: z.string().optional(), result: z.string(),
  manual: z.boolean(),
  regions: z.array(z.object({ from: z.number(), to: z.number(), ours: z.string(), theirs: z.string(), base: z.string() })),
})
export type MergeInput = z.infer<typeof MergeInput>
export const ConflictRead = z.object({
  token: z.string(), input: MergeInput.optional(), reason: z.string().optional(),
  working: z.string().optional(), blocked: z.boolean().optional(),
  oursImage: z.string().optional(), theirsImage: z.string().optional(),
})
export type ConflictRead = z.infer<typeof ConflictRead>
export type Resolution = 'ours' | 'theirs' | 'working' | 'result'
export interface ConflictTarget { root: string, step: string, path: string, file: ConflictFile }
export interface ConflictWrite extends ConflictTarget { token: string, choice: Resolution, text?: string }
export const ConflictSaved = z.object({ staged: z.boolean(), token: z.string().optional(), error: z.string().optional() })

export function conflictSources(list: ConflictList, stash: boolean) {
  if (list.operation === 'am') return { local: 'ours' as const, localLabel: list.ours, incomingLabel: list.theirs, name: 'Apply patches' }
  if (list.operation === 'unmerged-index') {
    return stash
      ? { local: 'theirs' as const, localLabel: 'Stashed changes', incomingLabel: 'Current worktree', name: 'Stash restore' }
      : { local: 'ours' as const, localLabel: 'Git stage 2', incomingLabel: 'Git stage 3', name: 'Unmerged index' }
  }
  const replay = list.operation === 'rebase'
  return {
    local: replay ? 'theirs' as const : 'ours' as const,
    localLabel: `Local · ${replay ? list.theirs : list.ours}`,
    incomingLabel: replay ? list.ours : `Incoming · ${list.theirs}`,
    name: list.operation,
  }
}

export function checkFinish(before: ConflictList, now: ConflictList, action: 'continue' | 'abort') {
  if (before.operation === 'unmerged-index' || before.operation !== now.operation || before.step !== now.step || before.root !== now.root || before.index !== now.index || JSON.stringify(before.files) !== JSON.stringify(now.files)) {
    throw new Error('The operation or index changed. Refresh and review what is staged.')
  }
  if (action === 'continue' && now.files.length) throw new Error('Resolve every file before continuing.')
}
