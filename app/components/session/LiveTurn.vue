<script setup lang="ts">
// The step streaming now. The only part of the transcript that reads the live turn, so a streamed
// frame re-renders this and not the messages above it. The field rises behind it (useField, place 4).
// Text and running tools indicate progress themselves. Keep the waiting line for silence.
import type { Session } from '~/composables/useSession'
import { STREAM_MOTION } from '~/utils/markdown-comet'
import type { Part } from '~/utils/omp/transcript'
import { liveStatus } from '~/utils/omp/tools'

const props = defineProps<{
  session: Session
  /** Technical's header, for a reply of its own (one that continues a reply goes under its header). */
  head?: boolean
  /** Its calls follow a thought in the step before (`TurnParts`' `under`). */
  under?: boolean
}>()
const tabs = useTabs()
const visibility = useDocumentVisibility()
const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
const visible = computed(() => tabs.activeSession.value === props.session && visibility.value === 'visible')
provide(STREAM_MOTION, computed(() => visible.value && !reduced.value))
// Keep manual folds and the last rendered blocks, but don't render deltas in background tabs.
const parts = computed<Part[]>(previous => visible.value ? props.session.live.value.messages.flatMap(m => m.parts) : previous ?? [])
const status = computed(() => {
  const last = parts.value.at(-1)
  if (((last?.kind === 'thinking' || last?.kind === 'text') && last.text.trim()) || (last?.kind === 'tool' && last.call.status === 'running')) return undefined
  return liveStatus(parts.value)
})
</script>

<template>
  <div
    data-live-turn
    class="flex flex-col items-start gap-2.5"
  >
    <div
      v-if="head"
      class="msg-head"
      aria-hidden="true"
    >
      omp&nbsp;&nbsp;now
    </div>
    <TurnParts
      :parts="parts"
      :under="under"
      :streaming="session.streaming.value"
    />
    <ThinkingIndicator
      v-if="visible && session.streaming.value && status"
      :text="status"
      active
    />
  </div>
</template>
