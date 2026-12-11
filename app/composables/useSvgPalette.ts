// The theme's colours under the names drawings use (utils/svg.ts), read from the page's CSS and
// again whenever <html> changes: the colour mode is its class, the accent and layout its data
// attributes, the palette its style (W31). The series are hues that read in light and dark alike,
// the palette's own when it gives them.
import type { Ref } from 'vue'
import type { SvgPalette } from '~/utils/svg'

const SOURCE: SvgPalette = {
  fg: '--ui-text',
  muted: '--ui-text-muted',
  bg: '--ui-bg',
  border: '--ui-border-accented',
  surface: '--ui-bg-elevated',
  accent: '--ui-primary',
  success: '--ui-success',
  warning: '--ui-warning',
  error: '--ui-error',
  c1: '--series-1',
  c2: '--series-2',
  c3: '--series-3',
  c4: '--series-4',
  c5: '--series-5',
  c6: '--series-6',
}

let shared: Ref<SvgPalette> | undefined
export function useSvgPalette(): Readonly<Ref<SvgPalette>> {
  if (shared) return shared
  const read = (): SvgPalette => {
    const css = getComputedStyle(document.documentElement)
    return Object.fromEntries(Object.entries(SOURCE).map(([name, v]) => [name, css.getPropertyValue(v).trim() || 'currentColor'])) as SvgPalette
  }
  const palette = shallowRef(read())
  new MutationObserver(() => (palette.value = read())).observe(document.documentElement, { attributes: true })
  return (shared = palette)
}
