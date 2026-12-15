<script setup lang="ts">
// The agents one `task` call started, in place of its tool row: who is working, on what, for how
// long, and what they said to each other. A row opens that agent in the sidebar. Outside Minimal
// each row has a track of when the agent worked, and a message is an arrow from its sender's
// track to its receiver's at the moment it was sent.
import type { Agent, AgentMail } from '~/utils/omp/agents'
import { clockText, doingOf, isActive, runOf, workedMs } from '~/utils/omp/agents'
import { copyItem, vMenu } from '~/utils/menus'
import type { ToolView } from '~/utils/omp/transcript'

const props = defineProps<{ call: ToolView, streaming?: boolean }>()
const session = useSessionHere()

// The clock only runs while an agent of this call does.
const now = ref(Date.now())
const run = computed(() => (session ? runOf(props.call.id, session.agents.value, session.agentMail.value, now.value) : undefined))
const running = computed(() => run.value?.agents.filter(isActive).length ?? 0)
const { pause, resume } = useIntervalFn(() => (now.value = Date.now()), 1000, { immediate: false })
watch(running, n => (n ? resume() : (pause(), (now.value = Date.now()))), { immediate: true })

// A saved run: the agents' own files say when they worked and what they were sent.
watch(() => run.value?.agents.map(a => `${a.id} ${isActive(a)}`).join('\n'), () => run.value && session?.loadAgentFacts(run.value.agents.map(a => a.id)), { immediate: true })

const cost = computed(() => run.value?.agents.reduce((n, a) => n + a.cost, 0) ?? 0)
const money = (n: number) => (n < 0.01 ? '' : `$${n.toFixed(2)}`)
const span = computed(() => (run.value ? run.value.to - run.value.from : 1))
const pct = (at: number) => (run.value ? Math.min(100, Math.max(0, ((at - run.value.from) / span.value) * 100)) : 0)
const when = (a: Agent) => [clockText(workedMs(a, now.value)), isActive(a) ? '' : money(a.cost)].filter(Boolean).join(' · ')

function show(a: Agent) {
  if (!session) return
  session.agentPick.value = a.id
  openView('agents')
}

// Messages: one line each; a click opens the whole text, hovering lights its arrow.
const opened = ref(new Set<number>())
const toggle = (k: number) => {
  const next = new Set(opened.value)
  if (!next.delete(k)) next.add(k)
  opened.value = next
}
const hot = ref<number>()

// The arrows need the tracks' place in the roster, in px.
const roster = useTemplateRef<HTMLElement>('roster')
const geom = ref<{ left: number, width: number, mids: Record<string, number> }>()
function measure() {
  const el = roster.value
  const tracks = el ? [...el.querySelectorAll<HTMLElement>('.track')] : []
  const first = tracks[0]?.getBoundingClientRect()
  if (!el || !first?.width) return (geom.value = undefined)
  const base = el.getBoundingClientRect()
  const mids: Record<string, number> = {}
  for (const t of tracks) {
    const r = t.getBoundingClientRect()
    mids[t.dataset.agent ?? ''] = r.top + r.height / 2 - base.top
  }
  geom.value = { left: first.left - base.left, width: first.width, mids }
}
useResizeObserver(roster, measure)
watch(() => run.value?.agents.length, () => nextTick(measure))
const arrows = computed(() => {
  const g = geom.value
  if (!g || !run.value) return []
  return run.value.mail.flatMap((m: AgentMail, k) => {
    const y0 = g.mids[m.from]
    if (y0 === undefined || !m.at) return []
    const x = g.left + (pct(m.at) / 100) * g.width
    const y = g.mids[m.to]
    const d = y !== undefined && y > y0 ? -1 : 1
    return [{ k, x, y0, arm: y === undefined || y === y0 ? undefined : { line: `M${x} ${y0}V${y + d * 4}`, tip: `M${x} ${y + d}l-3 ${d * 5}h6z` } }]
  })
})
</script>

