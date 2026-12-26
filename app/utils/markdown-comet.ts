import { DEFAULT_FADE_EXCLUDE, FADE_UNIT_TAGS, fade, type StreamEffect } from 'comark/effects'
import type { ComputedRef, InjectionKey } from 'vue'

// Only the live turn needs to observe tab visibility and motion preferences, not each saved reply.
export const STREAM_MOTION: InjectionKey<ComputedRef<boolean>> = Symbol('stream motion')

/** A paced cut inside a surrogate pair would put its halves in separately painted spans. */
export function releaseEnd(text: string, shown: number): number {
  const end = Math.floor(shown)
  const last = text.charCodeAt(end - 1)
  return last >= 0xd800 && last <= 0xdbff ? end - 1 : end
}

const TAIL_MS = 200
const batches = fade({
  class: 'comark-fade', duration: TAIL_MS, delay: 0,
  exclude: [...DEFAULT_FADE_EXCLUDE, ...FADE_UNIT_TAGS, 'code', 'table'],
})

// Comark diffs visible text across markup changes and keys each release. Its normal fade retains
// every span until the *last* one finishes and requests a render each frame even in a pause.
// Keep just the moving edge. CSS finishes in place; we merge on the next release, not a timer.
const comet: typeof batches = {
  name: batches.name,
  init: batches.init,
  apply(nodes, context) {
    const { state, streaming, now } = context
    if (!streaming) {
      // A snapshot primes the prefix without playing the closing chunk or replaying old text.
      state.streamed = false
      state.blocks.length = 0
    }
    else {
      for (const { segments } of state.blocks) {
        while (segments.length && segments[0]!.born <= now - TAIL_MS) segments.shift()
      }
    }
    return batches.apply(nodes, context)
  },
}
export const cometEffects: StreamEffect[] = [comet]
