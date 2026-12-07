// The theme's colours under the names drawings use (utils/svg.ts), read from the page's CSS and
// again whenever <html> changes: the colour mode is its class, the accent and preset its data
// attributes. The series are fixed hues that read in light and dark alike.
import type { Ref } from 'vue'
import type { Palette } from '~/utils/svg'

const SOURCE: Palette = {
  fg: '--ui-text',
  muted: '--ui-text-muted',
  border: '--ui-border-accented',
  surface: '--ui-bg-elevated',
  accent: '--ui-primary',
  success: '--ui-success',
  warning: '--ui-warning',
  error: '--ui-error',
  c1: '--ui-color-blue-500',
  c2: '--ui-color-emerald-500',
  c3: '--ui-color-amber-500',
  c4: '--ui-color-rose-500',
  c5: '--ui-color-violet-500',
  c6: '--ui-color-cyan-500',
}

let shared: Ref<Palette> | undefined
export function useSvgPalette(): Readonly<Ref<Palette>> {
  if (shared) return shared
  const read = (): Palette => {
    const css = getComputedStyle(document.documentElement)
    return Object.fromEntries(Object.entries(SOURCE).map(([name, v]) => [name, css.getPropertyValue(v).trim() || 'currentColor'])) as Palette
  }
  const palette = shallowRef(read())
  new MutationObserver(() => (palette.value = read())).observe(document.documentElement, { attributes: true })
  return (shared = palette)
}
