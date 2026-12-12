/** A note on text the user selected in a plan under review (plans/W43 §3.6). `section` counts
 *  the plan's headings before the text, 0 for the preamble; `title` is that heading's text. */
export interface PlanNote { section: number, title: string, quote: string, note: string }

/** What Revise sends: the notes in omp's own review feedback format (omp 19.5's
 *  `plan-review-model.ts`), grouped by section in plan order, then the free comments. */
export function planFeedback(notes: PlanNote[], comments = ''): string {
  const free = comments.trim()
  if (!notes.length) return free
  let out = 'Refinement feedback on the plan:\n'
  let section = -1
  for (const n of [...notes].sort((a, b) => a.section - b.section)) {
    if (n.section !== section) out += `\n## ${n.title || 'Plan preamble'}\n`
    section = n.section
    // The quote stays on one line so it stays inside its `>` line.
    out += `> "${n.quote.replace(/\s+/g, ' ').trim()}"\n${noteBody(n.note)}`
  }
  return free ? `${out}\n${free}` : out
}

/** A one-line note is a bullet; a longer one goes in a fence longer than any it holds. */
function noteBody(note: string): string {
  if (!note.includes('\n')) return `- ${note}\n`
  let fence = '```'
  while (note.includes(fence)) fence += '`'
  return `${fence}md\n${note}\n${fence}\n`
}
