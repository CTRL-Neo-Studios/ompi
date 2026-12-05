<script setup lang="ts">
import type { UIMessage } from 'ai'
import type { Tab } from '~/composables/useTabs'
import type { Item, RewindPlan } from '~/utils/omp/transcript'
import { pendingCalls, rewindPlan } from '~/utils/omp/transcript'
import type { Dialog } from '~/utils/omp/schema'
import { host } from '~/utils/omp/host'
import { approvalsByCall } from '~/utils/omp/live'
import { approveOnce, choose } from '~/utils/omp/requests'
import type { ApprovalDialog } from '~/utils/omp/requests'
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
const modelsOpen = ref(false)
const resumePicker = ref(false)
watch(() => ui.modelPickerRequest.value, () => tabs.activeId.value === props.tab.id && (modelsOpen.value = true))

// Background tabs stay mounted (hidden), so each shortcut checks this is the active tab.
const report = (message: string) => toast.add({ title: 'That didn\'t work', description: message, color: 'error' })
const ifActive = (handler: () => unknown) => ({ usingInput: true, handler: () => tabs.activeId.value === props.tab.id && background(handler, report) })
defineShortcuts({
  meta_m: ifActive(() => (modelsOpen.value = true)),
  meta_shift_p: ifActive(() => session.value.caps.value.plan && !session.value.streaming.value && session.value.setPlanning(!session.value.planning.value)),
})

// Persisted calls first: after a reload the call an approval is for is only in the entries.
const approvals = computed(() => approvalsByCall(session.value.dialogs.value, [...pendingCalls(session.value.items.value), ...session.value.live.value.tools.values()]))

const approvalIds = computed(() => new Set([...approvals.value.values()].map(d => d.id)))
const looseDialogs = computed(() => session.value.dialogs.value.filter(d => !approvalIds.value.has(d.id)))

async function approve(d: Dialog, value: string) {
  await session.value.answer(d, choose(value))
}

async function alwaysAllow(d: ApprovalDialog, tool: string) {
  const w = ws.byPath(session.value.target.cwd)
  if (w) {
    const rules = { ...(w.prefs.rules ?? {}), [tool]: 'allow' as const }
    await ws.setPrefs(w.path, { rules })
    await host.setWorkspaceRules(w.id, rules)
  }
  await session.value.answer(d, approveOnce(d))
  toast.add({ title: `${tool} is always allowed in ${w?.name ?? 'this workspace'}`, icon: 'i-lucide-shield-check' })
}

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
      showSideTab('graph')
      return
    case 'queue':
      if (args) await s.followUp(args)
      return
    case 'resume':
      ui.paletteOpen.value = true
      return
    case 'settings':
    case 'hotkeys':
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

const chatStatus = computed(() => (session.value.streaming.value ? (liveParts.value.length ? 'streaming' : 'submitted') : 'ready'))
const liveParts = computed(() => session.value.live.value.messages.flatMap(m => m.parts))

/** UChatMessages wants AI-SDK-shaped messages; ompi renders each one itself through the
 *  `#content` slot, so `parts` only needs to be non-empty and `metadata` carries the item.
 *  The streaming turn is the one message without an item. */
const messages = computed(() => {
  const out: UIMessage<Item | undefined>[] = session.value.items.value.map(item => ({
    id: item.kind === 'event' ? `ev-${item.entryId}` : item.entryId,
    role: item.kind === 'user' ? 'user' : 'assistant',
    parts: [{ type: 'text', text: '' }],
    metadata: item,
  }))
  const pending = session.value.pendingPrompt.value
  if (pending) out.push({ id: 'pending', role: 'user', parts: [{ type: 'text', text: pending.text }] })
  if (liveParts.value.length) out.push({ id: 'live', role: 'assistant', parts: [{ type: 'text', text: '' }] })
  return out
})

