<script setup lang="ts">
// Overview › Agents: every agent this conversation started, the ones working first. A row opens
// its model, context, time and latest steps, with Open (its own conversation) and Stop.
import type { Session } from '~/composables/useSession'
import type { Agent } from '~/utils/omp/agents'
import { clockText, doingOf, isActive, modelText, stepText, workedMs } from '~/utils/omp/agents'
import { errorText } from '~/utils/background'
import { copyItem, vMenu } from '~/utils/menus'

const props = defineProps<{ session: Session }>()
const toast = useToast()

const list = computed(() => [...props.session.agents.value].sort((a, b) => Number(isActive(b)) - Number(isActive(a))))
const pick = props.session.agentPick

const now = ref(Date.now())
const { pause, resume } = useIntervalFn(() => (now.value = Date.now()), 1000, { immediate: false })
watch(() => props.session.activeAgents.value.length, n => (n ? resume() : pause()), { immediate: true })

const compactK = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })
const k = (n: number) => compactK.format(n).toLowerCase()
const ctx = (a: Agent) => (a.contextTokens && a.contextWindow ? Math.max(1, Math.round((a.contextTokens / a.contextWindow) * 100)) : undefined)
const money = (n: number) => (n < 0.01 ? '' : `$${n.toFixed(2)}`)
const side = (a: Agent) => (isActive(a) ? (ctx(a) ? `${ctx(a)}%` : '') : money(a.cost) || clockText(workedMs(a, now.value)))

// The row picked from the transcript scrolls into view.
const rows = useTemplateRef<HTMLElement[]>('rows')
watch(pick, id => id && nextTick(() => rows.value?.find(r => r.dataset.agent === id)?.scrollIntoView({ block: 'nearest' })), { immediate: true })

async function stop(a: Agent) {
  try {
    await props.session.stopAgent(a.id)
  }
  catch (e) {
    toast.add({ title: `Couldn't stop ${a.id}`, description: errorText(e), color: 'error' })
  }
}
</script>

<template>
  <div>
    <template
      v-for="a in list"
      :key="a.id"
    >
      <button
        ref="rows"
        v-menu="() => [[{ label: 'Open', onSelect: () => session.viewAgent(a.id) }, ...isActive(a) ? [{ label: 'Stop', onSelect: () => stop(a) }] : []], [copyItem('Copy ID', a.id)]]"
        type="button"
        class="arow"
        :data-agent="a.id"
        :aria-expanded="pick === a.id"
        @click="pick = pick === a.id ? undefined : a.id"
      >
        <AgentGlyph :status="a.status" />
        <span class="truncate">{{ a.id }}</span>
        <small class="num">{{ side(a) }}</small>
      </button>
      <div
        v-if="pick === a.id"
        class="adetail"
      >
        <p class="mb-1.5 text-[13px] text-default">
          {{ doingOf(a) }}
        </p>
        <div
          v-if="a.model"
          class="kv"
        >
          <span>Model</span><span class="num">{{ modelText(a.model) }}</span>
        </div>
        <div
          v-if="ctx(a)"
          class="kv"
        >
          <span>Context</span><span class="num">{{ ctx(a) }}% of {{ k(a.contextWindow!) }}</span>
        </div>
        <div class="kv">
          <span>{{ isActive(a) ? 'Working for' : 'Worked for' }}</span><span class="num">{{ clockText(workedMs(a, now)) }}</span>
        </div>
        <div
          v-if="a.steps.length"
          class="steps"
        >
          <div
            v-for="(s, i) in a.steps"
            :key="i"
            :class="{ 'text-error': s.error }"
          >
            {{ stepText(s) }}
          </div>
        </div>
        <div class="mt-2 flex gap-1.5">
          <UButton
            label="Open"
            size="xs"
            color="neutral"
            @click="session.viewAgent(a.id)"
          />
          <UButton
            v-if="isActive(a)"
            label="Stop"
            size="xs"
            color="neutral"
            variant="outline"
            @click="stop(a)"
          />
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.arow { display: flex; align-items: center; gap: 8px; width: calc(100% + 16px); margin: 0 -8px; padding: 4px 8px; border-radius: 6px; font-size: 13px; text-align: left; color: var(--ui-text-highlighted); transition: background-color .15s ease-out; }
.arow:hover { background: var(--ui-bg-elevated); }
.arow[aria-expanded="true"] { background: var(--ui-bg-accented); }
.arow:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
.arow small { flex: none; margin-left: auto; font-size: 12px; color: var(--ui-text-dimmed); }
.adetail { padding: 6px 0 10px 20px; animation: adetail-in .16s var(--ease-out); }
.kv { display: flex; align-items: baseline; gap: 6px; padding: 2px 0; font-size: 13px; }
.kv > :last-child { margin-left: auto; font-size: 12.5px; color: var(--ui-text); }
.steps { margin-top: 6px; font-size: 12.5px; line-height: 1.6; color: var(--ui-text-muted); }
.steps > div { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
:root[data-preset="technical"] .steps { font-family: var(--font-mono); font-size: 12px; }
@keyframes adetail-in { from { opacity: 0; transform: translateY(3px); } }
@media (prefers-reduced-motion: reduce) { .adetail { animation: none; } }
</style>