<template>
  <ToolCard
    v-if="!run"
    :call="call"
    :streaming="streaming"
  />
  <div
    v-else
    class="agents"
  >
    <div class="ag-head">
      <b>{{ run.agents.length === 1 ? '1 agent' : `${run.agents.length} agents` }}{{ running ? '' : ' finished' }}</b>
      <span v-if="running">{{ running }} running</span>
      <span class="num">{{ [clockText(span), running ? '' : money(cost)].filter(Boolean).join(' · ') }}</span>
    </div>

    <div
      ref="roster"
      class="roster"
      :class="{ parallel: running > 1 }"
    >
      <button
        v-for="(a, i) in run.agents"
        :key="a.id"
        v-menu="() => [[{ label: `Show ${a.id}`, onSelect: () => show(a) }], [copyItem('Copy ID', a.id)]]"
        type="button"
        class="ag"
        :class="{ done: !isActive(a), on: session?.agentPick.value === a.id }"
        :style="{ animationDelay: `${Math.min(i, 8) * 40}ms` }"
        :title="`Show ${a.id}`"
        @click="show(a)"
      >
        <AgentGlyph :status="a.status" />
        <b>{{ a.id }}</b>
        <span class="doing">{{ doingOf(a) }}</span>
        <span
          class="track micro"
          :data-agent="a.id"
          aria-hidden="true"
        >
          <i
            v-for="([from, to], n) in a.spans"
            :key="n"
            :style="{ left: `${pct(from)}%`, width: `${Math.max(pct(to ?? now) - pct(from), 0.5)}%` }"
          />
        </span>
        <span class="when num">{{ when(a) }}</span>
      </button>
      <svg
        class="links micro"
        aria-hidden="true"
      >
        <g
          v-for="a in arrows"
          :key="a.k"
          :class="{ hot: hot === a.k }"
        >
          <circle
            :cx="a.x"
            :cy="a.y0"
            r="2.2"
          />
          <template v-if="a.arm">
            <path :d="a.arm.line" />
            <path
              class="tip"
              :d="a.arm.tip"
            />
          </template>
        </g>
      </svg>
    </div>

    <div
      v-if="run.mail.length"
      class="thread"
    >
      <button
        v-for="(m, k) in run.mail"
        :key="k"
        type="button"
        class="irc"
        :class="{ open: opened.has(k), hot: hot === k }"
        :aria-expanded="opened.has(k)"
        @click="toggle(k)"
        @mouseenter="hot = k"
        @mouseleave="hot = undefined"
      >
        <span class="who">{{ m.from }}<em aria-label="to">→</em>{{ m.to }}</span>
        <span class="txt">{{ m.body }}</span>
        <time v-if="m.at">{{ clockText(m.at - run.from) }}</time>
      </button>
    </div>
  </div>
</template>

<style scoped>
.agents { display: flex; flex-direction: column; gap: 2px; min-width: 0; font-size: 13px; color: var(--ui-text-muted); }
.ag-head { display: flex; align-items: baseline; gap: 8px; padding: 2px 0; }
.ag-head b { font-weight: 500; color: var(--ui-text-highlighted); }
.ag-head .num { font-size: 12px; color: var(--ui-text-dimmed); }
.roster { position: relative; display: grid; grid-template-columns: 12px max-content minmax(72px, 1.4fr) minmax(56px, 1fr) max-content; column-gap: 10px; margin: 2px 0 6px; }
.ag { grid-column: 1 / -1; display: grid; grid-template-columns: subgrid; align-items: center; padding: 4px 8px; margin: 0 -8px; border-radius: 6px; text-align: left; animation: ag-rise .18s var(--ease-out) backwards; transition: background-color .15s ease-out; }
.ag:hover, .ag.on { background: var(--ui-bg-elevated); }
.ag:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
.ag b { max-width: 14ch; overflow: hidden; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; color: var(--ui-text-highlighted); }
.ag .doing { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ag.done .doing { color: var(--ui-text); }
.track { position: relative; height: 12px; }
.track i { position: absolute; top: 5px; height: 2px; border-radius: 1px; background: var(--ui-text-highlighted); }
.ag .when { grid-column: 5; font-size: 12px; white-space: nowrap; text-align: right; color: var(--ui-text-dimmed); }
.links { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; }
.links g { color: var(--ui-text-dimmed); transition: color .15s ease-out; }
.links g.hot { color: var(--ui-primary); }
.links path { fill: none; stroke: currentColor; stroke-width: 1.2; }
.links .tip, .links circle { fill: currentColor; stroke: none; }
.thread { display: flex; flex-direction: column; }
.irc { display: grid; grid-template-columns: max-content minmax(0, 1fr) max-content; column-gap: 10px; align-items: baseline; padding: 3px 8px; margin: 0 -8px; border-radius: 6px; text-align: left; animation: ag-rise .18s var(--ease-out) backwards; transition: background-color .15s ease-out; }
.irc:hover, .irc.hot { background: var(--ui-bg-elevated); }
.irc:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
.irc .who { white-space: nowrap; color: var(--ui-text-highlighted); }
.irc .who em { padding: 0 3px; font-style: normal; color: var(--ui-text-dimmed); }
.irc .txt { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.irc.open .txt { white-space: pre-wrap; color: var(--ui-text); }
.irc time { font-family: var(--font-mono); font-size: 12px; color: var(--ui-text-dimmed); }
@keyframes ag-rise { from { opacity: 0; transform: translateY(3px); } }
/* Minimal: no tracks and no arrows; the row is status, name, what it is doing, and the time. */
:root[data-preset="minimal"] .micro { display: none; }
:root[data-preset="technical"] :is(.ag-head, .irc .who) { font-family: var(--font-mono); }
:root[data-preset="technical"] .ag-head { font-size: 11px; letter-spacing: .06em; text-transform: uppercase; }
@media (prefers-reduced-motion: reduce) { .ag, .irc { animation: none; } }
</style>
