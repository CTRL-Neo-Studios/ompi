<script setup lang="ts">
// A CI run as a card while omp watches it, and after (plans/W44-watching.md §3.8): each
// workflow, its jobs with a spinner, a check or a cross and the step in progress, a failed job's
// last log lines, and Open for the run in the system browser.
import { openUrl } from '@tauri-apps/plugin-opener'
import type { AgentStatus } from '~/utils/omp/agents'
import { clockText } from '~/utils/omp/agents'
import type { CiState } from '~/utils/omp/ci'
import { ciWatch } from '~/utils/omp/ci'
import type { ToolView } from '~/utils/omp/transcript'

const props = defineProps<{ call: ToolView }>()
const report = useReport()
const ci = computed(() => ciWatch(props.call))
// The agents' glyph says the same five things: waiting, working, done, failed, stopped.
const GLYPH: Record<CiState, AgentStatus> = { queued: 'pending', running: 'running', passed: 'completed', failed: 'failed', skipped: 'aborted', cancelled: 'aborted' }
</script>

<template>
  <div
    v-if="ci"
    class="ci-card"
  >
    <div class="head">
      <i
        v-if="ci.live"
        class="spin work-flow"
        aria-hidden="true"
      />
      <span class="truncate font-medium text-highlighted">{{ ci.title }}</span>
      <button
        v-if="ci.url"
        type="button"
        class="open"
        :title="ci.url"
        @click="openUrl(ci.url).catch(report('open the run'))"
      >
        Open
      </button>
    </div>
    <section
      v-for="(run, r) in ci.runs"
      :key="r"
    >
      <div
        v-if="ci.runs.length > 1"
        class="run"
      >
        {{ run.name }}
      </div>
      <template
        v-for="(job, j) in run.jobs"
        :key="j"
      >
        <div class="job">
          <AgentGlyph :status="GLYPH[job.state]" />
          <span class="truncate">{{ job.name }}<span
            v-if="job.step"
            class="text-muted"
          > · {{ job.step }}</span></span>
          <small
            v-if="job.durationMs !== undefined && job.state !== 'running'"
            class="num"
          >{{ clockText(job.durationMs) }}</small>
        </div>
        <pre
          v-if="job.tail"
          class="tail"
        >{{ job.tail }}</pre>
      </template>
    </section>
    <p
      v-if="!ci.runs.length"
      class="text-muted"
    >
      Waiting for the run to start
    </p>
  </div>
</template>

<style scoped>
.ci-card { display: flex; flex-direction: column; gap: 6px; max-width: 480px; margin: 4px 0 6px; padding: 8px 12px; border: 1px solid var(--ui-border); border-radius: 10px; background: var(--ui-bg-elevated); font-size: 13px; }
.head { display: flex; align-items: center; gap: 8px; min-width: 0; }
.open { flex: none; margin-left: auto; font-size: 12px; color: var(--ui-text-muted); text-decoration: underline; text-underline-offset: 2px; }
.open:hover { color: var(--ui-text-highlighted); }
.open:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: 2px; border-radius: 4px; }
section { display: flex; flex-direction: column; gap: 2px; }
.run { font-size: 12px; color: var(--ui-text-dimmed); }
.job { display: flex; align-items: center; gap: 8px; min-width: 0; color: var(--ui-text); }
.job small { flex: none; margin-left: auto; font-size: 12px; color: var(--ui-text-dimmed); }
.tail { margin: 2px 0 4px 20px; max-height: 14rem; overflow: auto; padding: 6px 10px; border-radius: 6px; background: var(--ui-bg-accented); font-family: var(--font-mono); font-size: 12px; line-height: 1.5; white-space: pre-wrap; word-break: break-word; color: var(--ui-text-muted); }
</style>
