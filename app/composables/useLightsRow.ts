// The composer's dancing lights (plans/W62-shell-and-composer.md §3.3), drawn in a worker
// (`workers/lights.worker.ts`) so they move all the time without waking this thread or the field.
// Each composer hands its strip over once; the one whose session is in front is drawn. This side
// only tells the worker what changed: the caret and keys (`lifeState`, as the field hears them),
// omp's chunks and tools (`session.heard`), a send, how a run ended, the palette, and whether to
// run at all.
import { effectScope, onBeforeUnmount, onMounted, watch } from 'vue'
import type { Ref } from 'vue'
import type { Session } from '~/composables/useSession'
import { perfOff } from '~/utils/perf'
import type { RowInput } from '~/utils/composer-life'
import type { LightsMsg } from '~/workers/lights.worker'
import { lifeState, onLifeChange } from './useComposerLife'

let worker: Worker | undefined
let ids = 0
const post = (m: LightsMsg, options?: StructuredSerializeOptions) => worker?.postMessage(m, options)
/** This thread's `performance.now()` on the clock the worker keeps. */
const shared = (t: number) => (t ? performance.timeOrigin + t : 0)

/** The worker, made once, with what every strip shares: the palette, and whether to run. */
function start(): void {
  worker = new Worker(new URL('../workers/lights.worker.ts', import.meta.url), { type: 'module' })
  worker.onerror = e => logError(`The composer's lights stopped: ${e.message}`)
  const { settings } = useSettings()
  const field = useField()
  const still = matchMedia('(prefers-reduced-motion: reduce)')
  const run = () => post({
    type: 'run',
    // Behind another app, hidden, or turned off: the last frame stays, nothing is drawn.
    on: settings.value.composer.living && document.hasFocus() && !document.hidden && !perfOff('life') && !perfOff('lights'),
    still: still.matches,
  })
  // The shared worker outlives the first composer that mounted it.
  effectScope(true).run(() => {
    watch(() => settings.value.composer.living, run)
    watch(field.palettes, p => post({ type: 'palette', lit: p.lit, error: p.error }), { immediate: true })
  })
  for (const type of ['focus', 'blur'] as const) addEventListener(type, run)
  document.addEventListener('visibilitychange', run)
  still.addEventListener('change', run)
  run()
}

export function useLightsRow(canvas: Readonly<Ref<HTMLCanvasElement | null>>, session: Session, active: () => boolean): void {
  const id = ++ids
  let added = false
  let ro: ResizeObserver | undefined
  /** What the row answers to from this composer, on the worker's clock. */
  const told = (): Partial<RowInput> => ({
    focused: lifeState.focused,
    caret: lifeState.caret,
    typedAt: shared(lifeState.typedAt),
    typing: lifeState.typing,
    sentAt: shared(lifeState.sentAt),
    ending: lifeState.ending && { kind: lifeState.ending.kind, at: shared(lifeState.ending.at) },
  })
  const heard = () => ({ chunks: session.heard.chunks, toolAt: shared(session.heard.toolAt) })
  function tell(): void {
    if (added && active()) post({ type: 'input', input: told() })
  }
  const stopLife = onLifeChange(tell)

  onMounted(() => {
    const el = canvas.value
    // Without OffscreenCanvas (an old webview) there are no lights; nothing else changes.
    if (!el || !('transferControlToOffscreen' in el)) return
    if (!worker) start()
    const off = el.transferControlToOffscreen()
    post({ type: 'add', id, canvas: off }, { transfer: [off] })
    added = true
    ro = new ResizeObserver(([e]) => {
      const r = e!.contentRect
      post({ type: 'size', id, w: r.width, h: r.height, dpr: devicePixelRatio || 1 })
    })
    ro.observe(el)
    watch(active, (on) => {
      if (!on) return
      post({ type: 'front', id })
      post({ type: 'input', input: { ...told(), ...heard(), chunkAt: 0, running: session.streaming.value } })
      // omp's chunks and tools, as each batch of them arrives.
      session.heard.tick = () => active() && post({ type: 'input', input: { ...heard(), chunkAt: shared(performance.now()) } })
    }, { immediate: true })
    watch(() => session.streaming.value, running => active() && post({ type: 'input', input: { running } }))
  })
  onBeforeUnmount(() => {
    stopLife()
    ro?.disconnect()
    if (added) post({ type: 'drop', id })
    if (active()) session.heard.tick = undefined
  })
}
