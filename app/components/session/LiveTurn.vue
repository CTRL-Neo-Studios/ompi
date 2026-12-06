<script setup lang="ts">
// The step streaming now. The only part of the transcript that reads the live turn, so a streamed
// frame re-renders this and not the messages above it. The field rises behind it (useField, place 4).
import type { Session } from '~/composables/useSession'

const props = defineProps<{
  session: Session
  /** Technical's header, for a reply of its own (one that continues a reply goes under its header). */
  head?: boolean
}>()
const parts = computed(() => props.session.live.value.messages.flatMap(m => m.parts))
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
      streaming
    />
  </div>
</template>
