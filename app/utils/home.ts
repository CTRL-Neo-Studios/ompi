import type { Workspace } from '../composables/useWorkspaces'
import type { SessionNode } from './sessions'
import type { Dialog } from './omp/schema'
import { cardQuestion, fieldQuestions, parseHtmlForm } from './omp/form'

/** Project rows are pin-first. Continue is purely chronological, including one-offs. */
export function recentThreads(projects: { project: Workspace, threads: SessionNode[] }[]) {
  const rows: { project: Workspace, thread: SessionNode }[] = []
  for (const { project, threads } of projects) {
    for (const thread of threads) {
      if (!thread.label && !thread.meta.lastPrompt) continue
      if (rows.length === 4 && thread.latestMs <= rows[3]!.thread.latestMs) {
        if (thread.pinned) continue
        break
      }
      rows.push({ project, thread })
      rows.sort((a, b) => b.thread.latestMs - a.thread.latestMs)
      if (rows.length > 4) rows.pop()
    }
  }
  return rows
}

export function requestPreview(dialog: Dialog): string {
  if (dialog.method === 'ask') return dialog.questions[0]?.question || 'Waiting for your answer'
  if (dialog.method !== 'form') return dialog.title || 'Waiting for your answer'
  const form = parseHtmlForm(dialog.html)
  return (form.cards[0] ? cardQuestion(form.cards[0]) : fieldQuestions(form).values().next().value) || 'Waiting for your answer'
}
