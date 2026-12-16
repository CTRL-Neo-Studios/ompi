<script setup lang="ts">
// The Agents view (plans/W39-agent-hub.md): every agent this session started, as a tree by who
// started whom, with what they spent beside the session's own. A row opens its details in
// place, one at a time: model, context, usage, where it came from, what it wrote; Open (its own
// conversation) and Stop. A finished or parked agent takes a message in its conversation and
// works again (W39.D3). Advisors list apart, read-only (W39.D5).
import type { Session } from '~/composables/useSession'
import type { Agent } from '~/utils/omp/agents'
import { clockText, doingOf, isActive, modelText, stepText, workedMs } from '~/utils/omp/agents'
import { AGENT_FILTERS, agentRows, agentTotals, rosterAgents } from '~/utils/omp/roster'
import type { AgentFilter } from '~/utils/omp/roster'
import { errorText } from '~/utils/background'
import { baseName } from '~/utils/paths'
import { copyItem, revealItem, vMenu } from '~/utils/menus'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import { fileManager } from '~/utils/platform'

const props = defineProps<{ session: Session }>()
const toast = useToast()
const pick = props.session.agentPick

// omp's record, read again whenever an agent starts or stops (a revived one, a resumed session).
const roster = props.session.roster
watch(() => [props.session.handle.value, props.session.agents.value.map(a => `${a.id}:${a.status}`).join()], () => {
  if (props.session.handle.value !== undefined) void props.session.loadRoster().catch(() => undefined)
}, { immediate: true })

const all = computed(() => rosterAgents(props.session.agents.value, roster.value.agents))
const byId = computed(() => new Map(roster.value.agents.map(e => [e.id, e])))
const advisors = computed(() => all.value.filter(a => byId.value.get(a.id)?.kind === 'advisor'))
const agents = computed(() => all.value.filter(a => byId.value.get(a.id)?.kind !== 'advisor'))

const filter = ref<AgentFilter>('all')
const query = ref('')
/** Agents whose fold the user changed. */
const toggled = ref(new Set<string>())
function fold(id: string) {
  const next = new Set(toggled.value)
  if (!next.delete(id)) next.add(id)
  toggled.value = next
}
const rows = computed(() => agentRows(agents.value, roster.value.agents, filter.value, query.value, toggled.value))
/** Agents started agents: rows leave room for the fold control, so names line up. */
const tree = computed(() => rows.value.some(r => r.kids || r.depth))
const totals = computed(() => agentTotals(agents.value, roster.value.spend))
// Filters and search earn their space once there is something to find.
const many = computed(() => agents.value.length > 5)

const now = ref(Date.now())
const { pause, resume } = useIntervalFn(() => (now.value = Date.now()), 1000, { immediate: false })
watch(() => props.session.activeAgents.value.length, n => (n ? resume() : pause()), { immediate: true })

const compactK = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })
const k = (n: number) => compactK.format(n).toLowerCase()
const ctx = (a: Agent) => (a.contextTokens && a.contextWindow ? Math.max(1, Math.round((a.contextTokens / a.contextWindow) * 100)) : undefined)
const money = (n: number) => (n < 0.01 ? '' : `$${n.toFixed(2)}`)
const side = (a: Agent) => (isActive(a) ? (ctx(a) ? `${ctx(a)}%` : '') : money(a.cost) || clockText(workedMs(a, now.value)))
const head = computed(() => {
  const t = totals.value
  const parts = [`${t.count} ${t.count === 1 ? 'agent' : 'agents'}`]
  if (t.working) parts.push(`${t.working} working`)
  if (money(t.cost)) parts.push(t.session !== undefined && money(t.session) ? `${money(t.cost)} of this session's ${money(t.session)}` : money(t.cost))
  if (t.tokens) parts.push(`${k(t.tokens)} tokens`)
  return parts.join(' · ')
})
const used = (a: Agent) => [`${a.requests} requests`, `${a.toolCount} calls`, a.tokens ? `${k(a.tokens)} tokens` : '', money(a.cost)].filter(Boolean).join(' · ')
const parked = (a: Agent) => byId.value.get(a.id)?.status === 'parked'
const wrote = (a: Agent) => {
  const e = byId.value.get(a.id)
  return [e?.outputPath, e?.patchPath].filter((p): p is string => !!p)
}

