<script setup lang="ts">
import { openPath, revealItemInDir } from '@tauri-apps/plugin-opener'
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import { noFresh } from '~/utils/omp/slash'

const props = defineProps<{ session: Session }>()
const tabs = useTabs()
const clear = useClearContext()
const current = () => tabs.activeSession.value === props.session
const controls = computed(() => props.session.context)
const scheduledOpen = computed(() => props.session.scheduledOpen)
const locked = computed(() => props.session.controlBusy.value || controls.value.saving.value || props.session.handle.value === undefined)
const idle = computed(() => controls.value.idle.value && !props.session.shellRunning.value && !props.session.admitting.value)
const queued = computed(() => {
  const q = props.session.queue.value
  return q && q.steering.length + q.followUp.length
})
const problem = ref('')
async function run(action: () => Promise<unknown>) {
  problem.value = ''
  try {
    await action()
  }
  catch (e) {
    problem.value = errorText(e)
  }
}
</script>

<template>
  <div class="mt-2 flex flex-col items-start gap-1.5">
    <UButton
      label="Save handoff"
      size="sm"
      variant="outline"
      :loading="controls.saving.value"
      :disabled="locked"
      @click="run(controls.saveHandoff)"
    />
    <p class="side-note">
      Save this branch locally as it stands. No model or upload.
    </p>
    <div
      v-if="controls.handoff.value !== undefined"
      role="status"
      class="max-w-full text-xs"
    >
      <template v-if="controls.handoff.value">
        <p class="select-text wrap-anywhere">
          {{ controls.handoff.value }}
        </p>
        <UButton
          label="Open"
          size="xs"
          variant="link"
          @click="run(() => openPath(controls.handoff.value!))"
        />
        <UButton
          label="Reveal"
          size="xs"
          variant="link"
          @click="run(() => revealItemInDir(controls.handoff.value!))"
        />
      </template>
      <template v-else>
        No recorded task to hand off yet.
      </template>
    </div>
    <UButton
      label="Reconnect to provider"
      size="sm"
      variant="outline"
      :disabled="locked || !idle || !controls.reconnectSupported.value"
      :loading="controls.pending.value === 'fresh'"
      @click="run(() => controls.reconnect(current))"
    />
    <p class="side-note">
      {{ controls.reconnectSupported.value ? 'Reset only the provider stream while idle. This doesn’t sign in or test the connection.' : noFresh }}
    </p>
    <UButton
      label="Clear context…"
      size="sm"
      color="error"
      variant="ghost"
      class="-ms-2"
      :loading="controls.pending.value === 'clear'"
      :disabled="locked || !idle || !!session.scheduled.value.length || session.goal.value?.status === 'active'"
      @click="run(() => clear(session, current))"
    />
    <p
      v-if="session.scheduled.value.length"
      class="side-note"
    >
      Scheduled input is separate. Wait for it or
      <button
        type="button"
        class="underline"
        @click="scheduledOpen.value = true"
      >
        review scheduled messages
      </button> before clearing.
    </p>
    <p
      v-else-if="session.goal.value?.status === 'active'"
      class="side-note"
    >
      Pause the goal before clearing so work won’t start again.
    </p>
    <p
      v-else-if="!idle"
      class="side-note"
    >
      Wait for the current work to finish before clearing.
    </p>
    <UButton
      v-if="queued && session.streaming.value && session.queueSupported.value && !session.compacting.value && !session.shellRunning.value"
      label="Stop and take messages back"
      size="xs"
      variant="outline"
      color="neutral"
      :disabled="locked"
      @click="run(session.stopAndRecover)"
    />
    <p
      v-if="problem"
      role="alert"
      class="text-xs wrap-anywhere text-error"
    >
      {{ problem }}
    </p>
  </div>
</template>
