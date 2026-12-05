<script setup lang="ts">
import type { UIMessage } from 'ai'
import type { Tab } from '~/composables/useTabs'
import type { Item, ItemGroup, RewindPlan } from '~/utils/omp/transcript'
import { groupItems, pendingCalls, rewindPlan, stepPlace } from '~/utils/omp/transcript'
import { doingOf } from '~/utils/omp/agents'
import { approvalsByCall } from '~/utils/omp/live'
import { openUrl } from '@tauri-apps/plugin-opener'
import { background } from '~/utils/background'

const props = defineProps<{ tab: Tab }>()
const tabs = useTabs()
const ws = useWorkspaces()
const ui = useUi()
const toast = useToast()

// Resolved once: closing a tab drops its session before this pane unmounts, so it must never
// re-look it up.
const resolved = tabs.sessionOf(props.tab.id)
if (!resolved) throw new Error(`No session for tab ${props.tab.id}`)
const session = computed(() => resolved)
provideSession(resolved)
const resumePicker = ref(false)

// Background tabs stay mounted (hidden), so each shortcut checks this is the active tab.
const report = (message: string) => toast.add({ title: 'That didn\'t work', description: message, color: 'error' })
const ifActive = (handler: () => unknown) => ({ usingInput: true, handler: () => tabs.activeId.value === props.tab.id && background(handler, report) })
defineShortcuts(chordMap('Session', {
  model: ifActive(() => ui.modelPickerRequest.value++),
  plan: ifActive(() => session.value.caps.value.plan && !session.value.streaming.value && session.value.setPlanning(!session.value.planning.value)),
}))

// Which tool calls wait on an approval, so their rows can say so; the cards are in the slot.
// Persisted calls first: after a reload the call an approval is for is only in the entries.
const approvals = computed(() => approvalsByCall(session.value.dialogs.value, [...pendingCalls(session.value.items.value), ...session.value.live.value.tools.values()]))
const slot = useTemplateRef<{ primary: () => boolean, dismiss: () => boolean }>('slot')
const requests = { primary: () => slot.value?.primary() ?? false, dismiss: () => slot.value?.dismiss() ?? false }
const blocked = computed(() => !!rewinding.value || session.value.dialogs.value.length > 0 || !!session.value.pendingPlan.value)

async function onTuiCommand(name: string, args: string) {
  const s = session.value
  const w = ws.byPath(s.target.cwd)
  switch (name) {
    case 'plan':
      if (!s.caps.value.plan) return toast.add({ title: 'Plan mode isn\'t available with this omp version', color: 'warning' })
      if (!s.planning.value) await s.setPlanning(true)
      else if (!args) await s.setPlanning(false)
      if (args) await s.prompt(args)
      return
    case 'new':
      if (w) await newSessionIn(w)
      return
    case 'fork':
      return s.fork()
    case 'tree':
    case 'branch':
    case 'rewind':
      showSideTab('tree')
      return
    case 'queue':
      if (args) await s.followUp(args)
      return
    case 'resume':
      ui.paletteOpen.value = true
      return
    case 'settings':
    case 'hotkeys':
      ui.settingsSection.value = name === 'hotkeys' ? 'shortcuts' : 'appearance'
      tabs.open({ kind: 'settings' })
      return
    case 'quit':
    case 'exit':
    case 'q':
      return tabs.close(props.tab.id)
    default:
      toast.add({ title: `/${name} only works in the omp terminal UI`, description: 'It wasn\'t sent to the model.', icon: 'i-lucide-terminal', color: 'neutral' })
  }
}

// "Scroll to bottom" sits just above the island. (Nuxt UI's own button is placed at 86% of the
// transcript's height, which lands behind the composer; UI-POLISH B4.)
const island = useTemplateRef<HTMLElement>('island')
const scroller = shallowRef<HTMLElement | null>(null)
const awayFromEnd = ref(false)
onMounted(() => (scroller.value = island.value?.closest<HTMLElement>('.overflow-y-auto') ?? null))
useEventListener(scroller, 'scroll', () => {
  const el = scroller.value
  if (el) awayFromEnd.value = el.scrollHeight - el.scrollTop - el.clientHeight > 100
}, { passive: true })
const scrollToEnd = () => scroller.value?.scrollTo({ top: scroller.value.scrollHeight, behavior: 'smooth' })

// Agents at work (the task tool's): a line above the composer says so wherever the transcript is scrolled.
const crew = computed(() => {
  const active = session.value.activeAgents.value
  const lead = active.find(a => a.status === 'running') ?? active[0]
  if (!lead) return undefined
  const calls = new Set(active.map(a => a.callId))
  const doing = doingOf(lead)
  return { running: active.length, total: session.value.agents.value.filter(a => calls.has(a.callId)).length, lead, doing: doing.charAt(0).toLowerCase() + doing.slice(1) }
})
function showCrew() {
  const s = session.value
  if (!s.activeAgents.value.some(a => a.id === s.agentPick.value)) s.agentPick.value = crew.value?.lead.id
  showSideTab('overview')
}

