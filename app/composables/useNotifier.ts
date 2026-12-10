// System notifications for sessions the user isn't looking at (`utils/notify.ts` decides when).
import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification'
import { errorText, logError } from '~/utils/background'
import { host } from '~/utils/omp/host'
import type { HostStatus } from '~/utils/omp/types'
import { notificationFor } from '~/utils/notify'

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

  void host.onStatus((s) => {
    const prev = last.get(s.handle)
    if (s.phase === 'exited') last.delete(s.handle)
    else last.set(s.handle, s)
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
