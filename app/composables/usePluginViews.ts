// The views plugins bring into a session's sidebar (plans/W24-creator-mode.md §3.4): those the
// plugins switched on declare in `package.json` under `ompi.views`, as the host lists them. Read
// once, and again after each change to the plugins (`usePluginChanges().generation`).
import { ref, watch } from 'vue'
import { host } from '~/utils/omp/host'
import { errorText, logError } from '~/utils/background'

export interface OpenableView {
  /** `<plugin>/<id>`: how a view is asked for and keyed. */
  key: string
  plugin: string
  /** The plugin's folder. */
  dir: string
  id: string
  title: string
  icon: string
}

const views = ref<OpenableView[]>([])
let watching = false

async function load(): Promise<void> {
  const list = await host.pluginList().catch((e: unknown) => logError(`Couldn't list the plugins' views: ${errorText(e)}`))
  if (!list) return
  views.value = list.npm.filter(p => p.enabled).flatMap(p => (p.views ?? []).map(v => ({
    key: `${p.name}/${v.id}`,
    plugin: p.name,
    dir: p.path,
    id: v.id,
    title: v.title,
    icon: v.icon ?? 'i-lucide-panel-right',
  })))
}

export function usePluginViews() {
  if (!watching) {
    watching = true
    watch(usePluginChanges().generation, () => void load(), { immediate: true })
  }
  return { views, byKey: (key: string) => views.value.find(v => v.key === key), reload: load }
}
