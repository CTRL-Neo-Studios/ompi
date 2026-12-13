// `omp gc --json`'s report in words (plans/W50-sessions.md §3.6), for Settings › Storage.
import { sizeText } from './sessions'

export interface GcReport {
  blobs?: { wouldDelete?: number, deleted?: number, bytes?: number }
  archive?: { wouldArchive?: number, archived?: number, skippedActive?: number }
  wal?: { walBytes?: number }
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** What a clean-up would do (`applied` false: a dry run) or did, one line each; nothing to do is
 *  one line too. */
export function gcLines(r: GcReport, applied: boolean): string[] {
  const sessions = (applied ? r.archive?.archived : r.archive?.wouldArchive) ?? 0
  const files = (applied ? r.blobs?.deleted : r.blobs?.wouldDelete) ?? 0
  const bytes = r.blobs?.bytes ?? 0
  const wal = r.wal?.walBytes ?? 0
  const lines = [
    sessions ? `${count(sessions, 'old session', 'old sessions')} ${applied ? (sessions === 1 ? 'was' : 'were') : 'would be'} archived: compressed, and no longer listed.` : '',
    files ? `${count(files, 'saved image or file', 'saved images and files')} no session uses ${applied ? (files === 1 ? 'was' : 'were') : 'would be'} deleted (${sizeText(bytes)}).` : '',
    wal && !applied ? `${sizeText(wal)} of database logs would be folded into omp's databases.` : '',
  ].filter(Boolean)
  return lines.length ? lines : [applied ? 'There was nothing to clean up.' : 'Nothing to clean up.']
}
