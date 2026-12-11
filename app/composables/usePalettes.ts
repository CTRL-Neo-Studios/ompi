// Palettes of one's own (plans/W31-palettes.md §3.5), kept in `palettes.json` beside the
// settings, with a copy in localStorage so the window opens in them. The palette being edited is
// `preview`: it stands in for the stored one of the same id, so the app shows the change as it is
// made when that palette is in use.
import type { Store } from '@tauri-apps/plugin-store'
import { computed, ref, shallowRef } from 'vue'
import type { ComputedRef, Ref } from 'vue'
import { errorText, logError } from '~/utils/background'
import { BUILT_IN, readStored } from '~/utils/palettes'
import type { Palette } from '~/utils/palettes'
import { openStore } from '~/utils/store'

export interface PalettesApi {
  /** The built-in palettes, then one's own. */
  all: ComputedRef<Palette[]>
  own: Ref<Palette[]>
  preview: Ref<Palette | undefined>
  /** The palette `id`, or the preview standing in for it. */
  find(id: string): Palette | undefined
  /** Keep `list`, adding each or replacing the one of its id. */
  save(...list: Palette[]): Promise<void>
  remove(id: string): Promise<void>
}

const CACHE = 'ompi:palettes'
let shared: PalettesApi | undefined

export function usePalettes(): PalettesApi {
  if (shared) return shared
  const own = shallowRef<Palette[]>((() => {
    try {
      return readStored(JSON.parse(localStorage.getItem(CACHE) ?? '[]'))
    }
    catch {
      return []
    }
  })())
  const preview = ref<Palette>()
  let store: Store | undefined

  void (async () => {
    store = await openStore('palettes.json')
    own.value = readStored(await store.get('palettes'))
    localStorage.setItem(CACHE, JSON.stringify(own.value))
  })().catch((e: unknown) => logError(`Couldn't read the palettes: ${errorText(e)}`))

  async function keep(list: Palette[]): Promise<void> {
    own.value = list
    localStorage.setItem(CACHE, JSON.stringify(list))
    store ??= await openStore('palettes.json')
    await store.set('palettes', list)
    await store.save()
  }

  const all = computed(() => [...BUILT_IN, ...own.value])
  shared = {
    all,
    own,
    preview,
    find: id => (preview.value?.id === id ? preview.value : all.value.find(p => p.id === id)),
    remove: id => keep(own.value.filter(p => p.id !== id)),
    save: (...list) => keep([...own.value.map(p => list.find(n => n.id === p.id) ?? p), ...list.filter(n => !own.value.some(p => p.id === n.id))]),
  }
  return shared
}
