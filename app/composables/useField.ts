// The field (UI-OVERHAUL §5). One canvas, drawn at about 24 fps while a reply streams and at 10 fps
// at rest. In Technical it covers the whole window (`glowField`): dots lit at the crests of the
// wave, dimmed behind every column of text, kept out of the header and from under the composer
// (the panel's edges), lifting while a reply streams. In Default it sits under the panel's
// content and shows in three places and nowhere else:
//   1. inside the composer, a patch clipped to its outline that the frosted glass diffuses;
//   2. the composer's rim, lit dimly by the field beneath each point (`--rim` on `.island`);
//   3. the context meter's dots, which take the field's colour (`beat`, `colourAt`).
// A patch behind a streaming reply was a fourth place; it read as the field leaking into the
// transcript and was removed (6 December 2026).
// It drifts slowly at rest (the one standing exception to "motion answers a state change") and
// runs about four times faster, slightly brighter, while a reply streams. The loop stops while the
// window is hidden, while it is in the background with nothing streaming, and with reduced motion
// (the clock stops there: a still frame, redrawn only to follow the layout).
//
// Layout is never read on a timer (PERFORMANCE.md P3.2): reading it right after Vue patched the
// transcript forced a synchronous layout of all of it. Element sizes come from a ResizeObserver,
// and anything that can move an element (a resize, a scroll, a theme change) marks the geometry
// dirty; it is then read once, at the start of the next drawn frame, before this frame writes
// anything. The rAF callback is registered first in the frame, so layout is usually still clean.
import { ref, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'
import { BANDS, CELL, advance, glowField, palette, patch, smooth, tint, wave } from '~/utils/field'
import type { Calm, Motion } from '~/utils/field'
import { EMBERS, addLights, chunkLight, endLights, keyLights, life, rowLevel, stepLights, toolSweep } from '~/utils/composer-life'
import type { Life, Light } from '~/utils/composer-life'
import { perfOff } from '~/utils/perf'
import { lifeState, onLifeChange } from './useComposerLife'
import { useSettings } from './useSettings'

export interface FieldApi {
  /** The field is showing in Default's places (composer, rim, meter). */
  on: Ref<boolean>
  /** Ticks a few times a second, for DOM that recolours on a slower beat than the canvas. */
  beat: Ref<number>
  /** The band colour for intensity `t` at the current palette. */
  colour: (t: number) => string
  /** The field's height at a window point, now. */
  sample: (x: number, y: number) => number
  /** Draw into `canvas`, sized to `panel`. Returns a stop function. */
  mount: (canvas: HTMLCanvasElement, panel: HTMLElement) => () => void
  /** Wake the field once, as a view enters (QoL1 §3.4): brighter and quicker for about a second. */
  pulse: () => void
}

const FRAME_MS = 40
/** At rest the field only drifts, so 10 fps is enough. */
const REST_MS = 100
/** With reduced motion the clock is stopped: frames only follow the layout. */
const STILL_MS = 500
const BEAT_MS = 240
/** At rest the drift stops this long after the last input (pointer, key, wheel, scroll) and
 *  comes back on the next one: drifting at 10 fps in front cost ~11 % of a core (PERFORMANCE.md,
 *  "Results, paged history + idle CPU"). Streaming always moves it. */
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
       *  60 times a second to draw 10. */
      let timer = 0
      let inputAt = performance.now()

      // The living composer (plans/W59-living-composer.md §3.4): where the rules want the patch,
      // eased towards each frame. Its place moves on a spring that overshoots a little, so it
      // reads as following, not snapping.
      const { settings } = useSettings()
      const living = () => settings.value.composer.living && root.dataset.preset === 'default' && !perfOff('life')
      let lx = 0.5
      let vx = 0
      let spread = 0.5
      let wide = 0
      let glow = 1
      let error = 0
      let quick = 0
      /** The patch is still on its way to where the rules want it, or the rules want it moving. */
      let lifeBusy = false
      /** It travels or swells fast enough that 25 fps reads as steps (caret to the middle, an
       *  ending): every display frame then, for the second or so it lasts. */
      let travelling = false
      // The dancing lights along the composer's foot (plans/W61-dancing-lights.md): the ones lit,
      // the still dots where the last ones stopped, and what was last heard from the composer in
      // front, so each key, chunk, tool and ending lights once.
      let lights: Light[] = []
      let embers: number[] = []
      /** The composer's strip they are drawn in, above its glass (`.lights-row`). */
      let strip: HTMLCanvasElement | undefined
      let stripCtx: CanvasRenderingContext2D | null = null
      let seenTyped = 0
      let seenHeard: object | undefined
      let seenChunks = 0
      let seenTool = 0
      let seenEnding = 0
      let lastDt = 0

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
      let composer: HTMLElement | undefined
      let islandRect: DOMRect | undefined
      let composerRect: DOMRect | undefined
      let headerRect: DOMRect | undefined
      let leftRect: DOMRect | undefined
      let rightRect: DOMRect | undefined
      function wake() {
        clearTimeout(timer)
        if (!raf) raf = requestAnimationFrame(draw)
      }
      onLifeChange(wake)
      /** With pointer play on: how near the pointer is to the composer, from the measured box. */
      function pointerNear(e: PointerEvent) {
        const r = composerRect
        const was = lifeState.pointer
        if (!settings.value.composer.pointerPlay || !living() || !r?.width) lifeState.pointer = undefined
        else {
          const dx = Math.max(r.left - e.clientX, 0, e.clientX - r.right)
          const dy = Math.max(r.top - e.clientY, 0, e.clientY - r.bottom)
          const near = Math.max(0, 1 - Math.hypot(dx, dy) / 120)
          lifeState.pointer = near > 0 ? { x: (e.clientX - r.left) / r.width, near } : undefined
        }
        if (lifeState.pointer || was) wake()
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
      // Behind another app the composer stops breathing: a frame to take the class off.
      addEventListener('blur', wake, { signal })
      addEventListener('pointermove', pointerNear, { passive: true, signal })
      document.addEventListener('visibilitychange', wake, { signal })
      still.addEventListener('change', wake, { signal })
      for (const type of ['pointermove', 'pointerdown', 'keydown', 'wheel'] as const) addEventListener(type, input, { capture: true, passive: true, signal })
      panel.addEventListener('scroll', input, { capture: true, passive: true, signal })
      const stopBusy = watch(busy, wake)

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
        composer = island?.querySelector<HTMLElement>('.composer') ?? undefined
        p = panel.getBoundingClientRect()
        islandRect = island?.getBoundingClientRect()
        composerRect = composer?.getBoundingClientRect()
        const row = composer?.querySelector<HTMLCanvasElement>('canvas.lights-row') ?? undefined
        if (row !== strip) {
          strip = row
          stripCtx = row?.getContext('2d') ?? null
        }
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
        colours.value = palette(accentRgb(probe, scratch), dark)
        errorColours = palette(accentRgb(errorProbe, scratch), dark)
      }

      // Breathing at rest (W59.D2): the canvas and the rim rise and fall as a CSS animation the
      // compositor runs, so no frame is drawn for it.
      let breathingOn: HTMLElement | undefined
      function breathe(on: boolean) {
        const el = on ? island : undefined
        if (el === breathingOn && canvas.classList.contains('breathing') === on) return
        breathingOn?.classList.remove('breathing')
        el?.classList.add('breathing')
        canvas.classList.toggle('breathing', on)
        breathingOn = el
      }

      /** Ease the patch towards where the rules want it (`want`), by the last frame's time. */
      function ease(want: Life) {
        if (still.matches) {
          // Reduced motion: one still frame at the middle; an ending shows only as its colour.
          ;[lx, vx, spread, wide, glow, quick] = [0.5, 0, 0.5, 0, 1, 0]
          error = want.error
          lifeBusy = travelling = false
          return
        }
        const dt = lastDt
        vx += ((want.x - lx) * 60 - vx * 11) * dt
        lx += vx * dt
        const k = 1 - Math.exp(-dt * 7)
        spread += (want.spread - spread) * k
        wide += (want.wide - wide) * k
        glow += (want.glow - glow) * k
        quick += (want.quick - quick) * k
        error += (want.error - error) * (1 - Math.exp(-dt * 10))
        lifeBusy = !want.steady || Math.abs(want.x - lx) > 0.002 || Math.abs(vx) > 0.002 || Math.abs(want.glow - glow) > 0.005 || Math.abs(want.spread - spread) > 0.003 || error > 0.01
        travelling = Math.abs(vx) > 0.15 || Math.abs(want.spread - spread) > 0.04 || Math.abs(want.wide - wide) > 0.04
      }

      /** What happened since the last frame lights the row (W61 §3.2); then each light moves on.
       *  A light still lit keeps the frames coming; a fast one (an ending, a tool) every display
       *  frame, as the patch travelling does. */
      function stepRow(now: number, dt: number) {
        const heard = lifeState.heard
        // Another session in front: its counts are where it is, not news.
        if (heard !== seenHeard) {
          seenHeard = heard
          seenChunks = heard?.chunks ?? 0
          seenTool = heard?.toolAt ?? 0
          lights = []
        }
        if (still.matches) {
          lights = []
          seenTyped = lifeState.typedAt
          return
        }
        let born: Light[] = []
        if (lifeState.typedAt !== seenTyped) {
          seenTyped = lifeState.typedAt
          if (lifeState.focused && lifeState.caret !== undefined) born = keyLights(lifeState.caret, now)
        }
        // At most one chunk's light a frame: a burst between frames is one light.
        if (heard && heard.chunks !== seenChunks) {
          seenChunks = heard.chunks
          born = [...born, chunkLight(heard.chunks, now)]
        }
        if (heard && heard.toolAt !== seenTool) {
          seenTool = heard.toolAt
          born = [...born, toolSweep(now)]
        }
        if (born.length) lights = addLights(lights, born)
        const ending = lifeState.ending
        if (ending && ending.at !== seenEnding) {
          seenEnding = ending.at
          lights = endLights(lights, ending.kind, now)
        }
        if (!lights.length) return
        const stepped = stepLights(lights, dt, now)
        lights = stepped.lights
        if (stepped.ended.length) embers = [...embers, ...stepped.ended].slice(-EMBERS)
        lifeBusy = true
        travelling ||= lights.some(l => Math.abs(l.v) > 0.5)
      }

      // `--rim` is written only when its value or its island changes.
      let rimOn: HTMLElement | undefined
      let rimValue = ''
      function rim(el: HTMLElement | undefined, value: string) {
        if (el === rimOn && value === rimValue) return
        if (rimOn && (rimOn !== el || !value)) rimOn.style.removeProperty('--rim')
        if (el && value) el.style.setProperty('--rim', value)
        rimOn = value ? el : undefined
        rimValue = value
      }

      /** The field keeps moving on its own: shown, not reduced motion, and streaming or fading, or
       *  in front with input in the last `IDLE_MS`. */
      const moving = () =>
        !still.matches
        && (root.dataset.preset === 'default' || root.dataset.preset === 'technical')
        && (busy() || motion.energy >= 0.02 || kick > 0.01 || (living() && lifeBusy) || (document.hasFocus() && performance.now() - inputAt < IDLE_MS))

      /** How long a frame lasts at the current rate. */
      const frameMs = () => (still.matches ? STILL_MS : living() && travelling ? 0 : !busy() && motion.energy < 0.02 && kick <= 0.01 && !(living() && lifeBusy) ? REST_MS : FRAME_MS)

      // A drawing fault is reported once and the loop carries on: the field is decoration.
      let reported = false
      function draw(now: number) {
        raf = 0
        if (document.hidden) return
        const wait = frameMs()
        if (last && now - last < wait - 1) {
          timer = window.setTimeout(wake, wait - (now - last))
          return
        }
        try {
          paint(now)
        }
        catch (e) {
          if (!reported) console.error('[field]', e)
          reported = true
        }
        if (!moving()) return
        if (living() && travelling) raf = requestAnimationFrame(draw)
        else timer = window.setTimeout(wake, frameMs() - 1)
      }

      /** Draws a frame. */
      function paint(now: number) {
        // `field` kill-switch (PERFORMANCE.md M2): no drawing and no layout reads at all.
        if (perfOff('field')) return
        const streaming = busy()
        const dt = last && !still.matches ? Math.min(0.1, (now - last) / 1000) : 0
        lastDt = dt
        last = now
        frame++
        const technical = root.dataset.preset === 'technical'
        // Reads first, writes after.
        if (paletteDue) refreshPalette()
        if (dirty) measure(technical)
        on.value = root.dataset.preset === 'default'
        motion = still.matches ? { energy: streaming ? 1 : 0, clock: motion.clock } : advance(motion, streaming, dt)
        // With reduced motion a pulse is skipped; otherwise it runs the clock on a little faster.
        kick = still.matches || kick <= 0.01 ? 0 : kick * Math.exp(-dt * 3)
        motion.clock += dt * 0.05 * kick
        if (technical) {
          rim(undefined, '')
          breathe(false)
          paintWindow(now)
        }
        else if (!on.value) {
          ctx!.clearRect(0, 0, canvas.width, canvas.height)
          rim(undefined, '')
          breathe(false)
        }
        else {
          if (now - beatAt >= BEAT_MS) {
            beatAt = now
            beat.value++
          }
          const want = living() ? life({ ...lifeState, now, running: streaming }) : undefined
          if (want) {
            ease(want)
            motion.clock += dt * 0.05 * quick
            stepRow(now, dt)
          }
          else lifeBusy = travelling = false
          paintPanel(!!want)
          breathe(!!want?.resting && !lifeBusy && !still.matches && document.hasFocus() && !document.hidden)
        }
      }

      function fit(width: number, height: number) {
        const k = devicePixelRatio || 1
        if (canvas.width !== Math.round(width * k) || canvas.height !== Math.round(height * k)) {
          canvas.width = Math.round(width * k)
          canvas.height = Math.round(height * k)
        }
        ctx!.setTransform(k, 0, 0, k, 0, 0)
        ctx!.clearRect(0, 0, width, height)
      }

      /** Default: the composer and its rim, inside the panel; `alive`: placed by the living
       *  composer's rules (W59) rather than fixed. */
      function paintPanel(alive: boolean) {
        // The canvas follows the panel, which changes size with the sidebars.
        fit(p.width, p.height)
        const toWindow = (x: number, y: number): [number, number] => [x + p.left, y + p.top]
        const red = alive ? error : 0
        const dot = (x: number, y: number, t: number) => {
          ctx!.beginPath()
          ctx!.arc(x, y, 1.1 + 2.2 * Math.min(1, t), 0, Math.PI * 2)
          if (red > 0.02) {
            ctx!.globalAlpha = 1 - red
            ctx!.fillStyle = tint(colours.value, t)
            ctx!.fill()
            ctx!.globalAlpha = red
            ctx!.fillStyle = tint(errorColours, t)
            ctx!.fill()
            ctx!.globalAlpha = 1
          }
          else {
            ctx!.fillStyle = tint(colours.value, t)
            ctx!.fill()
          }
        }

        // 1 · Inside the composer only: clipped to its outline and faded before its edges.
        if (island && composer && islandRect && composerRect) {
          const b = composerRect
          const bx = b.left - p.left
          const by = b.top - p.top
          const fused = composer.classList.contains('fused')
          ctx!.save()
          ctx!.beginPath()
          ctx!.roundRect(bx + 1, by + 1, b.width - 2, b.height - 2, fused ? [0, 0, 11, 11] : 11)
          ctx!.clip()
          // On a light ground the glow behind the placeholder costs it contrast, so it sits low and
          // to the right there, under the controls, and a little fainter (UI-POLISH F5).
          const light = !root.classList.contains('dark')
          // Living, it moves along the composer and widens; it keeps to its own height (W59 §3.1).
          const x = alive ? lx : light ? 0.62 : 0.5
          const half = (alive ? spread : 0.5) * (light ? 0.84 : 1) * b.width
          const capped = Math.min(half, light ? 300 : 340)
          const rx = capped + (half - capped) * (alive ? Math.min(1, wide) : 0)
          const at = light ? [bx + b.width * x, by + b.height * 0.92, rx, b.height * 0.45] : [bx + b.width * x, by + b.height * 0.56, rx, b.height * 0.52]
          const lit = alive ? Math.max(0, glow) : 1
          patch(p, at as [number, number, number, number], (light ? 0.95 : 1.25) * lit * (1 + 0.5 * kick), 0.4, motion.clock, toWindow, dot)
          ctx!.restore()
          paintRow(alive && !perfOff('lights'), b.width, red)

          // 2 · The rim takes the field's colour along the box, strongest over a crest. The stops
          // are already quantised (a palette band, a whole percent), so most frames write nothing.
          if (!perfOff('rim')) {
            const r = islandRect
            const mid = alive ? b.left + b.width * lx : r.left + r.width / 2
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
      }

      /** The lights' row (W61 §3.1), in the composer's strip: 8 px tall along its foot, 12 px in at
       *  each side, under the controls, where nothing is read; one dot every CELL px. A tool's
       *  sweep is drawn in the palette's lower bands; the embers and the caret's place dim and
       *  still. `w`: the composer's width, as places along the row are shares of it, like the
       *  caret's. `red`: how much of the error colour. */
      function paintRow(alive: boolean, w: number, red: number) {
        const c = stripCtx
        if (!c || !strip) return
        const k = devicePixelRatio || 1
        const width = Math.max(0, w - 24)
        if (strip.width !== Math.round(width * k) || strip.height !== Math.round(8 * k)) {
          strip.width = Math.round(width * k)
          strip.height = Math.round(8 * k)
        }
        c.setTransform(k, 0, 0, k, 0, 0)
        c.clearRect(0, 0, width, 8)
        if (!alive || width <= 0) return
        const now = last
        const reach = (CELL * 1.6) / w
        const lit = lights.filter(l => !l.tool)
        const sweeps = lights.filter(l => l.tool)
        const caret = lifeState.focused ? lifeState.caret : undefined
        for (let x = CELL / 2; x < width; x += CELL) {
          const at = (x + 12) / w
          const near = (p: number) => Math.max(0, 1 - Math.abs(at - p) / reach)
          let t = rowLevel(at, lit, now, reach)
          t = Math.max(t, 0.55 * rowLevel(at, sweeps, now, reach * 2))
          for (const e of embers) t = Math.max(t, 0.22 * near(e))
          if (caret !== undefined) t = Math.max(t, 0.45 * near(caret))
          if (t * BANDS < 1) continue
          // Lit dots stand out from the glass: from the palette's middle band up.
          const band = 0.35 + 0.65 * Math.min(1, t)
          c.beginPath()
          c.arc(x, 4, 0.9 + 1.6 * Math.min(1, t), 0, Math.PI * 2)
          c.fillStyle = tint(red > 0.5 ? errorColours : colours.value, band)
          c.fill()
        }
      }

      /** Technical: the whole window, under the sidebars and the session (ui-direction.html, `glow`). */
      function paintWindow(now: number) {
        fit(W, H)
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
      wakeMounted = wake
      if (import.meta.dev) Object.assign(window, { __ompiField: { canvas, frames: () => frame, motion: () => motion, on: () => on.value, life: () => ({ x: lx, spread, wide, glow, error, busy: lifeBusy, breathing: canvas.classList.contains('breathing'), told: { ...lifeState }, lights: lights.map(l => ({ ...l })), embers: [...embers] }) } })
      return () => {
        wakeMounted = undefined
        onLifeChange(undefined)
        breathe(false)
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
