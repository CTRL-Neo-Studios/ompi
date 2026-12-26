<script setup lang="ts">
// The Session view (UI-OVERHAUL §7, plans/W12-focus.md §3.3): what is live open, what is finished
// or reference folded to one line, and a section with nothing to say not shown. How full the
// context is shows as a percentage and a bar (Minimal) or a large figure over a grid of 100 dots,
// one per percent; what fills it opens on a click, and hovering a row picks out its share.
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import type { ContextBreakdown } from '~/utils/omp/types'
import type { SessionStats } from '~/utils/omp/usage'
import type { GitStatus } from '~/utils/omp/git'
import { sameFolder, tilde } from '~/utils/paths'
import { contextDots, contextParts, messagesSplit } from '~/utils/omp/sidebar'
import type { MessagesSplit } from '~/utils/omp/sidebar'
import { callsLabel } from '~/utils/omp/tools'
import { activePath } from '~/utils/omp/transcript'
import { todoSummary } from '~/utils/omp/todos'
import { isRunning, serverLook } from '~/utils/omp/servers'
import type { LanguageServer } from '~/utils/omp/servers'
import { openPath } from '@tauri-apps/plugin-opener'
import { advisorState } from '~/utils/omp/modes'

const props = defineProps<{ session: Session }>()
const todo = computed(() => todoSummary(props.session.todos.value))
const toast = useToast()

// The project's folders (plans/W56-projects.md §3.5).
const project = computed(() => props.session.target.project?.())
const workspace = computed(() => ws.byId(props.session.target.workspaceId))
const folders = useProjectFolders()

const breakdown = ref<ContextBreakdown>()
const usage = computed(() => props.session.state.value?.contextUsage)
const model = computed(() => props.session.state.value?.model)
const capacityHere = computed(() => usage.value?.contextWindow ?? model.value?.contextWindow)
const revision = useState('omp-model-revision', () => 0)
watch([revision, () => props.session.handle.value, () => props.session.phase.value, () => props.session.items.value.length,
  () => props.session.items.value[0]?.entryId,
  () => model.value?.provider, () => model.value?.id, capacityHere], async (_, __, cleanup) => {
  const s = props.session
  breakdown.value = undefined
  if (!s.caps.value.context || s.handle.value === undefined || s.phase.value !== 'idle') return
  let stale = false
  cleanup(() => {
    stale = true
  })
  const result = await s.contextBreakdown().catch(() => undefined)
  if (!stale && (!capacityHere.value || capacityHere.value === result?.contextWindow)) breakdown.value = result
}, { immediate: true })
const detailed = computed(() => (breakdown.value && !breakdown.value.unavailable ? breakdown.value : undefined))
const capacity = computed(() => capacityHere.value ?? detailed.value?.contextWindow ?? 0)
const parts = computed(() => (detailed.value ? contextParts(detailed.value) : []))
const used = computed(() => (detailed.value ? parts.value.reduce((n, p) => n + p.tokens, 0) : usage.value?.tokens ?? 0))
// Returning to standard context can put the conversation over the limit. Cap the bar, not the number.
const percent = computed(() => (capacity.value ? Math.round((used.value / capacity.value) * 100) : 0))
/** Where omp compacts on its own: the window less the room it keeps for that. */
const compactAt = computed(() => {
  const keep = detailed.value?.autoCompactBufferTokens
  if (!keep || !capacity.value || keep >= capacity.value) return undefined
  const tokens = capacity.value - keep
  return { tokens, percent: Math.round((tokens / capacity.value) * 100) }
})
const dots = computed(() => contextDots(parts.value.length ? parts.value : [{ tokens: used.value }], capacity.value))
// Each filled dot takes the field's colour where it sits, the newest hottest (§5).
const field = useField()
const filledCount = computed(() => dots.value.filter(d => d.filled).length)
const dotColour = (i: number) => {
  void field.beat.value
  return meterColour(field, i, filledCount.value)
}

