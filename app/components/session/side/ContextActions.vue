<script setup lang="ts">
// The Context section: its figures (the slot), and what can be done with them (plans/W72 §5). The rare
// actions are in the heading's menu (plans/W78-calmer-workspace.md §3), each with what it does or
// why it can't now. What stays in the panel is live or a result: messages waiting behind a turn,
// a saved handoff, a failure.
import type { DropdownMenuItem } from '@nuxt/ui'
import { openPath, revealItemInDir } from '@tauri-apps/plugin-opener'
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import { noFresh } from '~/utils/omp/slash'

const props = defineProps<{ session: Session }>()
const tabs = useTabs()
const clear = useClearContext()
const current = () => tabs.activeSession.value === props.session
const controls = computed(() => props.session.context)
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

/** Why the context can't be cleared now. */
const kept = computed(() => {
  if (props.session.scheduled.value.length) return 'Messages are scheduled. Wait for them, or cancel them first.'
  if (props.session.goal.value?.status === 'active') return 'Pause the goal first, so work won’t start again.'
  return idle.value ? undefined : 'Wait for the current work to finish.'
})
const items = computed<DropdownMenuItem[][]>(() => {
  const s = props.session
  const c = controls.value
  const scheduled = s.scheduled.value.length
  return [
    [
      {
        label: 'Save handoff',
        icon: 'i-lucide-save',
        description: 'Save this branch locally as it stands. No model or upload.',
        disabled: locked.value,
        onSelect: () => void run(c.saveHandoff),
      },
      {
        label: 'Reconnect to provider',
        icon: 'i-lucide-refresh-cw',
        description: !c.reconnectSupported.value ? noFresh : idle.value ? 'Reset only the provider stream. This doesn’t sign in or test the connection.' : 'Wait for the current work to finish.',
        disabled: locked.value || !idle.value || !c.reconnectSupported.value,
        onSelect: () => void run(() => c.reconnect(current)),
      },
    ],
    [
      ...(scheduled ? [{ label: 'Review scheduled messages', icon: 'i-lucide-clock', onSelect: () => (s.scheduledOpen.value = true) }] : []),
      {
        label: 'Clear context…',
        icon: 'i-lucide-history',
        color: 'error',
        description: kept.value ?? 'Start the model’s memory afresh. The conversation stays, and you review it first.',
        disabled: locked.value || !!kept.value,
        onSelect: () => void run(() => clear(s, current)),
      },
    ],
  ]
})
const working = computed(() => controls.value.saving.value ? 'Saving a handoff…' : controls.value.pending.value === 'fresh' ? 'Reconnecting…' : controls.value.pending.value === 'clear' ? 'Clearing the context…' : '')
</script>

<template>
  <SideSection
    id="side-context"
    title="Context"
    open
  >
    <template #actions>
      <UDropdownMenu
        :items="items"
        :content="{ align: 'end' }"
        :ui="{ content: 'w-72', itemDescription: 'whitespace-normal' }"
      >
        <UButton
          icon="i-lucide-ellipsis"
          color="neutral"
          variant="ghost"
          size="xs"
          aria-label="Context actions"
        />
      </UDropdownMenu>
    </template>
    <slot />
    <p
      v-if="working"
      role="status"
      class="side-note mt-2"
    >
      {{ working }}
    </p>
    <div
      v-if="controls.handoff.value !== undefined"
      role="status"
      class="mt-2 max-w-full text-xs"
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
      v-if="queued && session.streaming.value && session.queueSupported.value && !session.compacting.value && !session.shellRunning.value"
      label="Stop and take messages back"
      class="mt-2"
      size="xs"
      variant="outline"
      color="neutral"
      :disabled="locked"
      @click="run(session.stopAndRecover)"
    />
    <p
      v-if="problem"
      role="alert"
      class="mt-2 text-xs wrap-anywhere text-error"
    >
      {{ problem }}
    </p>
  </SideSection>
</template>