// The row picked from the conversation scrolls into view.
const rowEls = useTemplateRef<HTMLElement[]>('rowEls')
watch(pick, id => id && nextTick(() => rowEls.value?.find(r => r.dataset.agent === id)?.scrollIntoView({ block: 'nearest' })), { immediate: true })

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
  <div class="side-pane">
    <p
      v-if="!all.length"
      class="side-note flex items-center gap-3"
    >
      <span
        class="etching agents"
        aria-hidden="true"
      />
      Agents started in this session will appear here.
    </p>
    <template v-else>
      <div>
        <p class="num text-[13px] text-muted">
          {{ head }}
        </p>
        <div
          v-if="many"
          class="mt-2 flex flex-col gap-1.5"
        >
          <UTabs
            v-model="filter"
            :items="AGENT_FILTERS"
            :content="false"
            variant="link"
            size="xs"
          />
          <UInput
            v-model="query"
            icon="i-lucide-search"
            placeholder="Search agents"
            size="sm"
          />
        </div>
      </div>

      <section>
        <p
          v-if="!rows.length"
          class="side-note"
        >
          No agent here.
        </p>
        <template
          v-for="r in rows"
          :key="r.agent.id"
        >
          <div
            class="arow-wrap"
            :style="{ paddingLeft: `${r.depth * 14}px` }"
          >
            <button
              v-if="r.kids"
              type="button"
              class="afold"
              :aria-label="r.folded ? `Show the agents ${r.agent.id} started` : `Hide the agents ${r.agent.id} started`"
              :aria-expanded="!r.folded"
              @click="fold(r.agent.id)"
            >
              <UIcon
                name="i-lucide-chevron-right"
                :class="{ 'rotate-90': !r.folded }"
              />
            </button>
            <span
              v-else-if="tree"
              class="afold"
            />
            <button
              ref="rowEls"
              v-menu="() => [[{ label: 'Open', onSelect: () => session.viewAgent(r.agent.id) }, ...isActive(r.agent) ? [{ label: 'Stop', onSelect: () => stop(r.agent) }] : []], [copyItem('Copy ID', r.agent.id)]]"
              type="button"
              class="arow"
              :data-agent="r.agent.id"
              :aria-expanded="pick === r.agent.id"
              @click="pick = pick === r.agent.id ? undefined : r.agent.id"
            >
              <AgentGlyph :status="r.agent.status" />
              <span class="truncate">{{ r.agent.id }}</span>
              <span class="kind">{{ r.agent.kind }}</span>
              <small class="num">{{ r.folded ? `+${r.kids}` : side(r.agent) }}</small>
            </button>
          </div>
          <div
            v-if="pick === r.agent.id"
            class="adetail"
            :style="{ marginLeft: `${r.depth * 14}px` }"
          >
            <p class="mb-1.5 text-[13px] text-default">
              {{ doingOf(r.agent) }}
            </p>
            <div
              v-if="r.agent.model"
              class="kv"
            >
              <span>Model</span><span class="num">{{ modelText(r.agent.model) }}</span>
            </div>
            <div
              v-if="ctx(r.agent)"
              class="kv"
            >
              <span>Context</span><span class="num">{{ ctx(r.agent) }}% of {{ k(r.agent.contextWindow!) }}</span>
            </div>
            <div class="kv">
              <span>{{ isActive(r.agent) ? 'Working for' : 'Worked for' }}</span><span class="num">{{ clockText(workedMs(r.agent, now)) }}</span>
            </div>
            <div class="kv">
              <span>Used</span><span class="num">{{ used(r.agent) }}</span>
            </div>
            <div
              v-if="byId.get(r.agent.id)?.parentId && byId.get(r.agent.id)?.parentId !== 'Main'"
              class="kv"
            >
              <span>Started by</span>
              <button
                type="button"
                class="hover:text-highlighted"
                @click="pick = byId.get(r.agent.id)!.parentId"
              >
                {{ byId.get(r.agent.id)!.parentId }}
              </button>
            </div>
            <div
              v-for="p in wrote(r.agent)"
              :key="p"
              v-menu="() => [[revealItem(p)], [copyItem('Copy path', p)]]"
              class="kv"
            >
              <span>Wrote</span>
              <button
                type="button"
                class="truncate hover:text-highlighted"
                :title="`Show in ${fileManager}`"
                @click="revealItemInDir(p)"
              >
                {{ baseName(p) }}
              </button>
            </div>
            <div
              v-if="byId.get(r.agent.id)?.branchName"
              class="kv"
            >
              <span>Branch</span><span class="truncate">{{ byId.get(r.agent.id)!.branchName }}</span>
            </div>
            <div
              v-if="r.agent.steps.length"
              class="steps"
            >
              <div
                v-for="(s, i) in r.agent.steps"
                :key="i"
                :class="{ 'text-error': s.error }"
              >
                {{ stepText(s) }}
              </div>
            </div>
            <p
              v-if="!isActive(r.agent) && session.caps.value.agents"
              class="side-note mt-2"
            >
              {{ parked(r.agent) ? 'Resting: omp closed its session.' : 'Finished.' }} A message in its conversation starts it again, at its model's cost.
            </p>
            <div class="mt-2 flex gap-1.5">
              <UButton
                label="Open"
                size="xs"
                color="neutral"
                @click="session.viewAgent(r.agent.id)"
              />
              <UButton
                v-if="isActive(r.agent)"
                label="Stop"
                size="xs"
                color="neutral"
                variant="outline"
                @click="stop(r.agent)"
              />
            </div>
          </div>
        </template>
      </section>

      <section v-if="advisors.length">
        <h3 class="side-sec">
          Advisors
        </h3>
        <button
          v-for="a in advisors"
          :key="a.id"
          v-menu="() => [[{ label: 'Open', onSelect: () => session.viewAgent(a.id) }], [copyItem('Copy ID', a.id)]]"
          type="button"
          class="arow"
          title="Open its conversation (read-only)"
          @click="session.viewAgent(a.id)"
        >
          <AgentGlyph :status="a.status" />
          <span class="truncate">{{ a.id }}</span>
          <small class="num">{{ money(a.cost) }}</small>
        </button>
      </section>
    </template>
  </div>
