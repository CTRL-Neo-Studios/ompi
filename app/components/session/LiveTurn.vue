<script setup lang="ts">
// The step streaming now. The only part of the transcript that reads the live turn, so a streamed
// frame re-renders this and not the messages above it. The field rises behind it (useField, place 4).
// Under it, what the turn is doing (`liveStatus`), unless its newest part says so already: a
// thought streaming under its own indicator, or a tool row running.
import type { Session } from '~/composables/useSession'
import { liveStatus } from '~/utils/omp/tools'

const props = defineProps<{
  session: Session
  /** Technical's header, for a reply of its own (one that continues a reply goes under its header). */
  head?: boolean
  /** Its calls follow a thought in the step before (`TurnParts`' `under`). */
  under?: boolean
}>()
const parts = computed(() => props.session.live.value.messages.flatMap(m => m.parts))
const status = computed(() => {
  const last = parts.value.at(-1)
  if ((last?.kind === 'thinking' && last.text.trim()) || (last?.kind === 'tool' && last.call.status === 'running')) return undefined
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
      streaming
    />
    <ThinkingIndicator
      v-if="status"
      :text="status"
      active
    />
  </div>
</template>
