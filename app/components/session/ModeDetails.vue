<script setup lang="ts">
// The goal's or the loop's controls over the composer, opened from its part of the live line
// (plans/W43-modes.md §3.2, §3.3): what it is working on, and Pause, Resume, Drop or Stop.
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import { goalLine, loopLine, parseTokens } from '~/utils/omp/modes'

const props = defineProps<{ session: Session }>()
const toast = useToast()
const goal = computed(() => props.session.goal.value)
const loop = computed(() => props.session.loop.value)
const budget = ref<string>()

async function run(what: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn()
  }
  catch (e) {
    toast.add({ title: `Couldn't ${what}`, description: errorText(e), color: 'error' })
  }
}
function setBudget(): void {
  const raw = budget.value?.trim() ?? ''
  const n = raw ? parseTokens(raw) : undefined
  if (raw && n === undefined) return void toast.add({ title: 'A budget like 50k or 1.5m', color: 'warning' })
  budget.value = undefined
  void run('change the budget', () => props.session.setGoalBudget(n))
}
</script>

<template>
  <div
    v-if="session.modeOpen.value && (goal || loop)"
    class="mb-2 flex flex-col gap-2 rounded-lg border border-default bg-elevated/50 px-3 py-2 text-sm"
  >
    <template v-if="goal">
      <div class="flex items-start gap-2">
        <UIcon
          name="i-lucide-target"
          class="mt-0.5 size-4 shrink-0"
          :class="goal.status === 'active' ? 'text-primary' : 'text-warning'"
        />
        <div class="min-w-0 flex-1">
          <p class="text-highlighted">
            {{ goal.objective }}
          </p>
          <p class="text-xs text-dimmed">
            {{ goalLine(goal) }}
          </p>
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-1.5">
        <UButton
          v-if="goal.status === 'active'"
          label="Pause"
          size="xs"
          color="neutral"
          variant="outline"
          @click="run('pause the goal', session.pauseGoal)"
        />
        <UButton
          v-else-if="goal.status === 'paused'"
          label="Resume"
          size="xs"
          color="neutral"
          @click="run('resume the goal', session.resumeGoal)"
        />
        <template v-if="session.caps.value.goal">
          <UInput
            v-if="budget !== undefined"
            v-model="budget"
            placeholder="none"
            size="xs"
            class="w-24"
            autofocus
            aria-label="Token budget"
            @keydown.enter.prevent="setBudget"
            @keydown.esc.prevent="budget = undefined"
          />
          <UButton
            :label="budget === undefined ? 'Change budget' : 'Set'"
            size="xs"
            color="neutral"
            variant="ghost"
            @click="budget === undefined ? (budget = goal.tokenBudget ? String(goal.tokenBudget) : '') : setBudget()"
          />
        </template>
        <UButton
          label="Drop"
          size="xs"
          color="error"
          variant="ghost"
          class="ms-auto"
          @click="run('drop the goal', session.dropGoal)"
        />
      </div>
    </template>
    <template v-else-if="loop">
      <div class="flex items-start gap-2">
        <UIcon
          name="i-lucide-repeat"
          class="mt-0.5 size-4 shrink-0"
          :class="loop.paused ? 'text-warning' : 'text-primary'"
        />
        <div class="min-w-0 flex-1">
          <p class="line-clamp-3 whitespace-pre-line text-highlighted">
            {{ loop.spec.prompt }}
          </p>
          <p class="text-xs text-dimmed">
            {{ loopLine(loop, Date.now()) }}{{ loop.spec.compact ? ' · compacts between rounds' : '' }}
          </p>
        </div>
      </div>
      <div class="flex items-center gap-1.5">
        <UButton
          v-if="loop.paused"
          label="Resume"
          size="xs"
          color="neutral"
          @click="session.resumeLoop()"
        />
        <UButton
          label="Stop the loop"
          size="xs"
          color="error"
          variant="ghost"
          class="ms-auto"
          @click="session.stopLoop()"
        />
      </div>
    </template>
  </div>
</template>