/** The breakdown row under the pointer. */
const pick = ref<number>()
/** The breakdown rows are reference: shown on request. */
const breakdownShown = ref(false)
/** What Messages hold, asked for only while the rows are open (plans/W83). */
const split = ref<MessagesSplit>()
watch([detailed, breakdownShown], async ([b, shown], _, cleanup) => {
  split.value = undefined
  if (!b || !shown) return
  let stale = false
  cleanup(() => {
    stale = true
  })
  const more = await props.session.contextBreakdown(true).catch(() => undefined)
  if (!stale && more) split.value = messagesSplit(more)
})
const compactions = computed(() => (breakdownShown.value ? activePath(props.session.tree.value, props.session.leafId.value).filter(e => e.type === 'compaction') : []))
const jobs = computed(() => props.session.jobs.value)
const agentsRunning = computed(() => props.session.agents.value.filter(a => a.status === 'running').length)

const compactK = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })
const k = (n: number) => compactK.format(n).toLowerCase()

// This session's totals (omp's `/session` numbers), after each turn.
const ui = useUi()
const stats = ref<SessionStats>()
const repo = ref<GitStatus>()
const ws = useWorkspaces()
/** Shown when the session works outside its project's folder: a worktree, or after `/move`. */
const folder = computed(() => {
  const cwd = props.session.target.cwd
  return sameFolder(workspace.value?.path ?? '') === sameFolder(cwd) ? undefined : tilde(cwd, ws.home.value)
})
watch(() => [props.session.settled.value, props.session.handle.value, props.session.target.cwd] as const, async () => {
  if (props.session.handle.value === undefined) return
  stats.value = await props.session.stats().catch(() => stats.value)
  // The branch is normal state, so it shows here and in the Git view, not in the header
  // (plans/W10-git.md, W10.D5).
  if (props.session.caps.value.git) repo.value = await props.session.gitStatus().catch(() => repo.value)
}, { immediate: true })

const roomOpen = ref(false)
/** What Make room opens to drop. */
const roomDrop = ref<string>()
watch(roomOpen, open => open || (roomDrop.value = undefined))
const roomButton = useTemplateRef<{ $el: HTMLElement }>('roomButton')
function dropOutput() {
  // The form hangs from this button, and would leave a small window along with it.
  roomButton.value?.$el.scrollIntoView({ block: 'nearest' })
  roomDrop.value = 'elide'
  roomOpen.value = true
}

// The Advisor's model and spend while it is on (plans/W43-modes.md §3.4).
const advisor = computed(() => props.session.modes.value.advisor)
const ADVISOR_STATUS: Record<string, string> = { running: 'watching', quota_exhausted: 'out of quota', error: 'failed', no_model: 'no model' }
async function editGuide() {
  try {
    await openPath(await props.session.advisorGuide())
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t open WATCHDOG.md', description: errorText(e), color: 'error' })
  }
}

// The project's services and language servers (plans/W44-watching.md §3.3, §3.5).
const services = computed(() => props.session.services.value)
const running = computed(() => services.value.filter(isRunning))
const logOf = ref<Record<string, string>>({})
async function toggleLog(name: string) {
  if (logOf.value[name] !== undefined) {
    const { [name]: _, ...rest } = logOf.value
    logOf.value = rest
    return
  }
  logOf.value = { ...logOf.value, [name]: await props.session.serviceLog(name).catch((e: unknown) => `Couldn't read its log: ${errorText(e)}`) }
}
async function serviceDo(what: string, fn: () => Promise<void>) {
  try {
    await fn()
  }
  catch (e) {
    toast.add({ title: `Couldn't ${what}`, description: errorText(e), color: 'error' })
  }
}
const servers = ref<LanguageServer[]>([])
const loadServers = async () => {
  if (props.session.handle.value === undefined || !props.session.caps.value.tools) return
  servers.value = await props.session.languageServers().catch(() => servers.value)
}
watch(() => [props.session.handle.value, props.session.settled.value] as const, () => void loadServers(), { immediate: true })
const SERVER_DOT = { ok: 'bg-success', busy: 'bg-info', off: 'bg-(--ui-border-accented)', bad: 'bg-error' } as const
</script>

