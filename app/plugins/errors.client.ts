// Errors nobody caught (plans/W26-error-handling.md §3.2, W26.D2): thrown in a view or a watcher,
// a promise that failed with nobody waiting on it, a script error. Each goes to ompi's log; one
// not seen before in this run is also said once, as it needs the user. Trouble with ompi's own
// stores is said here too (W26.D7). And the heartbeat the host watches to notice a frozen page
// (W26.D4).
import { invoke } from '@tauri-apps/api/core'
import { errorText, logError } from '~/utils/background'
import { copyDetails } from '~/utils/details'
import { storeTrouble } from '~/utils/store'

/** Not failures: the browser reporting a layout loop that settled by itself. */
const BENIGN = /^ResizeObserver loop/

export default defineNuxtPlugin((nuxtApp) => {
  if (!('__TAURI_INTERNALS__' in window)) return
  const toast = useToast()
  const said = new Set<string>()

  function caught(e: unknown, where: string): void {
    const text = errorText(e)
    if (BENIGN.test(text)) return
    const details = `${where}: ${text}${e instanceof Error && e.stack ? `\n${e.stack}` : ''}`
    logError(details)
    if (said.has(text)) return
    said.add(text)
    toast.add({
      title: 'Something in ompi went wrong',
      description: text,
      color: 'error',
      duration: 0,
      actions: [
        { label: 'Copy details', color: 'neutral', variant: 'outline', onClick: () => void copyDetails(details) },
        { label: 'Reload', color: 'neutral', variant: 'ghost', onClick: () => location.reload() },
      ],
    })
  }

  nuxtApp.hook('vue:error', (e, _instance, info) => caught(e, `In a view (${info})`))
  window.addEventListener('error', ev => caught(ev.error ?? ev.message, 'Script error'))
  window.addEventListener('unhandledrejection', ev => caught(ev.reason, 'Nobody waited on this'))
  setInterval(() => void invoke('heartbeat').catch(() => undefined), 2000)
  let told = 0
  watch(storeTrouble, (list) => {
    for (const t of list.slice(told)) toast.add({ title: t.title, description: t.text, color: 'warning', duration: 0 })
    told = list.length
  }, { immediate: true })
})
