// The composer's text work for plans/W42-composer.md: long pastes as tokens, picture markers,
// sending later, omp's magic keywords. Pure; the composer feeds them.

// ── Long pastes (§3.2): omp's thresholds, `ui/composer/attachments.ts` and `paste.largeMenuThreshold` ──

/** A paste this long becomes a token in the text, its content kept aside. */
export const collapses = (text: string): boolean => text.split('\n').length > 10 || text.length > 1000
/** A paste of files copied in Finder or File Explorer: the web view gives their names only, so
 *  their paths come from the native clipboard. */
export const holdsFiles = (dt: DataTransfer | null | undefined): boolean => !!dt && (dt.types.includes('Files') || dt.types.includes('text/uri-list'))
/** From this many lines, omp asks how to attach it (its `paste.largeMenuThreshold` default).
 *  shortcut: omp's default, not the user's setting; read the setting if anyone changes it. */
export const PASTE_MENU_LINES = 100

export interface Paste {
  text: string
  /** Sent in omp's `<ATT>` tags, as its "wrapped block". */
  wrapped: boolean
  /** Lines chosen from a file rather than pasted (plans/W77 §5), and the file as it was then. */
  source?: { path: string, from: number, to: number, stamp: string }
}

/** A folded paste's or chosen lines' token in the text. */
export const PASTE_TOKEN = /\[(?:Pasted \d+ lines|[^[\]\n#]+ \d+–\d+) #(\d+)\]/g
export const pasteToken = ({ text, source }: Paste, n: number): string => source
  ? `[${source.path.split(/[\\/]/).at(-1)!.replace(/[[\]\n#]/g, '_')} ${source.from}–${source.to} #${n}]`
  : `[Pasted ${text.split('\n').length} lines #${n}]`

/** omp reads every `@path` in a message as a file to attach (`utils/file-mentions.ts`), code or not.
 *  Lines chosen from a file must bring no other file along: an invisible joiner before the `@`
 *  keeps the text as it reads and takes it off a word's start, where omp looks. */
const inert = (text: string): string => text.replace(/(^|[\s([{<"'`])@(?=["']|[^\s@]*[./])/gm, '$1\u2060@')

/** The text omp is sent: each paste's token replaced by its content, in `<ATT id="n">` tags when
 *  wrapped, as omp's editor sends it (`atoms/format.ts`). A token the user deleted is dropped with
 *  its paste. Chosen lines are named in place and follow the message, so a sentence stays whole. */
export function expandPastes(text: string, pastes: ReadonlyMap<number, Paste>): string {
  const after: string[] = []
  const out = text.replace(PASTE_TOKEN, (token, n: string) => {
    const p = pastes.get(Number(n))
    if (!p) return token
    if (!p.source) return p.wrapped ? `<ATT id="${n}">\n${p.text}\n</ATT>` : p.text
    const { path, from, to } = p.source
    const where = `\`${path}\` ${from === to ? `line ${from}` : `lines ${from}–${to}`}`
    const fence = '`'.repeat(Math.max(3, ...[...p.text.matchAll(/`+/g)].map(m => m[0].length + 1)))
    after.push(`${where}:\n${fence}${/\.(\w+)$/.exec(path)?.[1] ?? ''}\n${inert(p.text)}\n${fence}`)
    return where
  })
  return [out, ...after].join('\n\n')
}

// ── Pictures (§3.3) ──

export const imageMarker = (n: number): string => `[Image #${n}]`

/** The text once picture `index` (from 0) is removed: its marker goes, later ones move down. */
export function dropImageMarker(text: string, index: number): string {
  return text.replace(/ ?\[Image #(\d+)\]/g, (m, n: string) => {
    const k = Number(n) - 1
    if (k === index) return ''
    return k > index ? m.replace(`#${n}`, `#${k}`) : m
  })
}

// ── Send later (§3.8) ──

export interface LaterChoice { label: string, at: number }
export function laterChoices(now: number): LaterChoice[] {
  const tomorrow = new Date(now)
  tomorrow.setDate(tomorrow.getDate() + 1)
  tomorrow.setHours(9, 0, 0, 0)
  return [
    { label: 'In 30 minutes', at: now + 30 * 60_000 },
    { label: 'In an hour', at: now + 60 * 60_000 },
    { label: 'In 2 hours', at: now + 2 * 60 * 60_000 },
    { label: 'Tomorrow at 9:00', at: tomorrow.getTime() },
  ]
}

/** The next time the clock shows `hhmm` (`14:05`): today, or tomorrow once it has passed. */
export function nextAt(hhmm: string, now: number): number | undefined {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim())
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return undefined
  const d = new Date(now)
  d.setHours(Number(m[1]), Number(m[2]), 0, 0)
  if (d.getTime() <= now) d.setDate(d.getDate() + 1)
  return d.getTime()
}

// ── Magic keywords (§3.9) ──

/** What each of omp's keywords does, in a few words; omp's own description for any other. */
const KEYWORD_NOTES: Record<string, string> = {
  ultrathink: 'thinks as hard as it can',
  chillax: 'thinks briefly and takes the direct path',
  orchestrate: 'splits the work across agents',
  workflowz: 'runs it as a workflow',
  jevify: 'sorts many items with judge()',
}
export const keywordNote = (k: { word: string, description: string }): string => KEYWORD_NOTES[k.word] ?? k.description

/** The keywords `text` has, as omp finds them: a standalone lowercase word. */
export function keywordsIn<K extends { word: string }>(text: string, keywords: readonly K[]): K[] {
  return keywords.filter(k => new RegExp(`(^|[^\\w-])${k.word}(?![\\w-])`).test(text))
}
