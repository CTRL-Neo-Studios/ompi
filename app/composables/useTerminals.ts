// The user's own terminals (plans/W41-terminal.md): each session has its own, in its folders, kept
// running while the user works elsewhere and ended with the session's tab (W41.D5). The shell runs
// in ompi's Rust side (`terminal.rs`); xterm.js draws it. An xterm outlives the view that shows it:
// the view hands it an element, and takes it back when shown again.
import { Terminal } from '@xterm/xterm'
import type { IMarker } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import type { Session } from '~/composables/useSession'
import ConfirmModal from '~/components/ConfirmModal.vue'
import { host } from '~/utils/omp/host'
import { lastCommand, screenTail } from '~/utils/terminal'
import { folderNames } from '~/utils/folders'
import { baseName, sameFolder } from '~/utils/paths'

export interface Term {
  id: number
  /** Launch folder, independent of the tab title and any later `cd` in the shell. */
  cwd: string
  title: string
  xterm: Terminal
  fit: FitAddon
  /** What runs in front of its shell (`bun`, `vim`); undefined while the shell waits. */
  busy?: string
  /** A command printed a line with no end and has been quiet since: likely a prompt. */
  waiting: boolean
  /** Set once the shell has ended, with its exit code. */
  exited?: number
  /** Where each command was entered, for "the last command and its output". */
  marks: IMarker[]
  lastOutput: number
  /** The cursor stopped after text on its line, as after "Continue? [y/N] ". */
  openLine: boolean
  /** The one command it was opened for (`useTerminalAsks`), and who hears how that ended: with
   *  its code and what the terminal shows, or nothing when the terminal was closed first. */
  command?: string
  ended?: (end?: { exit: number, output: string }) => void
}

const bySession = shallowReactive(new Map<Session, Term[]>())
/** Sessions whose Terminal view is on screen: the live line leaves their terminals to it. */
const onScreen = shallowReactive(new Set<Session>())
/** The terminal each session's view shows, by id. */
const picked = shallowReactive(new Map<Session, number>())
let poll: ReturnType<typeof setInterval> | undefined
/** How long a command with an unended line stays quiet before it counts as waiting. */
const QUIET_MS = 1500

/** A colour from ompi's stylesheet, as the browser resolves it. */
function cssColor(expr: string): string {
  const el = document.createElement('span')
  el.style.color = expr
  document.body.append(el)
  const c = getComputedStyle(el).color
  el.remove()
  return c
}
function theme() {
  return {
    // The view's own background shows through.
    background: 'rgba(0, 0, 0, 0)',
    foreground: cssColor('var(--ui-text)'),
    cursor: cssColor('var(--ui-text-highlighted)'),
    cursorAccent: cssColor('var(--ui-bg)'),
    selectionBackground: cssColor('color-mix(in oklab, var(--ui-primary) 30%, transparent)'),
  }
}
let themed: MutationObserver | undefined
function followTheme(): void {
  if (themed) return
  themed = new MutationObserver(() => {
    const t = theme()
    for (const list of bySession.values()) for (const term of list) term.xterm.options.theme = t
  })
  themed.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-preset', 'data-accent'] })
}

async function readBusy(): Promise<void> {
  const all = [...bySession.values()].flat().filter(t => t.exited === undefined)
  if (!all.length) {
    clearInterval(poll)
    poll = undefined
    return
  }
  const names = await host.terminalBusy(all.map(t => t.id)).catch(() => [])
  const now = Date.now()
  all.forEach((t, i) => {
    // A shell can turn into its one command, which then isn't in front of it.
    t.busy = names[i] ?? t.command?.trim().split(/\s/)[0]
    t.waiting = !!t.busy && t.openLine && now - t.lastOutput > QUIET_MS
  })
}