<template>
  <div class="side-pane overview">
    <SideSection
      v-if="jobs.running.length || jobs.recent.length"
      id="side-jobs"
      title="Jobs"
      :summary="jobs.running.length ? `${jobs.running.length} running` : `${jobs.recent.length} finished`"
      :open="jobs.running.length > 0"
    >
      <JobsList :session="session" />
    </SideSection>

    <SideSection
      v-if="services.length"
      id="side-services"
      title="Services"
      :summary="running.length ? `${running.length} running` : 'stopped'"
      :open="running.length > 0"
    >
      <div
        v-for="s in services"
        :key="s.name"
        class="mb-1.5"
      >
        <div class="flex items-center gap-2 text-sm">
          <span
            class="size-1.5 shrink-0 rounded-full"
            :class="s.state === 'ready' ? 'bg-success' : isRunning(s) ? 'bg-info' : 'bg-(--ui-border-accented)'"
          />
          <button
            type="button"
            class="min-w-0 flex-1 truncate text-left text-highlighted hover:underline"
            :title="s.command"
            :aria-expanded="logOf[s.name] !== undefined"
            @click="toggleLog(s.name)"
          >
            {{ s.name }} <span class="text-dimmed">· {{ s.state }}{{ s.pids.length ? ` · pid ${s.pids[0]}` : '' }}</span>
          </button>
          <UButton
            v-if="isRunning(s)"
            label="Restart"
            size="xs"
            color="neutral"
            variant="ghost"
            @click="serviceDo('restart it', () => session.restartService(s.name))"
          />
          <UButton
            v-if="isRunning(s)"
            label="Stop"
            size="xs"
            color="error"
            variant="ghost"
            @click="serviceDo('stop it', () => session.stopService(s.name))"
          />
        </div>
        <pre
          v-if="logOf[s.name] !== undefined"
          class="mt-1 max-h-48 overflow-auto rounded-md bg-elevated px-2 py-1 font-mono text-xs whitespace-pre-wrap text-muted"
        >{{ logOf[s.name] || 'Nothing in its log yet.' }}</pre>
      </div>
    </SideSection>

    <SideSection
      v-if="session.handle.value !== undefined || session.todos.value.length || session.todoEditor.draft.value"
      id="side-todo"
      title="To-do"
      :summary="session.todoEditor.draft.value ? 'Editing' : todo.total ? `${todo.done} of ${todo.total} done` : undefined"
      :open="!!session.todoEditor.draft.value || todo.open || !session.todos.value.length"
    >
      <TodoEditor :session="session" />
    </SideSection>

    <ContextActions :session="session">
      <div
        v-if="capacity"
        class="plain"
      >
        <div class="kv">
          <span class="text-highlighted"><span class="num">{{ percent }}%</span> used</span>
          <span class="num text-dimmed">{{ k(used) }} of {{ k(capacity) }}</span>
        </div>
        <div class="meter">
          <i :style="{ width: `${Math.min(100, percent)}%` }" />
          <s
            v-if="compactAt"
            :style="{ left: `${compactAt.percent}%` }"
          />
        </div>
      </div>
      <div
        v-if="capacity"
        class="micro"
      >
        <div class="big">
          <b>{{ percent }}</b><span>% used<br><span class="num">{{ k(used) }} of {{ k(capacity) }}</span></span>
        </div>
        <div
          class="matrix"
          :data-pick="pick"
          role="img"
          :aria-label="`${percent}% of the context window used`"
        >
          <i
            v-for="(d, i) in dots"
            :key="i"
            :class="{ f: d.filled, at: compactAt && i === compactAt.percent - 1 }"
            :data-part="d.part"
            :style="d.filled && field.on.value ? { background: dotColour(i) } : undefined"
          />
        </div>
      </div>
      <template v-if="detailed && breakdownShown">
        <template
          v-for="(p, i) in parts"
          :key="p.label"
        >
          <div
            class="kv part"
            @mouseenter="pick = i"
            @mouseleave="pick = undefined"
          >
            <span>{{ p.label }}</span><span class="num">{{ k(p.tokens) }}</span>
          </div>
          <template v-if="split && p.label === 'Messages'">
            <button
              type="button"
              class="kv sub hover:text-highlighted"
              title="Make room by dropping old tool output"
              @click="dropOutput"
            >
              <span>Tool output</span><span class="num">≈ {{ k(split.output) }}</span>
            </button>
            <div
              v-for="t in split.tools"
              :key="t.name"
              class="kv sub deep text-dimmed"
            >
              <span class="truncate">{{ callsLabel(t.name) }} · <span class="num">{{ t.calls }}</span></span><span class="num">{{ k(t.tokens) }}</span>
            </div>
            <div
              v-if="split.others"
              class="kv sub deep text-dimmed"
            >
              <span>{{ split.others.count }} more tools</span><span class="num">{{ k(split.others.tokens) }}</span>
            </div>
            <div
              class="kv sub"
              title="Your messages, omp’s replies, its thinking and its calls"
            >
              <span>Everything else</span><span class="num">≈ {{ k(split.rest) }}</span>
            </div>
          </template>
        </template>
        <div
          v-if="compactAt"
          class="kv text-dimmed"
          title="omp summarises the conversation on its own when the context reaches this. Change it in Settings › omp settings."
        >
          <span>Compacts at</span><span class="num">{{ k(compactAt.tokens) }} · {{ compactAt.percent }}%</span>
        </div>
        <div
          v-else-if="detailed.autoCompactBufferTokens"
          class="kv text-dimmed"
          title="Kept free so omp can compact the conversation before the window fills"
        >
          <span>Kept for compaction</span><span class="num">{{ k(detailed.autoCompactBufferTokens) }}</span>
        </div>
        <div class="kv">
          <span>Free</span><span class="num">{{ k(detailed.freeTokens) }}</span>
        </div>
        <button
          v-if="compactions.length"
          type="button"
          class="side-note mt-1 self-start hover:text-highlighted"
          title="Show the newest in the conversation"
          @click="revealEntry(compactions.at(-1)!.id)"
        >
          Compacted {{ compactions.length === 1 ? 'once' : `${compactions.length} times` }}{{ session.partial.value ? ' or more' : '' }}
        </button>
      </template>
      <button
        v-if="detailed"
        type="button"
        class="side-note mt-1 flex items-center gap-1 hover:text-highlighted"
        :aria-expanded="breakdownShown"
        @click="breakdownShown = !breakdownShown"
      >
        {{ breakdownShown ? 'Hide what fills it' : 'What fills it' }}<UIcon
          name="i-lucide-chevron-right"
          class="size-3.5 transition-[rotate]"
          :class="{ 'rotate-90': breakdownShown }"
        />
      </button>
      <p
        v-else-if="breakdown?.unavailable"
        class="side-note mt-1"
      >
        No breakdown: {{ breakdown.unavailable }}
      </p>
      <UPopover
        v-model:open="roomOpen"
        :content="{ align: 'start' }"
      >
        <UButton
          ref="roomButton"
          label="Make room…"
          size="sm"
          variant="outline"
          class="mt-2 self-start"
          :disabled="session.handle.value === undefined || session.compacting.value"
        />
        <template #content>
          <MakeRoom
            :session="session"
            :drop="roomDrop"
            @close="roomOpen = false"
          />
        </template>
      </UPopover>
    </ContextActions>

    <!-- The agents have a view of their own (plans/W39-agent-hub.md); this is the way there. -->
    <button
      v-if="session.agents.value.length"
      type="button"
      class="flex min-h-[30px] items-center gap-1.5 text-left text-[13px] text-default hover:text-highlighted"
      @click="openView('agents')"
    >
      <span class="mr-auto font-medium">Agents</span>
      <span class="num text-xs text-dimmed">{{ agentsRunning ? `${agentsRunning} running` : `${session.agents.value.length} finished` }}</span>
      <UIcon
        name="i-lucide-arrow-right"
        class="size-3"
      />
    </button>

    <!-- The project's folders and words (plans/W56-projects.md §3.5): reference, folded. -->
    <SideSection
      v-if="project"
      title="Folders"
      :summary="String(project.folders.length)"
    >
      <FolderStates :session="session" />
      <button
        v-if="workspace"
        type="button"
        class="side-note mt-1 flex items-center gap-1 hover:text-highlighted"
        @click="folders(workspace)"
      >
        Project settings…<UIcon
          name="i-lucide-chevron-right"
          class="size-3.5"
        />
      </button>
    </SideSection>

    <SideSection
      v-if="servers.length"
      title="Language servers"
      :summary="`${servers.filter(s => serverLook(s.state) === 'ok').length} of ${servers.length} ready`"
    >
      <div
        v-for="s in servers"
        :key="s.name"
        class="kv"
      >
        <span class="flex min-w-0 items-center gap-2"><span
          class="size-1.5 shrink-0 rounded-full"
          :class="SERVER_DOT[serverLook(s.state)]"
        /><span class="truncate">{{ s.name }}</span></span><span
          class="truncate"
          :title="s.state"
        >{{ s.state }}</span>
      </div>
      <button
        type="button"
        class="side-note mt-1 flex items-center gap-1 hover:text-highlighted"
        @click="serviceDo('reload the language servers', async () => { await session.reloadLanguageServers(); await loadServers() })"
      >
        Reload<UIcon
          name="i-lucide-rotate-cw"
          class="size-3.5"
        />
      </button>
    </SideSection>

    <SideSection
      v-if="advisor"
      title="Advisor"
      :summary="advisorState(advisor.advisors) === 'running' ? (advisor.modelName ?? 'on') : advisorState(advisor.advisors) === 'quota' ? 'out of quota' : advisorState(advisor.advisors) === 'error' ? 'has a problem' : 'on'"
    >
      <div
        v-if="advisor.model"
        class="kv"
      >
        <span>Model</span><span class="truncate">{{ advisor.modelName ?? advisor.model }}</span>
      </div>
      <div
        v-if="advisor.contextWindow"
        class="kv"
      >
        <span>Context</span><span class="num">{{ k(advisor.contextTokens ?? 0) }} of {{ k(advisor.contextWindow) }}</span>
      </div>
      <div class="kv">
        <span>Tokens · spend</span><span class="num">{{ k(advisor.tokens ?? 0) }} · ${{ (advisor.cost ?? 0).toFixed(2) }}</span>
      </div>
      <template v-if="advisor.advisors.length > 1">
        <div
          v-for="a in advisor.advisors"
          :key="a.name"
          class="kv"
        >
          <span class="truncate">{{ a.name }}</span><span>{{ ADVISOR_STATUS[a.status] ?? a.status }}</span>
        </div>
      </template>
      <button
        type="button"
        class="side-note mt-1 flex items-center gap-1 hover:text-highlighted"
        @click="editGuide"
      >
        Edit what it looks for (WATCHDOG.md)<UIcon
          name="i-lucide-chevron-right"
          class="size-3.5"
        />
      </button>
    </SideSection>

    <!-- Cost and context tokens are in the header already; this is the rest of omp's `/session`. -->
    <SideSection
      v-if="stats"
      title="This session"
    >
      <div class="kv">
        <span>Tokens in · out</span><span class="num">{{ k(stats.tokens.input ?? 0) }} · {{ k(stats.tokens.output ?? 0) }}</span>
      </div>
      <div class="kv">
        <span>Cache read · write</span><span class="num">{{ k(stats.tokens.cacheRead ?? 0) }} · {{ k(stats.tokens.cacheWrite ?? 0) }}</span>
      </div>
      <div class="kv">
        <span>Messages · tool calls</span><span class="num">{{ stats.userMessages + stats.assistantMessages }} · {{ stats.toolCalls }}</span>
      </div>
      <button
        v-if="repo?.repo"
        type="button"
        class="kv w-full text-left hover:text-highlighted"
        title="Show the branches"
        @click="openGit('branches')"
      >
        <span>Branch</span><span class="truncate">{{ repo.branch ?? `detached at ${repo.head?.slice(0, 7) ?? '…'}` }}<span class="text-dimmed"> · {{ repo.staged.length + repo.unstaged.length ? `${repo.staged.length + repo.unstaged.length} changed` : 'clean' }}</span></span>
      </button>
      <div
        v-if="folder"
        class="kv"
      >
        <span>Folder</span><span
          class="truncate"
          :title="session.target.cwd"
        >{{ folder }}</span>
      </div>
      <button
        type="button"
        class="side-note mt-1 flex items-center gap-1 hover:text-highlighted"
        @click="ui.usageOpen.value = true"
      >
        All usage and quotas<UIcon
          name="i-lucide-chevron-right"
          class="size-3.5"
        />
      </button>
    </SideSection>
  </div>
