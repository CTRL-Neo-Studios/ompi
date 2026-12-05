// Dev-only browser end-to-end mode. `bun run e2e` prints a URL like
// http://localhost:3000/?e2e=ws://127.0.0.1:PORT/TOKEN; opening it routes IPC to that host.
// The address is kept for the tab's lifetime so a reload reconnects even if the query is gone.
export default defineNuxtPlugin({
  name: 'ompi-e2e',
  enforce: 'pre',
  async setup() {
    if (!import.meta.dev) return
    const KEY = 'ompi-e2e:url'
    const fromQuery = new URLSearchParams(location.search).get('e2e')
    if (fromQuery) sessionStorage.setItem(KEY, fromQuery)
    const url = fromQuery ?? sessionStorage.getItem(KEY)
    if (!url) return
    const { installE2eIpc } = await import('~/utils/e2e/ipc')
    await installE2eIpc(url)
  },
})
