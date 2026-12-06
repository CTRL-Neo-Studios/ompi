// The field (UI-OVERHAUL §5). One canvas, drawn at about 24 fps and paused while the window is
// hidden. In Technical it covers the whole window (`glowField`): dots lit at the crests of the
// wave, dimmed behind every column of text, lifting while a reply streams; idle, it redraws at
// 10 fps. In Default it sits under the panel's content and shows in four places and nowhere else:
//   1. inside the composer, a patch clipped to its outline that the frosted glass diffuses;
//   2. the composer's rim, lit dimly by the field beneath each point (`--rim` on `.island`);
//   3. the context meter's dots, which take the field's colour (`beat`, `colourAt`);
//   4. behind a streaming reply (`[data-live-turn]`), a faint patch that rises and fades.
// It drifts slowly at rest (the one standing exception to "motion answers a state change") and
// runs about five times faster, slightly brighter, while a reply streams. With reduced motion the
// clock stops: a still frame, redrawn only to follow the layout.
import { ref, shallowRef } from 'vue'
import type { Ref } from 'vue'
import { advance, glowField, palette, patch, smooth, tint, wave } from '~/utils/field'
import type { Calm, Motion } from '~/utils/field'
import { perfOff } from '~/utils/perf'

export interface FieldApi {
  /** The field is showing in Default's places (composer, rim, meter, streaming reply). */
  on: Ref<boolean>
  /** Ticks a few times a second, for DOM that recolours on a slower beat than the canvas. */
  beat: Ref<number>
  /** The band colour for intensity `t` at the current palette. */
  colour: (t: number) => string
  /** The field's height at a window point, now. */
  sample: (x: number, y: number) => number
  /** Draw into `canvas`, sized to `panel`. Returns a stop function. */
  mount: (canvas: HTMLCanvasElement, panel: HTMLElement) => () => void
}

const FRAME_MS = 40
/** The brightest the streaming pulse gets: the burnt middle of the palette, well below the accent. */
const PULSE_MAX = 0.45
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

const visible = (els: Iterable<Element>): HTMLElement | undefined => [...els].find((e): e is HTMLElement => e instanceof HTMLElement && e.offsetParent !== null)

