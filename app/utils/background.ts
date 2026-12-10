import { invoke } from '@tauri-apps/api/core'

// Work started from a click or shortcut that nobody awaits. A rejected promise there would be
// an unhandled rejection the user never sees; route it to a visible report instead.

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** Write an error to ompi's log, for one the user needn't see (plans/W26-error-handling.md
 *  §3.1); also where the page's uncaught errors go. */
export function logError(text: string): void {
  invoke('log_error', { message: text }).catch(() => undefined)
}

export function background(task: () => unknown, report: (message: string) => void): void {
  try {
    const r = task()
    if (r && typeof (r as PromiseLike<unknown>).then === 'function') {
      Promise.resolve(r).catch((e: unknown) => report(errorText(e)))
    }
  }
  catch (e) {
    report(errorText(e))
  }
}