export function useTerminals() {
  const of = (s: Session): Term[] => bySession.get(s) ?? []

  /** A terminal for the session: in its folder, or in another of its project's (`cwd`). With
   *  `run`, one for that command alone. */
  async function open(s: Session, cwd = s.target.cwd, run?: Pick<Term, 'command' | 'ended'>): Promise<Term> {
    followTheme()
    const xterm = new Terminal({
      allowTransparency: true,
      fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim() || 'monospace',
      fontSize: 12.5,
      lineHeight: 1.2,
      cursorBlink: true,
      scrollback: 5000,
      theme: theme(),
    })
    const fit = new FitAddon()
    xterm.loadAddon(fit)
    const term = reactive({ id: 0, cwd, title: '', xterm: markRaw(xterm), fit: markRaw(fit), waiting: false, marks: markRaw<IMarker[]>([]), lastOutput: 0, openLine: false, ...run }) as Term
    term.id = await host.terminalOpen(cwd, xterm.cols, xterm.rows, (m) => {
      if (m instanceof Uint8Array) {
        // The shell's own escapes (titles, bracketed paste) follow a newline: the cursor, not the
        // last byte, says whether a line was left open.
        xterm.write(m, () => (term.openLine = xterm.buffer.active.cursorX > 0))
        term.lastOutput = Date.now()
        term.waiting = false
        return
      }
      term.exited = m.exit
      term.busy = undefined
      term.waiting = false
      // Once everything before it is on the screen.
      xterm.write('', () => {
        term.ended?.({ exit: m.exit, output: screenTail(xterm.buffer.normal) })
        xterm.write(`\r\n\x1B[2m[The ${run ? 'command' : 'shell'} ended${m.exit ? ` with ${m.exit}` : ''}. Close this terminal, or open a new one.]\x1B[0m\r\n`)
      })
    }, run?.command)
    xterm.onData((data) => {
      // A command entered at the shell, not a key inside a full-screen program.
      if (data.includes('\r') && xterm.buffer.active.type === 'normal') {
        const mark = xterm.registerMarker(0)
        if (mark) term.marks.push(mark)
      }
      void host.terminalWrite(term.id, data).catch(() => undefined)
    })
    xterm.onResize(({ cols, rows }) => void host.terminalResize(term.id, cols, rows).catch(() => undefined))
    const list = of(s)
    // Named as the project names its folders (plans/W66 §3.1); 'Terminal' in a project of one.
    const paths = s.target.project?.()?.folders.map(f => f.path) ?? []
    const at = paths.findIndex(p => sameFolder(p) === sameFolder(cwd))
    const name = run?.command ?? (paths.length > 1 || cwd !== s.target.cwd ? (at >= 0 ? folderNames(paths)[at]! : baseName(cwd) || cwd) : 'Terminal')
    term.title = name
    for (let n = 2; list.some(t => t.title === term.title); n++) term.title = `${name} ${n}`
    bySession.set(s, [...list, term])
    poll ??= setInterval(() => void readBusy(), 1000)
    return term
  }

  function close(s: Session, term: Term): void {
    void host.terminalClose(term.id).catch(() => undefined)
    term.xterm.dispose()
    if (term.exited === undefined) term.ended?.()
    const rest = of(s).filter(t => t !== term)
    if (rest.length) bySession.set(s, rest)
    else bySession.delete(s)
  }

  /** End every terminal of a session that is closing; asks first if one still runs a command.
   *  False when the user keeps the session open. */
  async function closeAll(s: Session): Promise<boolean> {
    const list = of(s)
    const running = list.filter(t => t.busy)
    if (running.length) {
      const what = running.map(t => `${t.busy} in ${t.title}`).join(', ')
      const ok = await useOverlay().create(ConfirmModal, { destroyOnClose: true }).open({
        title: 'Stop what runs in the terminal?',
        description: `${what} still ${running.length === 1 ? 'runs' : 'run'}. Closing the session ends its terminals.`,
        action: 'Close and stop',
      }).result
      if (ok !== true) return false
    }
    for (const t of list) close(s, t)
    return true
  }

  /** The selection, else the last command entered with what it printed, for omp. */
  function textFor(term: Term): string {
    return term.xterm.getSelection().trim() || lastCommand(term.xterm.buffer.active, term.marks.map(m => m.line), !!term.busy)
  }

  /** For the live line: a command waiting for input, else one running, in a terminal the user
   *  doesn't see. */
  function live(s: Session): { name: string, waiting: boolean } | undefined {
    if (onScreen.has(s)) return undefined
    // A command omp asked for has its card.
    const own = of(s).filter(t => !t.command)
    const t = own.find(t => t.waiting) ?? own.find(t => t.busy)
    return t?.busy ? { name: t.busy, waiting: t.waiting } : undefined
  }

  return { of, open, close, closeAll, textFor, live, onScreen, picked }
}
