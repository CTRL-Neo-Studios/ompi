<script setup lang="ts">
import type { SessionSignal } from '~/utils/notify'

defineProps<{ signal: SessionSignal }>()
const wave = useTemplateRef('wave')
const visible = useElementVisibility(wave)
const visibility = useDocumentVisibility()
</script>

<template>
  <span class="inline-grid size-3.5 shrink-0 place-items-center">
    <span class="sr-only">{{ signal }}</span>
    <UIcon
      v-if="signal === 'Needs you'"
      name="i-lucide-circle-question-mark"
      class="size-3.5 text-warning"
    />
    <span
      v-else-if="signal === 'Working'"
      ref="wave"
      aria-hidden="true"
      class="wave text-primary"
      :class="{ playing: visible && visibility === 'visible' }"
    ><i /><i /><i /></span>
    <span
      v-else
      class="size-1.5 rounded-full bg-primary"
    />
  </span>
</template>

<style scoped>
.wave { display: flex; align-items: center; gap: 2px; }
.wave i { width: 2px; height: 11px; border-radius: 2px; background: currentColor; transform: scaleY(.5); }
.wave i:nth-child(2) { transform: none; animation-delay: -.7s; }
.wave i:last-child { transform: scaleY(.7); animation-delay: -.35s; }
@media (prefers-reduced-motion: no-preference) {
  .playing i { animation: wave 1.05s ease-in-out infinite; }
}
@keyframes wave { 0%, 100% { transform: scaleY(.35); } 50% { transform: scaleY(1); } }
</style>