export function useField(): FieldApi {
  if (shared) return shared
  const on = ref(false)
  const beat = ref(0)
  const colours = shallowRef<string[]>(palette([128, 128, 128], true))
  let motion: Motion = { energy: 0, clock: 0 }
  const tabs = useTabs()

  const api: FieldApi = {
    on,
    beat,
    colour: t => tint(colours.value, t),
    sample: (x, y) => wave(x, y, motion.clock),
    mount(canvas, panel) {
      const ctx = canvas.getContext('2d')
      if (!ctx) return () => {}
      const probe = document.createElement('span')
      probe.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;color:var(--ui-primary)'
      probe.setAttribute('aria-hidden', 'true')
      panel.append(probe)
      const scratch = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
      const still = matchMedia('(prefers-reduced-motion: reduce)')
      let paletteKey = ''
      let frame = 0
      let last = 0
      let raf = 0
      let liveRect: DOMRect | undefined

      function refreshPalette() {
        const dark = document.documentElement.classList.contains('dark')
        const key = `${getComputedStyle(probe).color}|${dark}`
        if (key === paletteKey) return
        paletteKey = key
        colours.value = palette(accentRgb(probe, scratch), dark)
      }

      // A drawing fault is reported once and the loop carries on: the field is decoration.
      let reported = false
      function draw(now: number) {
        raf = requestAnimationFrame(draw)
        try {
          paint(now)
        }
        catch (e) {
          if (!reported) console.error('[field]', e)
          reported = true
        }
      }

      function paint(now: number) {
        // `field` kill-switch (PERFORMANCE.md M2): no drawing and no layout reads at all.
        if (document.hidden || perfOff('field')) return
        const technical = document.documentElement.dataset.preset === 'technical'
        // Technical's window-wide field is the costly one: at rest it drifts slowly, so 10 fps is enough.
        const wait = still.matches ? 500 : technical && motion.energy < 0.02 && !tabs.activeSession.value?.streaming.value ? 100 : FRAME_MS
        if (last && now - last < wait) return
        const dt = last && !still.matches ? Math.min(0.1, (now - last) / 1000) : 0
        last = now
        on.value = document.documentElement.dataset.preset === 'default'
        const island = visible(panel.querySelectorAll('.island'))
        if (technical) {
          island?.style.removeProperty('--rim')
          paintWindow(now, dt, island)
          return
        }
        if (!on.value) {
          ctx!.clearRect(0, 0, canvas.width, canvas.height)
          island?.style.removeProperty('--rim')
          return
        }
        if (frame++ % 12 === 0) refreshPalette()
        const busy = !!tabs.activeSession.value?.streaming.value
        motion = still.matches ? { energy: busy ? 1 : 0, clock: motion.clock } : advance(motion, busy, dt)
        if (frame % 6 === 0) beat.value++

        // The canvas follows the panel, which changes size with the sidebars.
        const p = panel.getBoundingClientRect()
        const k = devicePixelRatio || 1
        if (canvas.width !== Math.round(p.width * k) || canvas.height !== Math.round(p.height * k)) {
          canvas.width = Math.round(p.width * k)
          canvas.height = Math.round(p.height * k)
        }
        ctx!.setTransform(k, 0, 0, k, 0, 0)
        ctx!.clearRect(0, 0, p.width, p.height)
        const toWindow = (x: number, y: number): [number, number] => [x + p.left, y + p.top]
        const dot = (x: number, y: number, t: number) => {
          ctx!.fillStyle = tint(colours.value, t)
          ctx!.beginPath()
          ctx!.arc(x, y, 1.1 + 2.2 * Math.min(1, t), 0, Math.PI * 2)
          ctx!.fill()
        }

        // 1 · Inside the composer only: clipped to its outline and faded before its edges.
        const composer = island?.querySelector<HTMLElement>('.composer')
        if (island && composer) {
          const b = composer.getBoundingClientRect()
          const bx = b.left - p.left
          const by = b.top - p.top
          const fused = composer.classList.contains('fused')
          ctx!.save()
          ctx!.beginPath()
          ctx!.roundRect(bx + 1, by + 1, b.width - 2, b.height - 2, fused ? [0, 0, 11, 11] : 11)
          ctx!.clip()
          // On a light ground the glow behind the placeholder costs it contrast, so it sits low and
          // to the right there, under the controls, and a little fainter (UI-POLISH F5).
          const light = !document.documentElement.classList.contains('dark')
          const at = light ? [bx + b.width * 0.62, by + b.height * 0.92, Math.min(b.width * 0.42, 300), b.height * 0.45] : [bx + b.width / 2, by + b.height * 0.56, Math.min(b.width * 0.5, 340), b.height * 0.52]
          patch(p, at as [number, number, number, number], light ? 0.95 : 1.25, 0.4, motion.clock, toWindow, dot)
          ctx!.restore()

          // 2 · The rim takes the field's colour along the box, strongest over a crest.
          const r = island.getBoundingClientRect()
          const stops = Array.from({ length: 13 }, (_, i) => {
            const x = r.left + (r.width * i) / 12
            const fall = 1 - Math.abs(x - r.left - r.width / 2) / Math.min(r.width * 0.5, 340)
            const t = Math.min(1, smooth(0, 0.7, fall) * (0.4 + 0.75 * smooth(0.36, 0.78, wave(x, b.top + b.height * 0.56, motion.clock))))
            return `color-mix(in srgb, ${tint(colours.value, 0.4 + 0.6 * t)} ${Math.round(t * 62)}%, transparent)`
          })
          if (!perfOff('rim')) island.style.setProperty('--rim', `linear-gradient(90deg, ${stops.join(', ')})`)
        }

        // 4 · Behind the reply that is streaming: rises with the energy, fades when it ends.
        const live = visible(panel.querySelectorAll('[data-live-turn]'))
        if (live) liveRect = live.getBoundingClientRect()
        if (liveRect && motion.energy > 0.01) {
          const m = liveRect
          // Text sits on top of this, so it stays in the dim, burnt bands (§2 rule 6: never wallpaper).
          const faint = (x: number, y: number, t: number) => dot(x, y, Math.min(PULSE_MAX, t))
          patch(p, [m.left + m.width * 0.4 - p.left, m.bottom - m.height / 2 - p.top + 26 * (1 - motion.energy), m.width * 0.6, Math.max(110, m.height * 1.6)], motion.energy * 0.45, 0, motion.clock, toWindow, faint)
        }
        else if (!busy) liveRect = undefined
      }

      /** Technical: the whole window, under the sidebars and the session (ui-direction.html, `glow`). */
      function paintWindow(now: number, dt: number, island: HTMLElement | undefined) {
        if (frame++ % 12 === 0) refreshPalette()
        const busy = !!tabs.activeSession.value?.streaming.value
        motion = still.matches ? { energy: busy ? 1 : 0, clock: motion.clock } : advance(motion, busy, dt)
        const W = innerWidth
        const H = innerHeight
        const k = devicePixelRatio || 1
        if (canvas.width !== Math.round(W * k) || canvas.height !== Math.round(H * k)) {
          canvas.width = Math.round(W * k)
          canvas.height = Math.round(H * k)
        }
        ctx!.setTransform(k, 0, 0, k, 0, 0)
        ctx!.clearRect(0, 0, W, H)
        // Everything you read keeps the light off it (UI-POLISH: the mockup's levels let the dots
        // through the interface): the transcript above the composer, each open sidebar, and on
        // views without a composer (Settings, a new session) the whole panel. What is left glows:
        // the gutters, and the space around the composer.
        const calm: Calm[] = []
        const shell = panel.closest('.shell')
        if (island) {
          const r = island.getBoundingClientRect()
          calm.push([r.left, r.right, -99, r.top - 24, 0.94])
        }
        else {
          const r = panel.getBoundingClientRect()
          calm.push([r.left + 24, r.right - 24, -99, H + 99, 0.97])
        }
        const right = shell?.querySelector<HTMLElement>('.side.right')
        if (right && !shell?.classList.contains('no-right')) {
          const r = right.getBoundingClientRect()
          calm.push([r.left, r.right, -99, H + 99, 0.94])
        }
        const left = shell?.querySelector<HTMLElement>('.side:first-child')
        if (left && !shell?.classList.contains('no-left')) {
          const r = left.getBoundingClientRect()
          calm.push([r.left, r.right, -99, H + 99, 0.9])
        }
        // On a light ground the dots are dark ink on paper: half strength.
        ctx!.globalAlpha = document.documentElement.classList.contains('dark') ? 1 : 0.5
        const src = island?.getBoundingClientRect()
        const source: [number, number] = src ? [src.left + src.width / 2, src.bottom - 30] : [W / 2, H - 60]
        glowField({ width: W, height: H }, calm, motion.clock, motion.energy, now, source, (x, y, band) => {
          ctx!.fillStyle = colours.value[band]!
          ctx!.beginPath()
          ctx!.arc(x, y, 1.1 + (2.2 * band) / 14, 0, Math.PI * 2)
          ctx!.fill()
        })
      }

      raf = requestAnimationFrame(draw)
      if (import.meta.dev) Object.assign(window, { __ompiField: { canvas, frames: () => frame, motion: () => motion, on: () => on.value } })
      return () => {
        cancelAnimationFrame(raf)
        probe.remove()
      }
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
