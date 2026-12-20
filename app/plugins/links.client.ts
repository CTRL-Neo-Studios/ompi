// Every link click in the window goes through `linkAction`: web links open in the user's
// browser, nothing navigates the app. Rust also refuses navigation away from the app (lib.rs).
import { openUrl } from '@tauri-apps/plugin-opener'
import { errorText } from '~/utils/background'
import { linkAction } from '~/utils/links'
import { githubRef } from '~/utils/omp/pulls'

export default defineNuxtPlugin(() => {
  const handle = (e: MouseEvent) => {
    if (e.defaultPrevented || (e.type === 'click' && e.button !== 0) || (e.type === 'auxclick' && e.button !== 1)) return
    const a = (e.target as Element | null)?.closest?.('a[href]')
    if (!(a instanceof HTMLAnchorElement)) return
    const raw = a.getAttribute('href') ?? ''
    const action = linkAction(raw, location.href)
    if (action === 'hash') return
    // Nuxt UI's link component routes in-app on click even when the default is prevented, so the
    // click must not reach it.
    e.preventDefault()
    e.stopImmediatePropagation()
    if (e.type === 'click' && !e.metaKey && !e.ctrlKey && /^(?:https|pr):\/\//i.test(raw) && githubRef(raw) && useTabs().activeSession.value?.caps.value.git) {
      openPull(raw)
      return
    }
    if (action === 'block') return
    openUrl(action.open).catch((err: unknown) => {
      useToast().add({ title: 'Couldn\'t open the link', description: errorText(err), color: 'error' })
    })
  }
  document.addEventListener('click', handle, true)
  document.addEventListener('auxclick', handle, true)
})
