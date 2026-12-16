// One canvas in front. Technical draws the window; Clean and Digitization draw the composer.
// Geometry changes are observed, never polled by the animation loop.
import { ref, shallowRef, watch } from 'vue'
import type { Ref, ShallowRef } from 'vue'
import { advance, glowField, palette, smooth, tint, wave } from '~/utils/field'
import type { Calm, Motion } from '~/utils/field'
import { Matrix, SEND_MS } from '~/utils/composer-life'
import { perfOff } from '~/utils/perf'
import { lifeState, onLifeChange } from './useComposerLife'
import { useSettings } from './useSettings'

export interface FieldApi {
  /** The field is showing in the composer, rim and meter. */
  on: Ref<boolean>
  /** Ticks a few times a second, for DOM that recolours on a slower beat than the canvas. */
  beat: Ref<number>
  /** The band colour for intensity `t` at the current palette. */
  colour: (t: number) => string
  /** The accent palette shared with the dancing lights. */
  colours: ShallowRef<string[]>
  /** The field's height at a window point, now. */
  sample: (x: number, y: number) => number
  /** Follow the active composer inside `panel`, or draw into `canvas` in Technical. */
  mount: (canvas: HTMLCanvasElement, panel: HTMLElement) => () => void
  /** Wake the field once, as a view enters (QoL1 §3.4): brighter and quicker for about a second. */
  pulse: () => void
}

const FRAME_MS = 40
/** Between interactions the rim still moves. Once it sleeps, only the soft glow drifts. */
const REST_MS = 100
const DRIFT_MS = 250
/** With reduced motion the clock is stopped: frames only follow the layout. */
const STILL_MS = 500
const BEAT_MS = 240
/** Stop the window, rim and meter after inactivity. Only the composer's glow drifts. */
const IDLE_MS = 5000
/** Elements whose arrival or removal changes what the field draws around. */
const TRACKED = '.island, .composer'
let shared: FieldApi | undefined

/** The accent as sRGB bytes, read through a probe element and a 1×1 canvas so any CSS colour
 *  syntax (Tailwind's oklch included) comes back as plain RGB. */
function accentRgb(probe: HTMLElement, scratch: CanvasRenderingContext2D): [number, number, number] {
  scratch.clearRect(0, 0, 1, 1)
  scratch.fillStyle = getComputedStyle(probe).color
  scratch.fillRect(0, 0, 1, 1)
  const [r, g, b] = scratch.getImageData(0, 0, 1, 1).data
  return [r ?? 128, g ?? 128, b ?? 128]
}

/** Bake one soft spot per colour, not a blur pass over the editor on every frame. */
function gaussian(rgb: readonly number[]): HTMLCanvasElement {
  const stamp = document.createElement('canvas')
  stamp.width = stamp.height = 128
  const c = stamp.getContext('2d')!
  const gradient = c.createRadialGradient(64, 64, 0, 64, 64, 64)
  for (let i = 0; i <= 24; i++) {
    const t = i / 24
    gradient.addColorStop(t, `rgba(${rgb},${Math.exp(-6.125 * t * t)})`)
  }
  c.fillStyle = gradient
  c.fillRect(0, 0, 128, 128)
  return stamp
}