</template>

<style scoped>
.arow-wrap { display: flex; align-items: center; margin: 0 -8px; }
.arow-wrap > .arow { flex: 1; min-width: 0; width: auto; margin: 0; }
.afold { display: inline-flex; flex: none; width: 16px; height: 16px; margin-left: 4px; align-items: center; justify-content: center; border-radius: 4px; color: var(--ui-text-dimmed); }
.afold:hover { color: var(--ui-text-highlighted); }
.afold :deep(svg) { width: 12px; height: 12px; transition: rotate .15s var(--ease-out); }
.arow { display: flex; align-items: center; gap: 8px; width: calc(100% + 16px); margin: 0 -8px; padding: 4px 8px; border-radius: 6px; font-size: 13px; text-align: left; color: var(--ui-text-highlighted); transition: background-color .15s ease-out; }
.arow:hover { background: var(--ui-bg-elevated); }
.arow[aria-expanded="true"] { background: var(--ui-bg-accented); }
.arow:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
.arow .kind { flex: none; font-size: 12px; color: var(--ui-text-dimmed); }
.arow small { flex: none; margin-left: auto; font-size: 12px; color: var(--ui-text-dimmed); }
.adetail { padding: 6px 0 10px 20px; animation: adetail-in .16s var(--ease-out); }
.kv { display: flex; align-items: baseline; gap: 6px; padding: 2px 0; font-size: 13px; }
.kv > :first-child { flex: none; }
.kv > :last-child { min-width: 0; margin-left: auto; font-size: 12.5px; text-align: right; color: var(--ui-text); }
.steps { margin-top: 6px; font-size: 12.5px; line-height: 1.6; color: var(--ui-text-muted); }
.steps > div { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
:root[data-preset="technical"] .steps { font-family: var(--font-mono); font-size: 12px; }
@keyframes adetail-in { from { opacity: 0; transform: translateY(3px); } }
@media (prefers-reduced-motion: reduce) { .adetail { animation: none; } }
</style>
