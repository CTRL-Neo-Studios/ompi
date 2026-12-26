<script setup lang="ts">
import type { ClearChoice, ClearReview } from '~/utils/omp/context-actions'

const props = defineProps<{ review: ClearReview, revised: boolean, recover: boolean }>()
const emit = defineEmits<{ close: [choice: ClearChoice] }>()
const queue = props.review.work.queuedMessages
const waiting = queue.steering.length + queue.followUp.length
const other = props.review.work.queuedMessageCount - waiting
</script>

<template>
  <UModal
    title="Clear context in this session?"
    description="Start with an empty context, not a summary. Earlier messages stay on disk and can appear in exports. This keeps the same session, title, file, model, settings and unsent draft."
    :close="false"
    :ui="{ footer: 'flex-wrap justify-end' }"
  >
    <template #body>
      <div class="space-y-3 text-sm">
        <UAlert
          v-if="revised"
          color="warning"
          title="The conversation or pending work changed. Review it again."
        />
        <p>omp drops waiting input and cancels its background work. <span v-if="review.loop !== undefined">The loop will pause.</span></p>
        <div
          v-if="waiting"
          class="max-h-48 space-y-2 overflow-y-auto rounded-md bg-elevated p-3"
        >
          <template
            v-for="(list, name) in queue"
            :key="name"
          >
            <div v-if="Array.isArray(list) && list.length">
              <p class="text-xs font-medium text-muted">
                {{ name === 'steering' ? 'Steering' : 'Follow-ups' }} · {{ list.length }}
              </p>
              <p
                v-for="(text, index) in list"
                :key="index"
                class="mt-1 whitespace-pre-wrap wrap-anywhere"
              >
                {{ text || '(attachment)' }}
              </p>
            </div>
          </template>
        </div>
        <p v-if="other > 0">
          Other waiting input reported by omp: {{ other }}. It can’t be taken back here.
        </p>
        <p v-if="review.work.hasPendingAsyncWork || review.jobs.length || review.agents.length">
          Background work is still running. <span v-if="review.jobs.length">Jobs: {{ review.jobs.join(', ') }}.</span>
          <span v-if="review.agents.length"> Agents: {{ review.agents.join(', ') }}.</span>
        </p>
        <p v-if="waiting && !recover">
          To keep these messages, cancel and use Edit on the queue first.
        </p>
      </div>
    </template>
    <template #footer>
      <UButton
        label="Cancel"
        autofocus
        color="neutral"
        variant="outline"
        @click="emit('close', 'cancel')"
      />
      <UButton
        v-if="waiting && recover"
        label="Take messages back first"
        color="neutral"
        variant="outline"
        @click="emit('close', 'recover')"
      />
      <UButton
        label="Clear context"
        color="error"
        @click="emit('close', 'clear')"
      />
    </template>
  </UModal>
</template>
