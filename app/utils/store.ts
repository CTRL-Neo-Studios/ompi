// ompi's stores (plans/W26-error-handling.md §3.5, W26.D7). The store plugin starts a store empty
// when its file can't be read, and its next save writes over the file: a store whose file is
// there but unreadable doesn't save for the rest of the run. A failed save goes to the log; two
// in a row are said. What is said goes through `storeTrouble`, once per store.
import { invoke } from '@tauri-apps/api/core'
import { load } from '@tauri-apps/plugin-store'
import type { Store } from '@tauri-apps/plugin-store'
import { shallowRef } from 'vue'
import { errorText, logError } from './background'

/** What each store holds, in the user's words. */
const HOLDS: Record<string, string> = {
  'tabs.json': 'your open tabs',
  'workspaces.json': 'your projects',
  'modes.json': 'your modes',
  'settings.json': 'your settings',
  'palettes.json': 'your palettes',
  'plugin-views.json': 'what plugin views kept',
}

/** Store troubles to say, one per store; `app/plugins/errors.client.ts` says each once. */
export const storeTrouble = shallowRef<{ name: string, title: string, text: string }[]>([])
export function tell(name: string, title: string, text: string): void {
  if (!storeTrouble.value.some(t => t.name === name)) storeTrouble.value = [...storeTrouble.value, { name, title, text }]
}

const opened = new Map<string, Promise<Store>>()

export function openStore(name: string): Promise<Store> {
  let p = opened.get(name)
  if (!p) {
    p = open(name)
    opened.set(name, p)
    p.catch(() => opened.delete(name))
  }
  return p
}

async function open(name: string): Promise<Store> {
  const [store, unreadable] = await Promise.all([
    load(name, { autoSave: false, defaults: {} }),
    invoke<string | null>('store_unreadable', { name }).catch(() => null),
  ])
  const holds = HOLDS[name] ?? name
  if (unreadable) {
    logError(`${name} couldn't be read, so it isn't saved this run: ${unreadable}`)
    tell(name, `Couldn't read ${holds}`, `ompi started without them, and leaves the file as it is until it starts again: ${unreadable}`)
  }
  const save = store.save.bind(store)
  let failed = 0
  // ponytail: replaced on the instance; the plugin has no hook for it.
  store.save = async () => {
    if (unreadable) return
    try {
      await save()
      failed = 0
    }
    catch (e) {
      logError(`Couldn't save ${name}: ${errorText(e)}`)
      if (++failed === 2) tell(name, `Couldn't save ${holds}`, `Twice in a row: ${errorText(e)}`)
    }
  }
  return store
}
