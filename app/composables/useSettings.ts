// ompi's own settings (`settings.json`, see utils/settings.ts). Appearance is applied to the
// document as soon as it is known (plans/W31-palettes.md): the palette of the time of day as
// variables on <html> and as Nuxt's color mode (its `dark` class), the accent as Nuxt UI's primary
// colour, the layout as `data-preset` for the stylesheet to key off, and the time as `data-time`.
import type { Store } from '@tauri-apps/plugin-store'
import { computed, ref, watchEffect } from 'vue'
import type { ComputedRef, Ref } from 'vue'
import { errorText, logError } from '~/utils/background'
import { BUILT_IN, defaultCode, paletteLook } from '~/utils/palettes'
import type { Palette } from '~/utils/palettes'
import { DEFAULT_SETTINGS, parseSettings } from '~/utils/settings'
import { codeThemes } from '~/utils/shiki-worker'
import { openStore } from '~/utils/store'
import type { Settings } from '~/utils/settings'

export interface SettingsApi {
  settings: Ref<Settings>
  ready: Promise<void>
  update<K extends keyof Settings>(section: K, patch: Partial<Settings[K]>): Promise<void>
  /** Whether the night's palette is the one in use. */
  night: ComputedRef<boolean>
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

  // A store that can't be read is said by `openStore`; one that can't be opened shows the
  // defaults, and goes to the log.
  const ready = (async () => {
    const s = await openStore('settings.json')
    store = s
    settings.value = parseSettings(Object.fromEntries(await Promise.all(Object.keys(DEFAULT_SETTINGS).map(async k => [k, await s.get(k)] as const))))
  })().catch((e: unknown) => logError(`Couldn't read the settings: ${errorText(e)}`))

  async function update<K extends keyof Settings>(section: K, patch: Partial<Settings[K]>): Promise<void> {
    settings.value = parseSettings({ ...settings.value, [section]: { ...settings.value[section], ...patch } })
    store ??= await openStore('settings.json')
    await store.set(section, settings.value[section])
    await store.save()
  }

  // Apply appearance.
  const colorMode = useColorMode()
  const appConfig = useAppConfig()
  const palettes = usePalettes()
  const media = matchMedia('(prefers-color-scheme: dark)')
  const systemNight = ref(media.matches)
  media.addEventListener('change', e => (systemNight.value = e.matches))
  const isNight = computed(() => settings.value.appearance.mode === 'night' || (settings.value.appearance.mode === 'system' && systemNight.value))
  let applied: string[] = []
  let code = ''
  watchEffect(() => {
    const a = settings.value.appearance
    const night = isNight.value
    localStorage.setItem(CACHE, JSON.stringify(a))
    // A palette that was deleted gives way to the built-in Light or Dark.
    const palette = (when: boolean) => palettes.find(when ? a.night : a.day) ?? BUILT_IN[when ? 1 : 0]!
    const p = palette(night)
    const look = paletteLook(p, a.accent)
    const root = document.documentElement
    for (const k of applied) if (!(k in look.vars)) root.style.removeProperty(k)
    for (const [k, v] of Object.entries(look.vars)) root.style.setProperty(k, v)
    applied = Object.keys(look.vars)
    const mode = p.dark ? 'dark' : 'light'
    if (colorMode.preference !== mode) colorMode.preference = mode
    appConfig.ui.colors.primary = look.primary
    root.dataset.preset = a.layout
    root.dataset.accent = look.accent
    root.dataset.time = night ? 'night' : 'day'
    // Code is highlighted in the day's theme and the night's; Shiki's own pair needs no asking.
    const theme = (q: Palette) => q.code ?? defaultCode(q.dark)
    const [light, dark] = [theme(palette(false)), theme(palette(true))]
    if (`${light}:${dark}` !== code) {
      code = `${light}:${dark}`
      codeThemes.value = light === defaultCode(false) && dark === defaultCode(true) ? undefined : { light, dark }
    }
  })

  shared = { settings, ready, update, night: isNight }
  return shared
}
