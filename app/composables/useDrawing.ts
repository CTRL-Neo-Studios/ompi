// A ```svg drawing or a ```mermaid diagram as a picture (plans/W13 §3), in a reply (`OmpPre`) and
// in a document (`DocumentDrawing`). The diagram is drawn with beautiful-mermaid, loaded on first
// use. As an <img> a drawing runs no script and loads nothing.
import { svgImage, svgTitle } from '~/utils/svg'

export function useDrawing(drawing: () => string | undefined, diagram: () => string | undefined) {
  const palette = useSvgPalette()
  /** An <img> needs well-formed XML; models often slip (a repeated attribute, a stray `&`). The
   *  second try reads the drawing as HTML does, forgivingly, and writes it back out as XML. */
  const repaired = ref(false)
  const failed = ref(false)

  /** The diagram as SVG, in the theme's colours. A block still streaming or being typed changes
   *  often and fails to parse half-written, so it is drawn once its text has rested for a moment. */
  const diagramSvg = ref<string>()
  let rest: ReturnType<typeof setTimeout> | undefined
  watch([diagram, palette], ([text, p]) => {
    clearTimeout(rest)
    if (!text) return void (diagramSvg.value = undefined)
    rest = setTimeout(async () => {
      try {
        const { renderMermaidSVGAsync } = await import('beautiful-mermaid')
        const svg = await renderMermaidSVGAsync(text, { bg: p.bg, fg: p.fg, accent: p.accent, transparent: true, font: 'system-ui, sans-serif' })
        if (diagram() === text) {
          diagramSvg.value = svg
          failed.value = false
        }
      }
      catch {
        if (diagram() === text) failed.value = true
      }
    }, 250)
  }, { immediate: true })
  onBeforeUnmount(() => clearTimeout(rest))

  const source = computed(() => {
    const svgText = drawing() ?? diagramSvg.value
    if (!svgText || !repaired.value) return svgText
    const svg = new DOMParser().parseFromString(svgText, 'text/html').querySelector('svg')
    return svg ? new XMLSerializer().serializeToString(svg) : undefined
  })
  // A diagram's SVG defines its own colour variables from the ones it was given, so it isn't themed again.
  const src = computed(() => (source.value ? svgImage(source.value, palette.value, !!drawing()) : undefined))
  const alt = computed(() => {
    const d = drawing()
    return d ? svgTitle(d) ?? 'Drawing' : 'Diagram'
  })
  watch(drawing, () => (repaired.value = failed.value = false))
  /** The <img> couldn't show it: try once more, repaired, then give up. */
  function broken(): void {
    if (repaired.value) failed.value = true
    else repaired.value = true
  }
  return { src, alt, failed, broken }
}
