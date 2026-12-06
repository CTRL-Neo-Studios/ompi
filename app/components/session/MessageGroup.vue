<script setup lang="ts">
// One block of the transcript (`groupItems`): a user message, an event, or every step of one
// reply. Its props keep their identity while a reply streams, so a streamed frame doesn't
// re-render it; the step streaming now (`LiveTurn`) joins the reply it continues.
import type { Session } from '~/composables/useSession'
import type { Item, ItemGroup } from '~/utils/omp/transcript'
import { stepPlace } from '~/utils/omp/transcript'

const props = defineProps<{
  session: Session
  group: ItemGroup
  /** The live turn continues this reply. */
  live?: boolean
  /** The first item a pending rewind would drop. */
  cutFrom: number
  /** Items "Rewind to here" applies to (`rewindable`), by index. Not gated on streaming: that
   *  would re-render every group when a stream starts and ends; the button hides itself while
   *  streaming (MessageItem's CSS). */
  rewindable: ReadonlySet<number>
}>()
const emit = defineEmits<{ rewind: [index: number] }>()

/** The whole reply's text, which the copy action on its last step copies. */
const replyText = computed(() => props.group.steps.length > 1
  ? props.group.steps.flatMap(s => (s.kind === 'assistant' ? s.parts.flatMap(p => (p.kind === 'text' ? [p.text] : [])) : [])).join('\n\n')
  : undefined)
const stepKey = (s: Item) => (s.kind === 'event' ? `ev-${s.entryId}` : s.entryId)
</script>

<template>
  <div class="reply flex flex-col gap-2.5">
    <template
      v-for="(step, k) in group.steps"
      :key="stepKey(step)"
    >
      <div
        v-if="group.start + k === cutFrom"
        class="rewind-point"
      >
        Rewind point
      </div>
      <MessageItem
        :session="session"
        :item="step"
        :place="stepPlace(k, group.steps.length, live)"
        :reply-text="replyText"
        :can-rewind="rewindable.has(group.start + k)"
        :dropped="group.start + k >= cutFrom"
        @rewind="emit('rewind', group.start + k)"
      />
    </template>
    <LiveTurn
      v-if="live"
      :session="session"
    />
  </div>
</template>

<style scoped>
.rewind-point {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 2px 0 8px;
  font-size: 12px;
  color: var(--ui-text-dimmed);
}
.rewind-point::before, .rewind-point::after { content: ''; flex: 1; height: 1px; background: linear-gradient(to right, transparent, var(--ui-border-accented)); }
.rewind-point::after { background: linear-gradient(to right, var(--ui-border-accented), transparent); }
</style>
