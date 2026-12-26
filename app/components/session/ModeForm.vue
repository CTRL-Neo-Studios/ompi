<script setup lang="ts">
// Starting a goal or a loop, over the composer (plans/W43-modes.md §3.2, §3.3): opened from the
// Mode menu, filled with what the composer holds. A goal is omp's; a loop is ompi's, as omp has
// none over RPC (W43.D2).
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import { parseTokens } from '~/utils/omp/modes'
import { routeSlash } from '~/utils/omp/slash'
import type { LoopStop } from '~/utils/omp/modes'

const props = defineProps<{ session: Session, text: string }>()
const kind = defineModel<'goal' | 'loop' | undefined>('kind', { required: true })
const emit = defineEmits<{ used: [] }>()
const toast = useToast()

const what = ref(props.text)
const budget = ref('')
const stop = ref<LoopStop['kind']>('rounds')
const rounds = ref(5)
const minutes = ref(30)
const command = ref('')
const compact = ref(false)
const working = ref(false)

const STOPS = [
  { value: 'rounds', label: 'After a number of rounds' },
  { value: 'time', label: 'After a time' },
  { value: 'until', label: 'Until a command succeeds' },
  { value: 'while', label: 'While a command succeeds' },
  { value: 'never', label: 'Never, until stopped' },
]

const ready = computed(() => !!what.value.trim()
  && (kind.value === 'goal' ? !budget.value.trim() || parseTokens(budget.value) !== undefined : (stop.value !== 'until' && stop.value !== 'while') || !!command.value.trim()))

async function start(): Promise<void> {
  if (!ready.value || working.value) return
  const route = routeSlash(what.value, true, props.session.commands.value)
  if (route.kind === 'refuse') return void toast.add({ title: route.reason, color: 'warning' })
  working.value = true
  try {
    const text = what.value.trim()
    if (kind.value === 'goal') await props.session.startGoal(text, parseTokens(budget.value))
    else {
      const s: LoopStop = stop.value === 'rounds'
        ? { kind: 'rounds', n: Math.max(1, Math.round(rounds.value)) }
        : stop.value === 'time'
          ? { kind: 'time', minutes: Math.max(1, minutes.value) }
          : stop.value === 'until' || stop.value === 'while' ? { kind: stop.value, command: command.value.trim() } : { kind: 'never' }
      await props.session.startLoop({ prompt: text, stop: s, compact: compact.value })
    }
    if (text === props.text) emit('used')
    kind.value = undefined
  }
  catch (e) {
    toast.add({ title: kind.value === 'goal' ? 'Couldn\'t start the goal' : 'Couldn\'t start the loop', description: errorText(e), color: 'error' })
  }
  finally {
    working.value = false
  }
}
</script>

<template>
  <form
    class="layer absolute inset-x-0 bottom-full z-10 mb-2 flex flex-col gap-2 rounded-lg border border-default bg-default p-3 shadow-lg"
    @submit.prevent="start"
    @keydown.esc.prevent="kind = undefined"
  >
    <div class="flex items-center gap-1.5 text-sm font-medium text-highlighted">
      <UIcon
        :name="kind === 'goal' ? 'i-lucide-target' : 'i-lucide-repeat'"
        class="size-4"
      />
      {{ kind === 'goal' ? 'Goal' : 'Loop' }}
      <span class="font-normal text-dimmed">· {{ kind === 'goal' ? 'omp keeps working until it is done' : 'the prompt goes again after each turn' }}</span>
    </div>
    <UTextarea
      v-model="what"
      :placeholder="kind === 'goal' ? 'What should be true when it is done?' : 'The prompt to send each round'"
      :rows="2"
      autoresize
      autofocus
      class="w-full"
      @keydown.meta.enter.prevent="start"
    />
    <div
      v-if="kind === 'goal'"
      class="flex items-center gap-2 text-sm text-muted"
    >
      <span>Token budget</span>
      <UInput
        v-model="budget"
        placeholder="none"
        size="sm"
        class="w-24"
        :color="budget.trim() && parseTokens(budget) === undefined ? 'error' : undefined"
      />
      <span class="text-xs text-dimmed">50k, 1.5m; empty for none</span>
    </div>
    <template v-else>
      <div class="flex flex-wrap items-center gap-2 text-sm text-muted">
        <span>Stop</span>
        <USelect
          v-model="stop"
          :items="STOPS"
          size="sm"
          class="w-56"
        />
        <UInput
          v-if="stop === 'rounds'"
          v-model.number="rounds"
          type="number"
          :min="1"
          size="sm"
          class="w-20"
          aria-label="Rounds"
        />
        <template v-else-if="stop === 'time'">
          <UInput
            v-model.number="minutes"
            type="number"
            :min="1"
            size="sm"
            class="w-20"
            aria-label="Minutes"
          />
          <span>minutes</span>
        </template>
        <UInput
          v-else-if="stop === 'until' || stop === 'while'"
          v-model="command"
          placeholder="bun test"
          size="sm"
          class="min-w-40 flex-1 font-mono"
          aria-label="Command"
        />
      </div>
      <UCheckbox
        v-model="compact"
        label="Compact the conversation before each round"
        size="sm"
      />
    </template>
    <div class="flex items-center gap-1.5">
      <UButton
        type="submit"
        :label="kind === 'goal' ? 'Start the goal' : 'Start the loop'"
        size="sm"
        :loading="working"
        :disabled="!ready || (kind === 'loop' && session.streaming.value)"
      />
      <span
        v-if="kind === 'loop' && session.streaming.value"
        class="text-xs text-dimmed"
      >Once this turn ends</span>
      <UButton
        label="Cancel"
        size="sm"
        color="neutral"
        variant="link"
        class="ms-auto"
        @click="kind = undefined"
      />
    </div>
  </form>
</template>
