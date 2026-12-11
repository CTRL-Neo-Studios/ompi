<script setup lang="ts">
// Overview › Jobs: background work omp runs beside the conversation (a `bash` call with `async`,
// and the like), running first with how long it has run and, for commands, the last line they
// printed; then the ones that ended, and how. Subagent jobs are in Agents instead.
import type { Session } from '~/composables/useSession'
import type { Job } from '~/utils/omp/jobs'
import { jobGlyph, jobMs, jobTitle } from '~/utils/omp/jobs'
import { clockText } from '~/utils/omp/agents'
import { errorText } from '~/utils/background'
import { copyItem, vMenu } from '~/utils/menus'

const copy = (j: Job) => (j.label ? [copyItem('Copy command', j.label)] : [])

const props = defineProps<{ session: Session }>()
const toast = useToast()

const now = ref(Date.now())
const { pause, resume } = useIntervalFn(() => (now.value = Date.now()), 1000, { immediate: false })
watch(() => props.session.jobs.value.running.length, n => (n ? resume() : pause()), { immediate: true })

const time = (j: Job) => {
  const ms = jobMs(j, now.value)
  return ms === undefined ? '' : clockText(ms)
}

async function stop(j: Job) {
  try {
    await props.session.stopJob(j.id)
  }
  catch (e) {
    toast.add({ title: `Couldn't stop ${jobTitle(j)}`, description: errorText(e), color: 'error' })
  }
}
</script>

<template>
  <div>
    <div
      v-for="j in session.jobs.value.running"
      :key="j.id"
      v-menu="() => [[{ label: 'Stop', icon: 'i-lucide-square', onSelect: () => stop(j) }], copy(j)]"
      class="jrow"
    >
      <AgentGlyph :status="jobGlyph(j)" />
      <div class="min-w-0 flex-1">
        <div class="flex items-baseline gap-2">
          <span
            class="truncate text-highlighted"
            :title="j.label"
          >{{ jobTitle(j) }}</span>
          <small class="num">{{ time(j) }}</small>
        </div>
        <p
          v-if="session.jobLines.value[j.id] || j.caption"
          class="line"
        >
          {{ session.jobLines.value[j.id] || j.caption }}
        </p>
      </div>
      <UButton
        icon="i-lucide-square"
        size="xs"
        color="neutral"
        variant="ghost"
        :aria-label="`Stop ${jobTitle(j)}`"
        title="Stop"
        @click="stop(j)"
      />
    </div>
    <div
      v-for="j in session.jobs.value.recent"
      :key="j.id"
      v-menu="() => copy(j)"
      class="jrow"
    >
      <AgentGlyph :status="jobGlyph(j)" />
      <span
        class="min-w-0 flex-1 truncate"
        :title="j.label"
      >{{ jobTitle(j) }}</span>
      <small class="num">{{ time(j) }}</small>
    </div>
  </div>
</template>

<style scoped>
.jrow { display: flex; align-items: center; gap: 8px; padding: 3px 0; font-size: 13px; color: var(--ui-text-muted); }
.jrow small { flex: none; margin-left: auto; font-size: 12px; color: var(--ui-text-dimmed); }
.line { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 12px/1.5 var(--font-mono); color: var(--ui-text-dimmed); }
</style>
