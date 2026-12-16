// Each composer hands its strip to the worker once. Only edits in the active one light it.
import { effectScope, onBeforeUnmount, onMounted, watch } from 'vue'
import type { Ref } from 'vue'
import { perfOff } from '~/utils/perf'
import { rowOpacity } from '~/utils/composer-life'
import type { LightsMsg } from '~/workers/lights.worker'
import { lifeState, onLifeChange } from './useComposerLife'

let worker: Worker | undefined
let ids = 0
let enabled = false
const post = (m: LightsMsg, options?: StructuredSerializeOptions) => worker?.postMessage(m, options)

function start(): void {
  worker = new Worker(new URL('../workers/lights.worker.ts', import.meta.url), { type: 'module' })
  worker.onerror = e => logError(`The composer's lights stopped: ${e.message}`)
  const { settings } = useSettings()
  const field = useField()
  const still = matchMedia('(prefers-reduced-motion: reduce)')
  const update = () => {
    enabled = settings.value.composer.living && !still.matches && document.hasFocus() && !document.hidden && !perfOff('life') && !perfOff('lights')
    if (!enabled) post({ type: 'stop' })
  }
  // The shared worker outlives the first composer that mounted it.
  effectScope(true).run(() => {
    watch(() => settings.value.composer.living, update)
    watch([field.colours, () => settings.value.appearance.layout], ([lit, layout]) => {
      post({ type: 'palette', lit, pixels: layout === 'digitization' })
    }, { immediate: true })
  })
  for (const type of ['focus', 'blur'] as const) addEventListener(type, update)
  document.addEventListener('visibilitychange', update)
  still.addEventListener('change', update)
  update()
}

export function useLightsRow(canvas: Readonly<Ref<HTMLCanvasElement | null>>, active: () => boolean): void {
  const id = ++ids
  let ro: ResizeObserver | undefined
  let stopLife: (() => void) | undefined
  onMounted(() => {
    const el = canvas.value
    if (!el || !('transferControlToOffscreen' in el)) return
    if (!worker) start()
    const off = el.transferControlToOffscreen()
    post({ type: 'add', id, canvas: off }, { transfer: [off] })
    ro = new ResizeObserver(([e]) => {
      const r = e!.contentRect
      post({ type: 'size', id, w: r.width, h: r.height, dpr: devicePixelRatio || 1 })
    })
    ro.observe(el)
    watch(active, (on) => {
      if (!on) post({ type: 'stop', id })
    })
    stopLife = onLifeChange(() => {
      if (!enabled || !active()) return
      const { focused, typedAt, typing, caret } = lifeState
      if (!focused || !typedAt) return post({ type: 'stop', id })
      if (!rowOpacity(performance.now() - typedAt) || !el.parentElement?.contains(document.activeElement)) return
      post({ type: 'input', id, typedAt: performance.timeOrigin + typedAt, typing, caret })
    })
  })
  onBeforeUnmount(() => {
    stopLife?.()
    ro?.disconnect()
    if (ro) post({ type: 'drop', id })
  })
}
