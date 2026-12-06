// ompi's own settings (`settings.json`, see utils/settings.ts). Appearance is applied to
// the document as soon as it is known: the theme through Nuxt's color mode, the accent as Nuxt UI's
// primary color, and the preset as `data-preset` on <html> for the stylesheet to key off.
import { load } from '@tauri-apps/plugin-store'
import type { Store } from '@tauri-apps/plugin-store'
import { ref, watch } from 'vue'
import type { Ref } from 'vue'
import { DEFAULT_SETTINGS, parseSettings } from '~/utils/settings'
import type { Settings } from '~/utils/settings'

export interface SettingsApi {
  settings: Ref<Settings>
  ready: Promise<void>
  update<K extends keyof Settings>(section: K, patch: Partial<Settings[K]>): Promise<void>
}

/** A copy of the appearance in localStorage, read synchronously so the first paint is right. */
const CACHE = 'ompi:appearance'
let shared: SettingsApi | undefined

export function useSettings(): SettingsApi {
  if (shared) return shared
  const cached = (() => {
    try {
      return parseSettings({ appearance: JSON.parse(localStorage.getItem(CACHE) ?? 'null') })
    }
    catch {
      return DEFAULT_SETTINGS
    }
  })()
  const settings = ref<Settings>(cached)
  let store: Store | undefined

  const ready = (async () => {
    const s = await load('settings.json', { autoSave: false, defaults: {} })
    store = s
    settings.value = parseSettings(Object.fromEntries(await Promise.all(Object.keys(DEFAULT_SETTINGS).map(async k => [k, await s.get(k)] as const))))
  })().catch(() => undefined)

  async function update<K extends keyof Settings>(section: K, patch: Partial<Settings[K]>): Promise<void> {
    settings.value = parseSettings({ ...settings.value, [section]: { ...settings.value[section], ...patch } })
    store ??= await load('settings.json', { autoSave: false, defaults: {} })
    await store.set(section, settings.value[section])
    await store.save()
  }

  // Apply appearance.
  const colorMode = useColorMode()
  const appConfig = useAppConfig()
  watch(() => settings.value.appearance, (a) => {
    localStorage.setItem(CACHE, JSON.stringify(a))
    if (colorMode.preference !== a.theme) colorMode.preference = a.theme
    appConfig.ui.colors.primary = a.accent === 'mono' ? 'neutral' : a.accent
    document.documentElement.dataset.preset = a.preset
    document.documentElement.dataset.accent = a.accent
  }, { immediate: true, deep: true })
  // The palette's light/dark actions change color mode directly: keep the setting in step.
  watch(() => colorMode.preference, (theme) => {
    if (theme !== settings.value.appearance.theme && (theme === 'system' || theme === 'light' || theme === 'dark')) {
      void update('appearance', { theme })
    }
  })

  shared = { settings, ready, update }
  return shared
}
