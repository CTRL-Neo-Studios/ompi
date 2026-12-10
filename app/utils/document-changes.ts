// A document's lines that changed between two versions, to mark in the editor, and its word count
// (plans/W14-artifacts.md §3.2). Imported only by the document editor's chunk.
import { diffLines } from 'diff'

/** 1-based lines of `next` that differ from `prev`: added or changed lines, and the line that
 *  follows where lines were deleted. */
export function changedLines(prev: string, next: string): number[] {
  const lines: number[] = []
  let line = 1
  let removed = false
  for (const part of diffLines(prev, next)) {
    const count = part.count ?? 0
    if (part.added) {
      for (let i = 0; i < count; i++) lines.push(line + i)
      line += count
      removed = false
    }
    else if (part.removed) {
      removed = true
    }
    else {
      // Lines deleted and none added in their place: mark where they were.
      if (removed) lines.push(line)
      line += count
      removed = false
    }
  }
  if (removed) lines.push(Math.max(1, line - 1))
  return lines
}

/** Words as a reader counts them: runs of letters and digits, joined by an apostrophe or hyphen. */
export function wordCount(text: string): number {
  return text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0
}
