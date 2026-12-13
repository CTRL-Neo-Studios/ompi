// When a session the user isn't looking at needs them, say so with a system notification.
import type { HostStatus } from './omp/types'
import type { Settings } from './settings'

export interface NotifyContext {
  /** The app window has focus. */
  focused: boolean
  /** Process handle of the session in the front tab, if any. */
  frontHandle?: number
  prefs: Settings['notifications']
  /** The session's title, or undefined for an untitled one. */
  titleOf(file: string | null): string | undefined
}

export interface Notification { title: string, body: string }

/** The notification for a status change, if one is due. `prev` is the session's last status. */
export function notificationFor(prev: HostStatus | undefined, next: HostStatus, ctx: NotifyContext): Notification | undefined {
  if (ctx.focused && next.handle === ctx.frontHandle) return undefined
  const title = ctx.titleOf(next.sessionFile) ?? 'A session'
  if (ctx.prefs.needsInput && next.needsInput && !prev?.needsInput && next.phase !== 'exited') {
    return { title, body: 'Needs your answer to continue.' }
  }
  if (ctx.prefs.finished && prev?.phase === 'streaming' && next.phase === 'idle' && !next.needsInput) {
    return { title, body: 'Finished its turn.' }
  }
  return undefined
}

/** A session finished its turn while the user was in another one (W48): its row says so until
 *  they open it. The window's focus doesn't count: the session in front is seen on coming back. */
export function finishedUnseen(prev: HostStatus | undefined, next: HostStatus, frontHandle: number | undefined): boolean {
  return prev?.phase === 'streaming' && next.phase === 'idle' && !next.needsInput && !!next.sessionFile && next.handle !== frontHandle
}