const chatStatus = computed(() => (session.value.streaming.value ? (liveParts.value.length ? 'streaming' : 'submitted') : 'ready'))
const liveParts = computed(() => session.value.live.value.messages.flatMap(m => m.parts))

/** UChatMessages wants AI-SDK-shaped messages; ompi renders each one itself through the
 *  `#content` slot, so `parts` only needs to be non-empty and `metadata` carries a block of
 *  items: a user message, an event, or every step of one reply (`groupItems`). The step that is
 *  streaming joins the reply it continues; otherwise it is the one message without items. */
interface Block extends ItemGroup { live: boolean }
const messages = computed(() => {
  const groups = groupItems(session.value.items.value)
  const pending = session.value.pendingPrompt.value
  const streaming = liveParts.value.length > 0
  const last = groups.at(-1)
  const joins = streaming && !pending && last?.steps.at(-1)?.kind === 'assistant'
  const out: UIMessage<Block | undefined>[] = groups.map(g => ({
    id: g.id,
    role: g.role,
    parts: [{ type: 'text', text: '' }],
    metadata: { ...g, live: joins && g === last },
  }))
  if (pending) out.push({ id: 'pending', role: 'user', parts: [{ type: 'text', text: pending.text }] })
  if (streaming && !joins) out.push({ id: 'live', role: 'assistant', parts: [{ type: 'text', text: '' }] })
  return out
})
/** The whole reply's text, which the copy action on its last step copies. */
const replyText = (b: Block) => b.steps.flatMap(s => (s.kind === 'assistant' ? s.parts.flatMap(p => (p.kind === 'text' ? [p.text] : [])) : [])).join('\n\n')
const stepKey = (s: Item) => (s.kind === 'event' ? `ev-${s.entryId}` : s.entryId)

// Rewind (UI-OVERHAUL §7): the turns that would go are dimmed under a "Rewind point" marker,
// and nothing changes until the user confirms. omp keeps them in the tree; files stay as they are.
const rewinding = ref<{ index: number, plan: RewindPlan }>()
const canRewind = (i: number) => !session.value.streaming.value && !!rewindPlan(session.value.tree.value, session.value.items.value, i)
function askRewind(i: number) {
  const plan = rewindPlan(session.value.tree.value, session.value.items.value, i)
  if (plan) rewinding.value = { index: i, plan }
}
/** The first item that would go. */
const cutFrom = computed(() => (rewinding.value ? rewinding.value.index + (rewinding.value.plan.draft ? 0 : 1) : Infinity))
// The branch moving under a pending rewind (a new turn, a switch) makes the preview wrong.
watch(() => [session.value.leafId.value, session.value.streaming.value], () => (rewinding.value = undefined))
async function confirmRewind() {
  const r = rewinding.value
  if (!r) return
  rewinding.value = undefined
  try {
    const text = await session.value.rewind(r.plan.target)
    if (r.plan.draft && text) ui.composerInsert.value = { text, seq: (ui.composerInsert.value?.seq ?? 0) + 1 }
  }
  catch (e) {
    report(e instanceof Error ? e.message : String(e))
  }
}
const rewindText = computed(() => {
  const p = rewinding.value?.plan
  if (!p) return ''
  const n = p.draft ? p.drops - 1 : p.drops
  const what = p.draft
    ? `This message${n ? ` and the ${n === 1 ? 'one' : `${n}`} after it` : ''} leave this branch, and its text goes back into the composer.`
    : `The ${n === 1 ? 'message' : `${n} messages`} below leave this branch.`
  return `${what} They stay in the tree. Files aren't changed back.`
})

watch(
  () => session.value.notices.value.at(-1),
  n => n && toast.add({
    title: n.text,
    color: n.level === 'error' ? 'error' : n.level === 'warning' ? 'warning' : 'neutral',
    ...(n.url
      ? {
          description: n.url,
          duration: 0,
          actions: [{ label: 'Open in browser', icon: 'i-lucide-external-link', color: 'neutral' as const, variant: 'outline' as const, onClick: () => background(() => openUrl(n.url!), m => toast.add({ title: 'Couldn\'t open the page', description: m, color: 'error' })) }],
        }
      : {}),
  }),
)
watch(
  () => session.value.commandOutput.value.at(-1),
  () => nextTick(() => document.getElementById(`cmd-out-${props.tab.id}`)?.scrollIntoView({ block: 'end' })),
)
</script>