</template>

<style scoped>
.overview { gap: 4px; }
.overview > section:has(> .fold[aria-expanded="true"]) { margin-bottom: 10px; }
.kv { display: flex; align-items: baseline; gap: 6px; padding: 2px 0; font-size: 13px; }
.kv > :last-child { margin-left: auto; color: var(--ui-text); font-size: 12.5px; }
.kv.part { cursor: default; border-radius: 4px; }
.kv.sub { width: 100%; padding-left: 12px; text-align: left; }
.kv.sub.deep { padding-left: 24px; font-size: 12.5px; }
.kv.part:hover > :first-child { color: var(--ui-text-highlighted); }
.meter { position: relative; height: 4px; margin: 6px 0 8px; border-radius: 2px; background: var(--ui-bg-accented); }
/* Where omp compacts: a tick on the bar, a ring on that percent's dot. */
.meter s { position: absolute; top: -3px; bottom: -3px; width: 1.5px; border-radius: 1px; background: var(--ui-text-muted); }
.matrix i.at { box-shadow: 0 0 0 1.5px var(--ui-bg), 0 0 0 2.5px var(--ui-text-muted); }
.meter i { display: block; height: 100%; border-radius: 2px; background: var(--ui-text-highlighted); transition: width .22s var(--ease-out); }
.big { display: flex; align-items: flex-end; gap: 8px; color: var(--ui-text-highlighted); }
.big b { font: 500 32px/0.9 var(--font-mono); letter-spacing: -.04em; }
.big > span { font-size: 12px; line-height: 1.35; color: var(--ui-text-muted); }
/* One dot per percent. Drawn once on entry, then still; a breakdown row picks out its share on hover. */
.matrix { display: grid; grid-template-columns: repeat(20, 1fr); gap: 3px; margin: 16px 0 14px; }
.matrix i { aspect-ratio: 1; border-radius: 50%; background: var(--ui-bg-accented); transition: opacity .15s ease-out; }
.matrix i.f { background: var(--ui-text-highlighted); animation: pop .2s var(--ease-out) backwards; }
:root:is([data-preset="clean"], [data-preset="digitization"]) .matrix i.f { transition: opacity .15s ease-out, background-color .4s linear; }
:root[data-preset="digitization"] .matrix i:not(.f, .at) { scale: .55; }
@keyframes pop { from { background: var(--ui-bg-accented); transform: scale(.4); } }
.matrix[data-pick] i.f { opacity: .22; }
.matrix[data-pick="0"] i[data-part="0"], .matrix[data-pick="1"] i[data-part="1"], .matrix[data-pick="2"] i[data-part="2"],
.matrix[data-pick="3"] i[data-part="3"], .matrix[data-pick="4"] i[data-part="4"], .matrix[data-pick="5"] i[data-part="5"],
.matrix[data-pick="6"] i[data-part="6"], .matrix[data-pick="7"] i[data-part="7"] { opacity: 1; }
:root[data-preset="minimal"] .micro, :root:not([data-preset="minimal"]) .plain { display: none; }
@media (prefers-reduced-motion: reduce) { .matrix i.f { animation: none; } }
</style>