export function useField(): FieldApi {
  if (shared) return shared
  const on = ref(false)
  const beat = ref(0)
  const colours = shallowRef<string[]>(palette([128, 128, 128], true))
  let motion: Motion = { energy: 0, clock: 0 }
  /** A one-off wake (`pulse`), 1 falling to 0 over about a second: brighter, quicker. */
  let kick = 0
  let wakeMounted: (() => void) | undefined
  const tabs = useTabs()

  const api: FieldApi = {
    on,
    beat,
    colour: t => tint(colours.value, t),
    colours,
    sample: (x, y) => wave(x, y, motion.clock),
    mount(canvas, panel) {
      const ctx = canvas.getContext('2d')
      if (!ctx) return () => {}
      const root = document.documentElement
      const probe = document.createElement('span')
      probe.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;color:var(--ui-primary)'
      probe.setAttribute('aria-hidden', 'true')
      panel.append(probe)
      // The living composer's failure takes the error colour (W59.D4).
      const errorProbe = probe.cloneNode() as HTMLElement
      errorProbe.style.color = 'var(--ui-error)'
      panel.append(errorProbe)
      let errorColours = colours.value
      let spot: HTMLCanvasElement
      let errorSpot: HTMLCanvasElement
      const scratch = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
      const still = matchMedia('(prefers-reduced-motion: reduce)')
      const shell = panel.closest('.shell')
      const left = shell?.querySelector<HTMLElement>('.side:first-child') ?? undefined
      const right = shell?.querySelector<HTMLElement>('.side.right') ?? undefined
      const busy = () => !!tabs.activeSession.value?.streaming.value
      let paletteKey = ''
      let paletteDue = true
      let frame = 0
      let last = 0
      let beatAt = 0
      let raf = 0
      /** Waits out the rest of a frame at a throttled rate; a rAF chain would wake the webview
       *  60 times a second to draw four. */
      let timer = 0
      let inputAt = performance.now()

      const { settings } = useSettings()
      const composerField = () => root.dataset.preset === 'clean' || root.dataset.preset === 'digitization'
      const living = () => settings.value.composer.living && composerField() && !perfOff('life')
      const swarm = new Matrix()
      let lifeBusy = false

      // Cached geometry. `refs`: the set of islands may have changed; `dirty`: some rect may have
      // moved. `shown` is each element's last ResizeObserver size: a pane hidden by `v-show`
      // reports 0 × 0, which picks the active tab's island without touching layout.
      let refs = true
      let dirty = true
      let W = innerWidth
      let H = innerHeight
      let islands: HTMLElement[] = []
      const watched = new Set<Element>()
      const shown = new WeakMap<Element, boolean>()
      let p = new DOMRect()
      let island: HTMLElement | undefined
      let matrix: CanvasRenderingContext2D | null | undefined
      let islandRect: DOMRect | undefined
      let composerRect: DOMRect | undefined
      let headerRect: DOMRect | undefined
      let leftRect: DOMRect | undefined
      let rightRect: DOMRect | undefined
      function wake() {
        clearTimeout(timer)
        if (!raf) raf = requestAnimationFrame(draw)
      }
      // Interrupt even a partially elapsed drift frame when the target changes.
      function follow() {
        lifeBusy = true
        wake()
      }
      const stopLife = onLifeChange(follow)
      // Remember the position even when the caret owns attention. Blur can hand it over
      // without a new pointer event. Recheck containment if the composer moves.
      let pointerX = -1
      let pointerY = -1
      function locatePointer() {
        const r = composerRect
        if (r?.width && r.height && pointerX >= r.left && pointerX < r.right && pointerY >= r.top && pointerY < r.bottom) {
          const point = lifeState.pointer ??= { x: 0, y: 0 }
          point.x = (pointerX - r.left) / r.width
          point.y = (pointerY - r.top) / r.height
        }
        else lifeState.pointer = undefined
      }
      function pointerNear(e?: PointerEvent) {
        const inside = e && e.pointerType !== 'touch' && e.target instanceof Node && matrix?.canvas.parentElement?.contains(e.target)
        if (!inside && pointerX < 0) return
        pointerX = inside ? e.clientX : -1
        pointerY = inside ? e.clientY : -1
        locatePointer()
        if (!lifeState.focused && !still.matches && living()) follow()
      }
      function input() {
        const resting = performance.now() - inputAt >= IDLE_MS
        inputAt = performance.now()
        if (resting) wake()
      }
      function moved() {
        dirty = true
        wake()
      }
      const ro = new ResizeObserver((entries) => {
        for (const e of entries) shown.set(e.target, e.contentRect.width > 0 || e.contentRect.height > 0)
        moved()
      })
      function observe(el: Element | null) {
        if (el && !watched.has(el)) {
          watched.add(el)
          ro.observe(el)
        }
      }
      for (const el of [panel, left, right]) observe(el ?? null)

      // Streaming adds nodes every frame; only an added or removed island or composer matters,
      // and checking the added subtrees is cheap next to querying the whole panel.
      const structure = new MutationObserver((records) => {
        if (refs) return
        let removed = false
        for (const r of records) {
          for (const n of r.addedNodes) {
            if (n instanceof Element && (n.matches(TRACKED) || n.querySelector(TRACKED))) {
              refs = true
              return moved()
            }
          }
          removed ||= r.removedNodes.length > 0
        }
        if (removed && [...watched].some(e => !e.isConnected)) {
          refs = true
          moved()
        }
      })
      structure.observe(panel, { childList: true, subtree: true })
      // Layout, palette and accent: the palette's variables are <html>'s style (W31); a Tailwind
      // accent's land in a `<style>` in the head a moment after `data-accent` changes, so the head
      // is watched too.
      const theme = new MutationObserver(() => {
        paletteDue = true
        moved()
      })
      theme.observe(root, { attributes: true, attributeFilter: ['class', 'style', 'data-preset', 'data-accent'] })
      theme.observe(document.head, { childList: true, subtree: true, characterData: true })

      const listening = new AbortController()
      const signal = listening.signal
      panel.addEventListener('scroll', moved, { capture: true, passive: true, signal })
      addEventListener('resize', () => {
        W = innerWidth
        H = innerHeight
        moved()
      }, { passive: true, signal })
      addEventListener('focus', wake, { signal })
      addEventListener('blur', () => {
        pointerNear()
        wake()
      }, { signal })
      addEventListener('pointermove', pointerNear, { capture: true, passive: true, signal })
      addEventListener('pointerover', pointerNear, { capture: true, passive: true, signal })
      document.documentElement.addEventListener('pointerleave', () => pointerNear(), { signal })
      document.addEventListener('visibilitychange', wake, { signal })
      still.addEventListener('change', wake, { signal })
      for (const type of ['pointermove', 'pointerdown', 'keydown', 'wheel'] as const) addEventListener(type, input, { capture: true, passive: true, signal })
      panel.addEventListener('scroll', input, { capture: true, passive: true, signal })
      const stopBusy = watch(busy, wake)
      const stopLiving = watch(() => settings.value.composer.living, wake)

      function collect() {
        refs = false
        for (const el of watched) {
          if (!el.isConnected) {
            ro.unobserve(el)
            watched.delete(el)
          }
        }
        islands = [...panel.querySelectorAll<HTMLElement>('.island')]
        for (const el of islands) {
          observe(el)
          observe(el.querySelector('.composer'))
        }
      }

      /** The one layout read: only when something moved, before this frame writes anything. */
      function measure(technical: boolean) {
        if (refs) collect()
        dirty = false
        island = islands.find(e => shown.get(e))
        const composer = island?.querySelector<HTMLElement>('.composer')
        matrix = composer?.querySelector<HTMLCanvasElement>('canvas.field-under.matrix')?.getContext('2d')
        if (technical) p = panel.getBoundingClientRect()
        islandRect = island?.getBoundingClientRect()
        composerRect = composer?.getBoundingClientRect()
        locatePointer()
        headerRect = technical ? panel.querySelector(':scope > header')?.getBoundingClientRect() : undefined
        leftRect = technical ? left?.getBoundingClientRect() : undefined
        rightRect = technical ? right?.getBoundingClientRect() : undefined
      }

      function refreshPalette() {
        paletteDue = false
        const dark = root.classList.contains('dark')
        const key = `${getComputedStyle(probe).color}|${dark}`
        if (key === paletteKey) return
        paletteKey = key
        const accent = accentRgb(probe, scratch)
        const error = accentRgb(errorProbe, scratch)
        colours.value = palette(accent, dark)
        errorColours = palette(error, dark)
        spot = gaussian(accent)
        errorSpot = gaussian(error)
      }

      // `--rim` is written only when its value or its island changes.
      let rimOn: HTMLElement | undefined
      let rimFailed = false
      let rimValue = ''
      function rim(el: HTMLElement | undefined, value: string) {
        if (el === rimOn && value === rimValue) return
        if (rimOn && (rimOn !== el || !value)) rimOn.style.removeProperty('--rim')
        if (el && value) el.style.setProperty('--rim', value)
        rimOn = value ? el : undefined
        rimValue = value
      }

      /** Idle drift updates the glow alone. No meter ticks, rim writes or layout reads. */
      const drifting = () => living() && !!matrix && !!composerRect?.width && document.hasFocus()
      const moving = () => !still.matches && !document.hidden && !perfOff('field') && (drifting()
        || ((composerField() || root.dataset.preset === 'technical')
          && (busy() || motion.energy >= 0.02 || kick > 0.01 || (document.hasFocus() && performance.now() - inputAt < IDLE_MS))))
      function frameMs(now: number) {
        if (still.matches) return STILL_MS
        if (lifeBusy || busy() || motion.energy >= 0.02 || kick > 0.01) return FRAME_MS
        return now - inputAt >= IDLE_MS && drifting() ? DRIFT_MS : REST_MS
      }

      // A drawing fault is reported once and the loop carries on: the field is decoration.
      let reported = false
      function draw(now: number) {
        raf = 0
        if (document.hidden) return
        const wait = frameMs(now)
        if (last && now - last < wait - 1) {
          timer = window.setTimeout(wake, wait - (now - last))
          return
        }
        try {
          // Keep drift at wall-clock speed, but don't apply a whole idle interval to a new target.
          const dt = last && !still.matches ? Math.min(Math.max(REST_MS, wait), now - last) / 1000 : 0
          paint(now, dt)
        }
        catch (e) {
          if (!reported) console.error('[field]', e)
          reported = true
        }
        if (!moving()) return
        timer = window.setTimeout(wake, frameMs(now) - 1)
      }

      /** Draws a frame. */
      function paint(now: number, dt: number) {
        // `field` kill-switch (PERFORMANCE.md M2): no drawing and no layout reads at all.
        if (perfOff('field')) return
        const streaming = busy()
        last = now
        frame++
        const technical = root.dataset.preset === 'technical'
        // Reads first, writes after.
        if (paletteDue) refreshPalette()
        if (dirty) measure(technical)
        on.value = composerField()
        motion = still.matches ? { energy: streaming ? 1 : 0, clock: motion.clock } : advance(motion, streaming, dt)
        // With reduced motion a pulse is skipped; otherwise it runs the clock on a little faster.
        kick = still.matches || kick <= 0.01 ? 0 : kick * Math.exp(-dt * 3)
        motion.clock += dt * 0.05 * kick
        lifeBusy = false
        if (technical) {
          rim(undefined, '')
          paintWindow(now)
        }
        else if (!on.value) rim(undefined, '')
        else {
          const idle = !streaming && !kick && now - inputAt >= IDLE_MS
          const updateRim = !idle && now - beatAt >= BEAT_MS
          if (updateRim) {
            beatAt = now
            beat.value++
          }
          const alive = living() && !still.matches
          if (alive && matrix && composerRect?.width && composerRect.height) {
            swarm.step(lifeState, composerRect.width, composerRect.height, dt, now, streaming)
            lifeBusy = swarm.fast
          }
          paintPanel(alive, updateRim)
        }
      }

      function fit(context: CanvasRenderingContext2D, width: number, height: number, k = devicePixelRatio || 1) {
        const { canvas } = context
        if (canvas.width !== Math.round(width * k) || canvas.height !== Math.round(height * k)) {
          canvas.width = Math.round(width * k)
          canvas.height = Math.round(height * k)
        }
        context.setTransform(k, 0, 0, k, 0, 0)
        context.clearRect(0, 0, width, height)
      }

      /** The soft layer needs no device-pixel detail. Its CSS opacity caps even a
       *  six-way overlap at the caret, independent of typing speed. */
      function paintPanel(alive: boolean, updateRim: boolean) {
        if (!matrix || !island || !islandRect || !composerRect) return
        const c = matrix
        const b = composerRect
        fit(c, b.width, b.height, 0.5)
        const red = alive ? swarm.error : 0
        const rx = Math.min(b.width * 0.5, root.classList.contains('dark') ? 340 : 300)
        if (alive) {
          const strength = 0.56 * swarm.glow
          for (const blob of swarm.blobs) {
            const x = blob.x * b.width - blob.rx
            const y = blob.y * b.height - blob.ry
            c.globalAlpha = strength * (1 - red)
            c.drawImage(spot, x, y, blob.rx * 2, blob.ry * 2)
            if (red > 0.02) {
              c.globalAlpha = strength * red
              c.drawImage(errorSpot, x, y, blob.rx * 2, blob.ry * 2)
            }
          }
        }
        else {
          c.globalAlpha = 0.55
          c.drawImage(spot, b.width / 2 - rx, 0, rx * 2, b.height * 1.38)
        }
        if (alive && lifeState.sentAt) {
          const sent = (last - lifeState.sentAt) / SEND_MS
          if (sent >= 0 && sent < 1) {
            lifeBusy = true
            // A short crest and a softer wake pass through the same stationary fringe as the blobs.
            const digital = root.dataset.preset === 'digitization'
            const x = b.width - 29
            const y = b.height - 30
            const distance = Math.hypot(x, y)
            const radius = distance * (digital ? sent * (1.5 - 0.5 * sent) : sent)
            const width = digital ? Math.min(110, Math.max(48, distance * 0.13)) : 60
            const inner = Math.max(0, radius - width)
            const outer = radius + (digital ? width * 0.4 : width)
            const ring = c.createRadialGradient(x, y, inner, x, y, outer)
            if (inner > 0) ring.addColorStop(0, 'transparent')
            ring.addColorStop((radius - inner) / (outer - inner), tint(colours.value, 1))
            ring.addColorStop(1, 'transparent')
            c.globalAlpha = digital ? 0.8 * (1 - sent * sent) : 0.65 * (1 - sent)
            c.fillStyle = ring
            c.fillRect(x - outer, y - outer, outer * 2, outer * 2)
          }
        }
        c.globalAlpha = 1

        // The rim takes the field's colour along the box, strongest over a crest.
        if (!perfOff('rim') && (updateRim || island !== rimOn || red > 0 || rimFailed)) {
          rimFailed = red > 0
          const r = islandRect
          const mid = alive ? b.left + b.width * swarm.blobs[0]!.x : r.left + r.width / 2
          const lit = alive ? swarm.glow : 1
          const band = red > 0.5 ? errorColours : colours.value
          const stops = Array.from({ length: 13 }, (_, i) => {
            const x = r.left + (r.width * i) / 12
            const fall = 1 - Math.abs(x - mid) / Math.max(rx, 60)
            const t = Math.min(1, lit * smooth(0, 0.7, fall) * (0.4 + 0.75 * smooth(0.36, 0.78, wave(x, b.top + b.height * 0.56, motion.clock))))
            return `color-mix(in srgb, ${tint(band, 0.4 + 0.6 * t)} ${Math.round(t * 62)}%, transparent)`
          })
          rim(island, `linear-gradient(90deg, ${stops.join(', ')})`)
        }
      }

      /** Technical: the whole window, under the sidebars and the session (ui-direction.html, `glow`). */
      function paintWindow(now: number) {
        fit(ctx!, W, H)
        // Everything you read keeps the light off it (UI-POLISH: the mockup's levels let the dots
        // through the interface): the transcript above the composer, each open sidebar, and on
        // views without a composer (Settings, a new session) the whole panel. The header and the
        // strip under the composer are dark altogether: dots there crossed the panel's edges.
        // What is left glows: the gutters, and the space beside the composer.
        const calm: Calm[] = []
        if (islandRect) calm.push([islandRect.left, islandRect.right, -99, islandRect.top - 24, 0.94])
        else calm.push([p.left + 24, p.right - 24, -99, H + 99, 0.97])
        if (rightRect && !shell?.classList.contains('no-right')) calm.push([rightRect.left, rightRect.right, -99, H + 99, 0.94])
        if (leftRect && !shell?.classList.contains('no-left')) calm.push([leftRect.left, leftRect.right, -99, H + 99, 0.9])
        if (headerRect) calm.push([-99, W + 99, -99, headerRect.bottom, 1])
        if (islandRect) calm.push([p.left - 60, p.right + 60, islandRect.bottom - 12, H + 99, 1])
        // On a light ground the dots are dark ink on paper: half strength.
        ctx!.globalAlpha = root.classList.contains('dark') ? 1 : 0.5
        const src = islandRect
        const source: [number, number] = src ? [src.left + src.width / 2, src.bottom - 30] : [W / 2, H - 60]
        glowField({ width: W, height: H }, calm, motion.clock, Math.max(motion.energy, 0.6 * kick), now, source, (x, y, band) => {
          ctx!.fillStyle = colours.value[band]!
          ctx!.beginPath()
          ctx!.arc(x, y, 1.1 + (2.2 * band) / 14, 0, Math.PI * 2)
          ctx!.fill()
        })
      }

      wake()
      wakeMounted = moved
      if (import.meta.dev) {
        Object.assign(window, {
          __ompiField: {
            get canvas() {
              return on.value ? matrix?.canvas : canvas
            },
            frames: () => frame,
            motion: () => motion,
            on: () => on.value,
            life: () => ({ blobs: swarm.blobs, glow: swarm.glow, error: swarm.error, busy: lifeBusy, told: { ...lifeState } }),
          },
        })
      }
      return () => {
        wakeMounted = undefined
        stopLife()
        stopLiving()
        errorProbe.remove()
        cancelAnimationFrame(raf)
        raf = 0
        clearTimeout(timer)
        listening.abort()
        stopBusy()
        ro.disconnect()
        structure.disconnect()
        theme.disconnect()
        probe.remove()
      }
    },
    pulse() {
      kick = 1
      wakeMounted?.()
    },
  }
  shared = api
  return api
}

/** The context meter's dot `i` of `n` filled (§5, place 3): the field's colour where it sits, the
 *  newest dots hottest. Sampled at fixed points so the grid reads as its own patch of field. */
export function meterColour(field: FieldApi, i: number, n: number): string {
  const heat = smooth(n - 14, n, i) * 0.35
  return field.colour(Math.min(1, 0.38 + heat + 0.5 * smooth(0.3, 0.8, field.sample((i % 20) * 46 + 900, Math.floor(i / 20) * 46 + 400))))
}