<template>
  <UDashboardPanel
    :id="`chat-${tab.id}`"
    class="relative min-h-0"
    :ui="{ root: 'min-h-0', body: 'p-0 sm:p-0 overscroll-none overflow-x-hidden' }"
  >
    <template #body>
      <UContainer class="flex flex-1 flex-col gap-4 sm:gap-6">
        <UAlert
          v-if="session.phase.value === 'exited' && session.exit.value"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          title="omp stopped"
          class="mt-(--ui-header-height)"
          :actions="session.unrestoredModel.value
            ? [{ label: 'Choose a model', icon: 'i-lucide-cpu', onClick: () => { resumePicker = true } }]
            : [{ label: 'Restart', icon: 'i-lucide-rotate-ccw', onClick: () => session.ensureRunning() }]"
        >
          <template #description>
            <p
              v-if="session.unrestoredModel.value"
              class="mb-2"
            >
              omp can't use this session's model, {{ session.unrestoredModel.value }}, any more. Choose another to continue; the conversation is kept.
            </p>
            <pre class="max-h-40 overflow-auto text-xs whitespace-pre-wrap">{{ session.exit.value }}</pre>
          </template>
        </UAlert>
        <ModelPicker
          v-if="resumePicker"
          v-model:open="resumePicker"
          :session="session"
          :on-pick="model => session.resumeWith(model)"
        />

        <!-- Only the newest part of a very large session is loaded (useSession `loadTail`). -->
        <p
          v-if="session.partial.value && messages.length && session.phase.value !== 'starting'"
          class="pt-(--ui-header-height) text-center text-xs text-dimmed"
        >
          This session is too large to load in full. Showing the latest
          <span class="num">{{ session.partial.value.shown.toLocaleString() }}</span> of
          <span class="num">{{ session.partial.value.total.toLocaleString() }}</span> entries; omp still has all of it.
        </p>
        <SessionLoading
          v-if="session.phase.value === 'starting'"
          class="view-in"
          :stage="session.startStage.value"
          :resumed="!!session.sessionFile.value"
        />
        <AgentThread
          v-else-if="session.openAgent.value"
          :id="session.openAgent.value"
          :key="session.openAgent.value"
          :session="session"
          class="view-in"
        />
        <div
          v-else-if="!messages.length"
          class="view-in flex flex-1 flex-col justify-center gap-2"
        >
          <h1 class="text-3xl font-bold text-highlighted sm:text-4xl">
            {{ session.target.cwd.split("/").at(-1) }}
          </h1>
          <p class="text-muted">
            {{ session.planning.value ? "Plan mode is on. Describe what to plan." : "What should omp do here?" }}
          </p>
        </div>

        <UChatMessages
          v-else
          should-auto-scroll
          :auto-scroll="false"
          :messages="messages"
          :status="chatStatus"
          :spacing-offset="160"
          :user="{ variant: 'naked', ui: { root: 'mt-2', container: 'pb-7', content: 'w-full' } }"
          :assistant="{ variant: 'naked', ui: { container: 'pb-7', content: 'w-full' } }"
          :ui="{ root: 'px-[13px]' }"
          class="view-in"
          :class="session.partial.value ? 'pb-4 sm:pb-6' : 'pt-(--ui-header-height) pb-4 sm:pb-6'"
        >
          <template #indicator>
            <UChatShimmer
              text="Thinking…"
              class="text-sm"
            />
          </template>
          <template #content="{ message }">
            <!-- One block: a user message, an event, or all the steps of a reply. -->
            <div
              v-if="message.metadata"
              class="reply flex flex-col gap-2.5"
            >
              <template
                v-for="(step, k) in message.metadata.steps"
                :key="stepKey(step)"
              >
                <div
                  v-if="message.metadata.start + k === cutFrom"
                  class="rewind-point"
                >
                  Rewind point
                </div>
                <MessageItem
                  :session="session"
                  :item="step"
                  :approvals="approvals"
                  :place="stepPlace(k, message.metadata.steps.length, message.metadata.live)"
                  :reply-text="message.metadata.steps.length > 1 ? replyText(message.metadata) : undefined"
                  :can-rewind="canRewind(message.metadata.start + k)"
                  :dropped="message.metadata.start + k >= cutFrom"
                  @rewind="askRewind(message.metadata.start + k)"
                />
              </template>
              <!-- The step streaming now, under the steps of the reply it continues. -->
              <div
                v-if="message.metadata.live"
                data-live-turn
                class="flex flex-col items-start gap-2.5"
              >
                <TurnParts
                  :parts="liveParts"
                  :approvals="approvals"
                  streaming
                />
              </div>
            </div>
            <p
              v-else-if="message.id === 'pending'"
              class="you ms-auto max-w-[85%] rounded-[10px] bg-elevated px-3 py-2 whitespace-pre-wrap text-highlighted"
            >
              {{ session.pendingPrompt.value?.text }}
            </p>
            <!-- The field rises behind this while it streams (useField, place 4). -->
            <div
              v-else
              data-live-turn
              class="flex flex-col items-start gap-2.5"
            >
              <div
                class="msg-head"
                aria-hidden="true"
              >
                omp&nbsp;&nbsp;now
              </div>
              <TurnParts
                :parts="liveParts"
                :approvals="approvals"
                streaming
              />
            </div>
          </template>
        </UChatMessages>

        <div
          v-for="c in session.commandOutput.value.slice(-3)"
          :id="`cmd-out-${tab.id}`"
          :key="c.id"
          class="rounded-lg border border-default bg-elevated/50 p-3"
        >
          <pre class="overflow-x-auto font-mono text-xs whitespace-pre text-default">{{ c.text }}</pre>
        </div>
        <UAlert
          v-if="session.retry.value"
          color="warning"
          variant="subtle"
          icon="i-lucide-refresh-cw"
          :description="session.retry.value"
        />
        <UAlert
          v-if="session.compacting.value"
          color="info"
          variant="subtle"
          icon="i-lucide-shrink"
          description="Compacting context…"
        />
        <div
          v-for="(lines, k) in session.widgets.value"
          :key="k"
          class="rounded-md bg-elevated/50 px-3 py-2 font-mono text-xs text-muted"
        >
          <div
            v-for="(l, i) in lines"
            :key="i"
          >
            {{ l }}
          </div>
        </div>

        <!-- The island: the request slot fused to the top of the composer. -->
        <div class="sticky bottom-0 z-10 pb-4">
          <!-- The transcript fades into a blur that grows toward the composer. -->
          <ProgressiveBlur
            edge="bottom"
            :layers="6"
            :step="2"
            :tint="crew ? 0.55 : 0.3"
            class="-z-10"
            :style="{ top: '-36px' }"
          />
          <!-- While agents work: how many, and what the one in front is doing. Opens them in the sidebar. -->
          <button
            v-if="crew && !session.openAgent.value"
            type="button"
            class="crew"
            title="Show the agents"
            @click="showCrew"
          >
            <AgentGlyph status="running" />
            <b>{{ crew.running }} of {{ crew.total }} {{ crew.total === 1 ? 'agent' : 'agents' }} running</b>
            <span>{{ crew.lead.id }}: {{ crew.doing }}</span>
            <small>Show</small>
          </button>
          <div
            ref="island"
            class="island"
          >
            <Transition name="to-end">
              <UButton
                v-show="awayFromEnd"
                icon="i-lucide-arrow-down"
                color="neutral"
                variant="outline"
                size="sm"
                class="to-end absolute left-1/2 rounded-full"
                :class="crew && !session.openAgent.value ? '-top-[68px]' : '-top-10'"
                aria-label="Scroll to bottom"
                @click="scrollToEnd"
              />
            </Transition>
            <RequestSlot
              ref="slot"
              :session="session"
              :rewind="rewinding ? { text: rewindText } : undefined"
              @rewind-confirm="confirmRewind"
              @rewind-cancel="rewinding = undefined"
            />
            <Composer
              :session="session"
              :fused="blocked"
              :requests="requests"
              @tui-command="onTuiCommand"
            />
          </div>
        </div>
      </UContainer>
    </template>
  </UDashboardPanel>
