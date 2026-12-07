// ompi updating itself (README, "Release"). The site says whether a newer build exists for this
// platform; Tauri downloads it, checks its signature against `plugins.updater.pubkey` in
// tauri.conf.json and replaces the app. Debug builds don't register the updater
// (`src-tauri/src/lib.rs`), so there the check fails with "not found" and nothing is offered.
import { relaunch } from '@tauri-apps/plugin-process'
import { check as checkForUpdate } from '@tauri-apps/plugin-updater'
import type { Update } from '@tauri-apps/plugin-updater'
import { errorText } from '~/utils/background'

export type UpdatePhase = 'idle' | 'checking' | 'current' | 'available' | 'installing' | 'failed' | 'unsupported'

// One state for the app: the offer at launch and Settings › About show the same update.
const phase = ref<UpdatePhase>('idle')
const found = shallowRef<Update>()
/** How much of the download has arrived, once the server has said how big it is. */
const percent = ref<number>()
const error = ref<string>()
let offered = false

const OFFER = 'ompi-update'
const PROGRESS = 'ompi-updating'

export function useUpdater() {
  const toast = useToast()

  async function check(): Promise<void> {
    if (phase.value === 'checking' || phase.value === 'installing') return
    phase.value = 'checking'
    try {
      found.value = (await checkForUpdate()) ?? undefined
      phase.value = found.value ? 'available' : 'current'
    }
    catch (e) {
      error.value = errorText(e)
      phase.value = /not found/i.test(error.value) ? 'unsupported' : 'failed'
    }
  }

  /** Download the found update, install it and restart. Restarting ends every omp process. */
  async function install(): Promise<void> {
    const update = found.value
    if (!update || phase.value === 'installing') return
    phase.value = 'installing'
    percent.value = undefined
    toast.remove(OFFER)
    toast.add({ id: PROGRESS, title: `Updating to ${update.version}`, description: 'ompi restarts when the download is done.', icon: 'i-lucide-download', duration: 0, close: false })
    let total = 0
    let received = 0
    try {
      await update.downloadAndInstall((e) => {
        if (e.event === 'Started') total = e.data.contentLength ?? 0
        if (e.event !== 'Progress' || !total) return
        received += e.data.chunkLength
        percent.value = Math.round(received / total * 100)
      })
      await relaunch()
    }
    catch (e) {
      error.value = errorText(e)
      phase.value = 'failed'
      toast.remove(PROGRESS)
      toast.add({ title: 'Couldn\'t update ompi', description: error.value, color: 'error' })
    }
  }

  /** Check once when the app starts and offer what is found. A failed check says nothing here. */
  async function offerAtLaunch(): Promise<void> {
    if (offered) return
    offered = true
    await check()
    const update = found.value
    if (!update) return
    toast.add({
      id: OFFER,
      title: `ompi ${update.version} is available`,
      description: 'Installing restarts ompi and stops running turns.',
      icon: 'i-lucide-download',
      duration: 0,
      actions: [{ label: 'Install and restart', onClick: () => void install() }],
    })
  }

  return { phase, found, percent, error, check, install, offerAtLaunch }
}
