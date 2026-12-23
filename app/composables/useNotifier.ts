// What other sessions did, said where the user is (`utils/notify.ts` decides, plans/W60 §3.2): a
// notice in ompi while it is in front, a system notification while it isn't, and a line in the
// list under the top row's bell either way. Also which sessions finished unseen (W48): their
// sidebar rows say so until opened.
import { reactive, watch } from 'vue'
import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification'
import { errorText, logError } from '~/utils/background'
import { focusing } from './useFocusMode'
import { host } from '~/utils/omp/host'
import type { HostStatus } from '~/utils/omp/types'
import { finishedUnseen, notificationFor } from '~/utils/notify'
import type { Notification } from '~/utils/notify'

/** Session files whose turn finished while another session was in front, until opened.
 *  shortcut: kept while the app runs; a restart forgets them. */
export const unread = reactive(new Set<string>())

/** A line in the bell's list. */
export interface Note extends Notification { id: number, handle: number, file: string | null, at: number, read: boolean }
/** The list, newest first (W60.D4: kept while ompi runs). */
export const notes = reactive<Note[]>([])
const KEPT = 50

/** Open the session a line is about: its tab if open, else its file. */
export function openNote(n: Note): void {
  const tabs = useTabs()
  const ws = useWorkspaces()
  const open = tabs.tabs.value.find(t => t.kind === 'session' && tabs.sessionOf(t.id)?.handle.value === n.handle)
  if (open) return tabs.activate(open.id)
  const meta = n.file ? ws.sessionByFile(n.file) : undefined
  const w = meta && ws.byPath(meta.cwd, meta.file)
  if (meta && w) tabs.openSession({ cwd: meta.cwd, workspaceId: w.id, file: meta.file })
}
export const markAllRead = (): void => notes.forEach(n => (n.read = true))
export const clearNotes = (): void => void notes.splice(0)

let started = false
let seq = 0

export function useNotifier(): void {
  if (started) return
  started = true
  const { settings } = useSettings()
  const tabs = useTabs()
  const ws = useWorkspaces()
  const toast = useToast()
  const last = new Map<number, HostStatus>()
  /** The notice in ompi still up for a session, by its handle. */
  const notices = new Map<number, string | number>()
  let allowed: Promise<boolean> | undefined

  // Asked once, the first time there is something to say.
  const permission = () => (allowed ??= (async () => {
    if (await isPermissionGranted()) return true
    return (await requestPermission()) === 'granted'
  })().catch(() => false))

  // Opening a session reads it, its lines, and its notice.
  watch(() => [tabs.activeSession.value?.sessionFile.value, tabs.activeSession.value?.handle.value] as const, ([f, h]) => {
    if (f) unread.delete(f)
    for (const n of notes) if (n.handle === h || (f && n.file === f)) n.read = true
    const up = h !== undefined ? notices.get(h) : undefined
    if (up !== undefined) {
      toast.remove(up)
      notices.delete(h!)
    }
  }, { immediate: true })

  function say(s: HostStatus, note: Notification): void {
    const n: Note = { ...note, id: ++seq, handle: s.handle, file: s.sessionFile, at: Date.now(), read: false }
    notes.unshift(n)
    notes.splice(KEPT)
    if (note.show === 'system') {
      void permission().then(ok => ok && sendNotification({ title: note.title, body: note.body })).catch((e: unknown) => logError(`Couldn't send a notification: ${errorText(e)}`))
    }
    else if (note.show === 'app') {
      const before = notices.get(s.handle)
      if (before !== undefined) toast.remove(before)
      // A question waits until it is opened or dismissed (W60.D2); a finished turn fades.
      const t = toast.add({
        'title': note.title,
        'description': note.body,
        'icon': note.kind === 'needs' ? 'i-lucide-message-circle-question' : 'i-lucide-circle-check',
        'duration': note.kind === 'needs' ? Infinity : 5000,
        'actions': [{ label: 'Open', color: 'neutral', variant: 'outline', onClick: () => openNote(n) }],
        'onUpdate:open': (open: boolean) => open || notices.delete(s.handle),
      })
      notices.set(s.handle, t.id)
    }
  }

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
      quiet: focusing.value,
      titleOf: file => (file ? ws.sessionByFile(file)?.title ?? undefined : undefined),
    })
    if (note) say(s, note)
  }).catch((e: unknown) => logError(`Couldn't listen for session status, so notifications are off: ${errorText(e)}`))
}
