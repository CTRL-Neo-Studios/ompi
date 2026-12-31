// Getting omp for someone who doesn't have it, or whose omp is too old (plans/W84-install-omp.md).
// The host does the work and keeps how it goes, so a reload picks it up where it is; the page
// asks for it while it runs.
import { host } from '~/utils/omp/host'
import type { OmpSetupState } from '~/utils/omp/types'
import { errorText } from '~/utils/background'
import { openSettings } from '~/composables/useTabs'

const EVERY_MS = 400

const state = ref<OmpSetupState>({ phase: 'idle' })
/** Where omp goes and its size, asked once. */
const plan = shallowRef<{ dir: string, bytes: number | null }>()
let following: Promise<void> | undefined

export function useOmpSetup() {
  const ws = useWorkspaces()
  const toast = useToast()

  /** What stands between the user and a session. Kept as it was while ompi looks again. */
  const need = computed<'install' | 'update' | undefined>((before) => {
    if (ws.loading.value) return before
    // The host's words (`omp::discover`); another failure, such as a broken OMPI_OMP_PATH, isn't
    // mended by installing.
    if (ws.ompError.value) return ws.ompError.value.startsWith('omp not found') ? 'install' : undefined
    return ws.omp.value?.supported === false ? 'update' : undefined
  })
  const running = computed(() => state.value.phase === 'running')

  /** Follow what runs to its end. Quiet when nothing does. */
  function follow(): Promise<void> {
    return following ??= (async () => {
      state.value = await host.ompSetupState()
      if (!running.value) return
      while (running.value) {
        await new Promise(resolve => setTimeout(resolve, EVERY_MS))
        state.value = await host.ompSetupState()
      }
      if (state.value.phase === 'failed') return
      const had = ws.omp.value?.version
      await ws.recheck()
      const omp = ws.omp.value
      // Stopping ends here too, with nothing new.
      if (!omp?.supported || omp.version === had) return
      toast.add({
        title: `omp ${omp.version} is ready`,
        icon: 'i-lucide-check',
        ...(!had && omp.terminalLine && {
          description: 'To use it in a terminal too, add its folder to your PATH.',
          actions: [{ label: 'Show how', color: 'neutral' as const, variant: 'outline' as const, onClick: () => openSettings('about') }],
        }),
      })
    })().finally(() => (following = undefined))
  }

  async function start(kind: 'install' | 'update'): Promise<void> {
    try {
      await host.ompSetupStart(kind)
      await follow()
    }
    catch (e) {
      state.value = { phase: 'failed', kind, text: errorText(e) }
    }
  }

  async function look(): Promise<void> {
    plan.value ??= await host.ompSetupPlan()
  }

  return { need, state: readonly(state), plan: readonly(plan), running, start, stop: () => host.ompSetupStop(), follow, look }
}
