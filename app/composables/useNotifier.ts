// System notifications for sessions the user isn't looking at (`utils/notify.ts` decides when),
// and which of them finished unseen (W48): their sidebar rows say so until opened.
import { reactive, watch } from 'vue'
import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification'
import { errorText, logError } from '~/utils/background'
import { host } from '~/utils/omp/host'
import type { HostStatus } from '~/utils/omp/types'
import { finishedUnseen, notificationFor } from '~/utils/notify'

/** Session files whose turn finished while another session was in front, until opened.
 *  shortcut: kept while the app runs; a restart forgets them. */
export const unread = reactive(new Set<string>())

let started = false

export function useNotifier(): void {
  if (started) return
  started = true
  const { settings } = useSettings()
  const tabs = useTabs()
  const ws = useWorkspaces()
  const last = new Map<number, HostStatus>()
  let allowed: Promise<boolean> | undefined

  // Asked once, the first time there is something to say.
  const permission = () => (allowed ??= (async () => {
    if (await isPermissionGranted()) return true
    return (await requestPermission()) === 'granted'
  })().catch(() => false))

  // Opening a session reads it.
  watch(() => tabs.activeSession.value?.sessionFile.value, f => f && unread.delete(f), { immediate: true })

  void host.onStatus((s) => {
    const prev = last.get(s.handle)
    if (s.phase === 'exited') last.delete(s.handle)
    else last.set(s.handle, s)
    if (s.sessionFile && s.phase === 'streaming') unread.delete(s.sessionFile)
    if (finishedUnseen(prev, s, tabs.activeSession.value?.handle.value)) unread.add(s.sessionFile!)
    const note = notificationFor(prev, s, {
      focused: document.hasFocus(),
      frontHandle: tabs.activeSession.value?.handle.value,
      prefs: settings.value.notifications,
      titleOf: file => (file ? ws.sessionByFile(file)?.title ?? undefined : undefined),
    })
    if (!note) return
    void permission().then(ok => ok && sendNotification(note)).catch((e: unknown) => logError(`Couldn't send a notification: ${errorText(e)}`))
  }).catch((e: unknown) => logError(`Couldn't listen for session status, so notifications are off: ${errorText(e)}`))
}
