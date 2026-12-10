// Custom modes and which mode each session uses, kept in ompi's store (`modes.json`).
import type { Store } from '@tauri-apps/plugin-store'
import { computed, ref } from 'vue'
import type { ComputedRef, Ref } from 'vue'
import type { Mode } from '~/utils/modes'
import { BUILD, allModes, cleanMode } from '~/utils/modes'
import { errorText, logError } from '~/utils/background'
import { openStore } from '~/utils/store'

export interface Modes {
  custom: Ref<Mode[]>
  all: ComputedRef<Mode[]>
  /** Resolves once the store is read; sessions wait for it so they start in their mode. */
  ready: Promise<void>
  save(mode: Mode): Promise<Mode>
  remove(id: string): Promise<void>
  /** The mode a session file last used; Build when none or when that mode was deleted. */
  modeFor(file: string | undefined): Mode
  recordActive(file: string, id: string): Promise<void>
}

let shared: Modes | undefined

export function useModes(): Modes {
  if (shared) return shared
  const custom = ref<Mode[]>([])
  let activeByFile: Record<string, string> = {}
  let store: Store | undefined
  /** Why the modes couldn't be read; until they are, saving would write an empty list over them. */
  let unread: string | undefined
  const all = computed(() => allModes(custom.value))

  async function persist(): Promise<void> {
    if (unread) throw new Error(`Your modes couldn't be read, so ompi leaves them as they are: ${unread}`)
    store ??= await openStore('modes.json')
    await store.set('custom', custom.value)
    await store.set('activeByFile', activeByFile)
    await store.save()
  }

  const ready = (async () => {
    store = await openStore('modes.json')
    custom.value = (await store.get<Mode[]>('custom')) ?? []
    activeByFile = (await store.get<Record<string, string>>('activeByFile')) ?? {}
  })().catch((e: unknown) => {
    unread = errorText(e)
    logError(`Couldn't read the modes: ${unread}`)
  })

  shared = {
    custom,
    all,
    ready,
    async save(mode) {
      const clean = cleanMode(mode, custom.value)
      custom.value = custom.value.some(m => m.id === clean.id) ? custom.value.map(m => (m.id === clean.id ? clean : m)) : [...custom.value, clean]
      await persist()
      return clean
    },
    async remove(id) {
      custom.value = custom.value.filter(m => m.id !== id)
      await persist()
    },
    modeFor: file => (file ? all.value.find(m => m.id === activeByFile[file]) : undefined) ?? BUILD,
    async recordActive(file, id) {
      if (activeByFile[file] === id) return
      activeByFile = { ...activeByFile, [file]: id }
      await persist()
    },
  }
  return shared
}
