// When a session the user isn't looking at needs them or finished, say so (plans/W60 §3.2): in
// ompi while it is in front, with a system notification while it isn't; a line in the list
// either way.
import type { HostStatus } from './omp/types'
import type { Settings } from './settings'

export interface NotifyContext {
  /** The app window has focus. */
  focused: boolean
  /** Process handle of the session in the front tab, if any. */
  frontHandle?: number
  prefs: Settings['notifications']
  /** Focus mode: a finished turn elsewhere is a line in the list, not a notice over the
   *  conversation (plans/W80-focus-mode.md). */
  quiet?: boolean
  /** The session's title, or undefined for an untitled one. */
  titleOf(file: string | null): string | undefined
}

/** `show`: a notice in ompi, a system notification, or neither (its switch is off): the list's
 *  line alone. */
export interface Notification { title: string, body: string, kind: 'needs' | 'finished', show?: 'app' | 'system' }

/** The notification for a status change, if one is due. `prev` is the session's last status. */
export function notificationFor(prev: HostStatus | undefined, next: HostStatus, ctx: NotifyContext): Notification | undefined {
  if (ctx.focused && next.handle === ctx.frontHandle) return undefined
  const title = ctx.titleOf(next.sessionFile) ?? 'A session'
  // Never both (W60.D3): ompi's own while it is in front, the system's while it isn't.
  const show = ctx.focused ? (ctx.prefs.inApp ? 'app' : undefined) : (ctx.prefs.system ? 'system' : undefined)
  if (ctx.prefs.needsInput && next.needsInput && !prev?.needsInput && next.phase !== 'exited') {
    return { title, body: 'Needs your answer to continue.', kind: 'needs', show }
  }
  if (ctx.prefs.finished && prev?.phase === 'streaming' && next.phase === 'idle' && !next.needsInput) {
    return { title, body: 'Finished its turn.', kind: 'finished', show: ctx.quiet && show === 'app' ? undefined : show }
  }
  return undefined
}

export type SessionSignal = 'Needs you' | 'Working' | 'Unread reply'
type Status = Pick<HostStatus, 'needsInput'> & { streaming: boolean, agents?: number }

/** The request card and the host status can arrive in either order. Neither can hide a question. */
export function sessionSignal(view: Status | undefined, host: Status | undefined, unread: boolean): SessionSignal | undefined {
  if (view?.needsInput || host?.needsInput) return 'Needs you'
  if (view?.streaming || host?.streaming || view?.agents) return 'Working'
  if (unread) return 'Unread reply'
}

/** A session finished its turn while the user was in another one (W48): its row says so until
 *  they open it. The window's focus doesn't count: the session in front is seen on coming back. */
export function finishedUnseen(prev: HostStatus | undefined, next: HostStatus, frontHandle: number | undefined): boolean {
  return prev?.phase === 'streaming' && next.phase === 'idle' && !next.needsInput && !!next.sessionFile && next.handle !== frontHandle
}
