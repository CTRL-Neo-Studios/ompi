// The perf probe (plans/PERFORMANCE.md M0), off unless asked for: `?perf` in the URL (browser and
// e2e; `?perf=hud`, `?perf=off:blur,field`, joined with `;`), or `OMPI_PERF` in the Tauri host's
// environment, which also hands over the runs to play and report. Off, nothing else loads and no
// listener or hook is added. `pre`, so `host.attach` is wrapped before any session attaches.
import { invoke } from '@tauri-apps/api/core'
import type { PerfConfig } from '~/utils/perf/probe'

export default defineNuxtPlugin({
  name: 'ompi-perf',
  enforce: 'pre',
  async setup(nuxtApp) {
    const param = new URLSearchParams(location.search).get('perf')
    let config: PerfConfig | null = null
    if (param === null) {
      try {
        config = await invoke<PerfConfig | null>('perf_config')
      }
      catch (e) {
        // Outside Tauri, and on a host without the command (the e2e host), the probe is just off.
        // A host that has it fails only on an unreadable `OMPI_PERF`: say so.
        if ('__TAURI_INTERNALS__' in window && !/not found/i.test(String(e))) console.error('[perf] OMPI_PERF:', e)
        return
      }
      if (!config) return
    }
    const { startProbe } = await import('~/utils/perf/probe')
    startProbe(nuxtApp, { build: import.meta.dev ? 'dev' : 'prod', param: param ?? '', config })
  },
})