// Rewind (UI-OVERHAUL §7): the turns that would go are dimmed under a "Rewind point" marker,
// and nothing changes until the user confirms. omp keeps them in the tree; files stay as they are.
const rewinding = ref<{ index: number, plan: RewindPlan }>()
/** A message's position among the items, by id (items come first, in order). */
const indexById = computed(() => new Map(messages.value.map((m, i) => [m.id, i])))
const at = (id: string) => indexById.value.get(id) ?? -1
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
const rewindButton = useTemplateRef<{ $el: HTMLElement }>('rewindButton')
watch(rewinding, r => r && nextTick(() => rewindButton.value?.$el.focus()))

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
    :ui="{ root: 'min-h-0', body: 'p-0 sm:p-0 overscroll-none' }"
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

        <div
          v-if="session.phase.value === 'starting'"
          class="flex flex-col gap-3 pt-(--ui-header-height)"
        >
          <USkeleton class="h-10 w-2/3 self-end" />
          <USkeleton class="h-24 w-full" />
        </div>
        <div
          v-else-if="!messages.length"
          class="flex flex-1 flex-col justify-center gap-2"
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
          :messages="messages"
          :status="chatStatus"
          :spacing-offset="160"
          :user="{ variant: 'naked', ui: { content: 'w-full' } }"
          :assistant="{ variant: 'naked', ui: { content: 'w-full' } }"
          class="pt-(--ui-header-height) pb-4 sm:pb-6"
        >
          <template #indicator>
            <UChatShimmer
              text="Thinking…"
              class="text-sm"
            />
          </template>
          <template #content="{ message }">
            <div
              v-if="message.metadata && at(message.id) === cutFrom"
              class="rewind-point"
            >
              Rewind point
            </div>
            <MessageItem
              v-if="message.metadata"
              :session="session"
              :item="message.metadata"
              :approvals="approvals"
              :can-rewind="canRewind(at(message.id))"
              :dropped="at(message.id) >= cutFrom"
              @approve="approve"
              @always-allow="alwaysAllow"
              @rewind="askRewind(at(message.id))"
            />
            <p
              v-else-if="message.id === 'pending'"
              class="ms-auto max-w-[85%] rounded-[10px] bg-elevated px-3 py-2 whitespace-pre-wrap text-highlighted"
            >
              {{ session.pendingPrompt.value?.text }}
            </p>
            <div
              v-else
              class="flex flex-col items-start gap-2.5"
            >
              <TurnParts
                :parts="liveParts"
                :approvals="approvals"
                streaming
                @approve="approve"
                @always-allow="(d, t) => alwaysAllow(d, t)"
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
        <SessionDialogs
          v-for="d in looseDialogs"
          :key="d.id"
          :session="session"
          :dialog="d"
        />
        <div
          v-if="rewinding"
          class="flex flex-col gap-2 rounded-xl border border-default bg-default p-3 text-sm shadow-sm"
          role="dialog"
          aria-label="Rewind to here?"
          @keydown.esc.stop="rewinding = undefined"
        >
          <p class="font-medium text-highlighted">
            Rewind to here?
          </p>
          <p class="text-muted">
            {{ rewindText }}
          </p>
          <div class="flex gap-1.5">
            <UButton
              ref="rewindButton"
              label="Rewind"
              size="sm"
              @click="confirmRewind"
            >
              <template #trailing>
                <!-- On the solid button the kbd takes the button's own text colour. -->
                <UKbd
                  value="enter"
                  size="sm"
                  variant="outline"
                  class="bg-transparent text-inherit opacity-70 ring-current/40"
                />
              </template>
            </UButton>
            <UButton
              label="Cancel"
              size="sm"
              variant="ghost"
              @click="rewinding = undefined"
            >
              <template #trailing>
                <UKbd
                  value="escape"
                  size="sm"
                  variant="subtle"
                />
              </template>
            </UButton>
          </div>
        </div>
        <PlanReview
          v-if="session.pendingPlan.value"
          :session="session"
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

        <Composer
          :session="session"
          class="sticky bottom-0 z-10 [&_form]:rounded-b-none"
          @open-models="modelsOpen = true"
          @tui-command="onTuiCommand"
        />
      </UContainer>
    </template>
  </UDashboardPanel>

  <ModelPicker
    v-model:open="modelsOpen"
    :session="session"
  />
</template>

<style scoped>
.rewind-point {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 2px 0 8px;
  font-size: 12px;
  color: var(--ui-text-dimmed);
}
.rewind-point::before, .rewind-point::after { content: ''; flex: 1; height: 1px; background: var(--ui-border); }
</style>
