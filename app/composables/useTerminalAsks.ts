// omp's commands that ask the user something (`ask_in_terminal`, plans/W81-faults-from-use.md §4):
// each runs in a terminal of its own as soon as omp asks, and omp gets its exit code and what the
// terminal shows once it ends. The user answers it there; the request slot's card says so.
import type { Session } from '~/composables/useSession'
import type { Term } from '~/composables/useTerminals'
import { errorText } from '~/utils/background'
import { host } from '~/utils/omp/host'
import { text } from '~/utils/omp/requests'
import { terminalAsk } from '~/utils/terminal'
import type { TerminalAsk, TerminalEnd } from '~/utils/terminal'

interface Run { term?: Term, done: boolean }
/** By the call that asked. */
const runs = new Map<string, Run>()

/** The same, for the page's next load: which terminal each call's command is in. A page that
 *  loads again has lost what its terminals show, so the command can't be answered any more. */
const KEPT = 'ompi:terminal-asks'
const kept = (): Record<string, number> => JSON.parse(sessionStorage.getItem(KEPT) ?? '{}') as Record<string, number>
function keep(id: string, term?: number): void {
  const { [id]: _, ...rest } = kept()
  sessionStorage.setItem(KEPT, JSON.stringify(term === undefined ? rest : { ...rest, [id]: term }))
}

export function useTerminalAsks(session: Session) {
  const T = useTerminals()
  const report = useReport()('tell omp how the command ended')
  const asks = computed(() => session.dialogs.value.flatMap(d => terminalAsk(d) ?? []))

  function end(a: TerminalAsk, how: TerminalEnd): void {
    const run = runs.get(a.id)
    // Answered already, or omp stopped waiting.
    if (!run || run.done) return
    run.done = true
    keep(a.id)
    void session.answer(a.dialog, text(JSON.stringify(how))).catch(report)
  }

  async function start(a: TerminalAsk): Promise<void> {
    const run: Run = { done: false }
    runs.set(a.id, run)
    const before = kept()[a.id]
    if (before !== undefined) {
      void host.terminalClose(before).catch(() => undefined)
      return end(a, { ended: 'reloaded' })
    }
    // Earlier commands that ended have had their use: omp has what they printed.
    for (const t of T.of(session)) if (t.command && t.exited !== undefined) T.close(session, t)
    try {
      run.term = await T.open(session, a.cwd, { command: a.command, ended: done => end(a, done ?? { ended: 'closed' }) })
    }
    catch (e) {
      return end(a, { error: errorText(e) })
    }
    // omp was stopped while the terminal opened.
    if (run.done) return void host.terminalClose(run.term.id).catch(() => undefined)
    keep(a.id, run.term.id)
  }

  /** End the command; its terminal stays, with what it printed. */
  function kill(run?: Run): void {
    if (run?.term && run.term.exited === undefined) void host.terminalClose(run.term.id).catch(() => undefined)
  }
  function stop(a: TerminalAsk): void {
    end(a, { ended: 'stopped' })
    kill(runs.get(a.id))
  }
  function show(a: TerminalAsk): void {
    const term = runs.get(a.id)?.term
    if (term) T.picked.set(session, term.id)
    openView('terminal')
  }

  watch(asks, (now, before = []) => {
    for (const a of now) if (!runs.has(a.id)) void start(a)
    for (const a of before) {
      if (now.some(x => x.id === a.id)) continue
      const run = runs.get(a.id)
      // omp stopped waiting without an answer: its turn was stopped.
      if (run && !run.done) {
        run.done = true
        keep(a.id)
        kill(run)
      }
      runs.delete(a.id)
    }
  }, { immediate: true })

  return { asks, show, stop }
}
