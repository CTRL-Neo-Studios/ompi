// Bringing a plugin change to the open sessions (plans/W21-plugins.md §3.3). omp's plugins are
// read by each session's process: skills and commands load again on `/reload-plugins`, done here
// through the bridge for every running session; extensions, tools and hooks only when the process
// starts again, which waits for the user's word (W21.D5).
import { ref } from 'vue'
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'

/** A change to a plugin that runs code was made while sessions were open. */
const restartWanted = ref(false)
/** Sessions restarting now. */
const restarting = ref(false)
/** Counts the changes brought to open sessions, so views of what a session loads read again. */
const generation = ref(0)
/** The part of Settings › Plugins shown: what is installed, or finding more (`/marketplace`). */
const part = ref<'installed' | 'find'>('installed')

/** Resolves when the session's turn has ended (at once when there is none). */
function whenIdle(s: Session): Promise<void> {
  if (!s.streaming.value) return Promise.resolve()
  return new Promise((resolve) => {
    const stop = watch(() => s.streaming.value, (on) => {
      if (on) return
      stop()
      resolve()
    })
  })
}

export function usePluginChanges() {
  const tabs = useTabs()
  const report = useReport()

  /** A plugin changed: open sessions load its skills and commands again; `code` says it also
   *  has extensions, tools or hooks, which they keep until they restart. A session that didn't
   *  take the change is said (plans/W26-error-handling.md §3.6). */
  async function changed(code: boolean): Promise<void> {
    const open = tabs.running()
    if (code && open.length) restartWanted.value = true
    const failed = (await Promise.allSettled(open.map(s => s.reloadPlugins()))).filter((r): r is PromiseRejectedResult => r.status === 'rejected')
    generation.value++
    if (failed.length) report('load the change into every open session')(new Error(`${failed.length} of ${open.length} didn't take it: ${errorText(failed[0]!.reason)}`))
  }

  /** Restart every open session: idle ones now, busy ones when their turn ends. Each starts
   *  again on its own session file, with what it said kept. */
  async function restartSessions(): Promise<void> {
    restartWanted.value = false
    restarting.value = true
    try {
      await Promise.all(tabs.running().map(async (s) => {
        await whenIdle(s)
        await s.stop()
        await s.ensureRunning()
      }))
    }
    finally {
      restarting.value = false
    }
  }

  return { restartWanted, restarting, generation, part, changed, restartSessions }
}