</template>

<style scoped>
.to-end { translate: -50% 0; }
.to-end-enter-active, .to-end-leave-active { transition: opacity .15s ease-out, translate .15s ease-out; }
.to-end-enter-from, .to-end-leave-to { opacity: 0; translate: -50% 4px; }
.crew { display: flex; align-items: center; gap: 8px; width: 100%; padding: 0 8px 7px; font-size: 12.5px; text-align: left; color: var(--ui-text-muted); animation: crew-in .18s var(--ease-out); }
.crew b { flex: none; font-weight: 500; color: var(--ui-text-highlighted); }
.crew > span:last-of-type { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.crew small { flex: none; margin-left: auto; font-size: 12px; color: var(--ui-text-dimmed); }
.crew:hover small { color: var(--ui-text-highlighted); }
.crew:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; border-radius: 6px; }
@keyframes crew-in { from { opacity: 0; transform: translateY(3px); } }
@media (prefers-reduced-motion: reduce) { .crew { animation: none; } }
.rewind-point {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 2px 0 8px;
  font-size: 12px;
  color: var(--ui-text-dimmed);
}
.rewind-point::before, .rewind-point::after { content: ''; flex: 1; height: 1px; background: linear-gradient(to right, transparent, var(--ui-border-accented)); }
.rewind-point::after { background: linear-gradient(to right, var(--ui-border-accented), transparent); }
</style>
