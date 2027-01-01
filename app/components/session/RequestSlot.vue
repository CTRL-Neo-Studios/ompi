<script setup lang="ts">
// The request slot (UI-OVERHAUL §7, Island): anything blocking the model waits in one card that
// sits above the queue and draft. In order: a rewind
// waiting for confirmation, omp's dialogs as they arrived (approvals, questions, choices), then
// plan review. Enter picks the primary action and Esc the dismissing one, from inside the card or
// from an empty composer (`primary`, `dismiss`). Dialog time limits are enforced here.
import type { Session } from '~/composables/useSession'
import type { FormInput } from '~/utils/omp/form'
import { parseHtmlForm } from '~/utils/omp/form'
import { approvalsByCall } from '~/utils/omp/live'
import { askForm, askReply } from '~/utils/omp/questions'
import type { Answer, ApprovalAction, ApprovalDialog } from '~/utils/omp/requests'
import { approvalTool, approvalView, approveOnce, cancel as cancelled, choose, confirm, dialogView, formAnswer, isApproval, notesMessage, text as typedText, timeoutOf } from '~/utils/omp/requests'
import type { Dialog } from '~/utils/omp/schema'
import { toolCallView } from '~/utils/omp/tools'
import { pendingCalls } from '~/utils/omp/transcript'
import { toolTexts, windowApps } from '~/utils/omp/computer'
import { host } from '~/utils/omp/host'
import { OFFER_NOT_NOW, OFFER_PREFIX } from '~/utils/omp/plugins'
import { errorText } from '~/utils/background'
import { terminalAsk } from '~/utils/terminal'

const props = defineProps<{ session: Session, active: boolean, rewind?: { text: string } }>()
const emit = defineEmits<{ rewindConfirm: [], rewindCancel: [] }>()
const ws = useWorkspaces()
const toast = useToast()

type Request
  = | { key: string, kind: 'rewind', text: string }
    | { key: string, kind: 'approval', dialog: ApprovalDialog }
    | { key: string, kind: 'questions', dialog: Dialog }
    | { key: string, kind: 'dialog', dialog: Dialog }
    | { key: string, kind: 'offer', dialog: Extract<Dialog, { method: 'select' }> }
    | { key: string, kind: 'plan' }
    | { key: string, kind: 'terminal' }

const terminal = useTerminalAsks(props.session)
const queue = computed<Request[]>(() => {
  const out: Request[] = []
  if (props.rewind) out.push({ key: 'rewind', kind: 'rewind', text: props.rewind.text })
  for (const d of props.session.dialogs.value) {
    if (d.method === 'select' && d.title.startsWith(OFFER_PREFIX)) out.push({ key: d.id, kind: 'offer', dialog: d })
    else if (terminalAsk(d)) continue
    else if (isApproval(d)) out.push({ key: d.id, kind: 'approval', dialog: d })
    else if (d.method === 'ask' || d.method === 'form') out.push({ key: d.id, kind: 'questions', dialog: d })
    else out.push({ key: d.id, kind: 'dialog', dialog: d })
  }
  if (props.session.pendingPlan.value) out.push({ key: `plan:${props.session.pendingPlan.value.planFilePath}`, kind: 'plan' })
  // Last, as one card: these already run, and can take long.
  if (terminal.asks.value.length) out.push({ key: `terminal:${terminal.asks.value[0]!.id}`, kind: 'terminal' })
  return out
})
const current = computed(() => queue.value[0])
/** Other cards stay drawn while folding. Questions release their controls immediately. */
const shown = shallowRef<Request>()
watch(current, (r) => {
  // A terminal's card draws the commands themselves, which are gone by then.
  if (r || shown.value?.kind === 'questions' || shown.value?.kind === 'terminal') shown.value = r
}, { immediate: true })
const open = computed(() => !!current.value)

// --- answers

const reply = (d: Dialog, answer: Answer) =>
  props.session.answer(d, answer).catch((e: unknown) => toast.add({ title: 'Couldn\'t send the answer', description: errorText(e), color: 'error' }))

/** Calls by the approval that waits on them, for the command or path the card shows. */
const callByDialog = computed(() => {
  const s = props.session
  // Tool calls are read only while a dialog waits, so streamed frames don't reach the slot.
  const calls = s.dialogs.value.length ? [...pendingCalls(s.items.value), ...s.live.value.tools.values()] : []
  const byId = new Map(calls.map(c => [c.id, c]))
  return new Map([...approvalsByCall(s.dialogs.value, calls)].map(([callId, d]) => [d.id, byId.get(callId)]))
})
/** The project a lasting rule is kept in. A conversation without one has nowhere to keep it. */
const keeper = computed(() => {
  const w = ws.byId(props.session.target.workspaceId)
  return w && w.id !== NO_PROJECT ? w : undefined
})
const approval = computed(() => {
  const r = shown.value
  if (r?.kind !== 'approval') return undefined
  const call = callByDialog.value.get(r.dialog.id)
  // A computer call names its window by id; what omp listed this turn names its app (W36 §3.2).
  const apps = r.dialog.title.startsWith('Allow tool: computer') ? windowApps(toolTexts(props.session.live.value.tools.values())) : undefined
  const v = approvalView(r.dialog, call ? toolCallView(call).subject : undefined, apps)
  // A file in another of the project's folders says which (plans/W66 §3.3); the whole path is on hover.
  const detail = v.detail.replace(/^(File|Path): (.+)$/gm, (_, k: string, p: string) => `${k}: ${placedPath(props.session, p, home.value)}`)
  const holds = (a: ApprovalAction) => !a.always || !!keeper.value
  return { ...v, actions: v.actions.filter(holds), remember: v.remember.filter(holds), detail, fullDetail: v.detail }
})
const { home } = useWorkspaces()
/** The Remember… menu (Ask and remember's grants, plans/W11). */
const rememberItems = computed(() => {
  const r = shown.value
  if (r?.kind !== 'approval') return []
  return (approval.value?.remember ?? []).map(a => ({ label: a.label, description: a.description, onSelect: () => act(r.dialog, a) }))
})

/** "Always allow <tool> here": a workspace rule, then this call approved once. */
async function alwaysAllow(d: ApprovalDialog) {
  const tool = approvalTool(d)
  const w = keeper.value
  if (!tool || !w) return
  const rules = { ...(w.prefs.rules ?? {}), [tool]: 'allow' as const }
  await ws.setPrefs(w.id, { rules })
  await host.setWorkspaceRules(w.id, rules)
  await props.session.answer(d, approveOnce(d))
  toast.add({ title: `${tool} is always allowed in ${w.name}`, icon: 'i-lucide-shield-check' })
}

function act(d: ApprovalDialog, a: ApprovalAction) {
  if (!props.active || current.value?.kind !== 'approval' || current.value.dialog !== d) return
  if (a.session) void props.session.allowBrowser().then(() => props.session.answer(d, approveOnce(d))).catch((e: unknown) => toast.add({ title: 'Couldn\'t allow it', description: errorText(e), color: 'error' }))
  else if (a.always) void alwaysAllow(d).catch((e: unknown) => toast.add({ title: 'Couldn\'t allow it', description: errorText(e), color: 'error' }))
  else if (a.answer) void reply(d, choose(a.answer))
}

/** The form's reply, then any notes as a follow-up message: omp drops notes over RPC. */
async function submitQuestions(d: Dialog, input: FormInput, notes: Record<number, string | undefined>) {
  if (d.method === 'ask') return void reply(d, askReply(d.questions, input))
  if (d.method !== 'form') return
  const form = questionsForm.value!
  const sent = await props.session.answer(d, formAnswer(form, input)).then(() => true, (e: unknown) => {
    toast.add({ title: 'Couldn\'t send the answers', description: errorText(e), color: 'error' })
    return false
  })
  const message = notesMessage(form, notes)
  if (sent && message) await props.session.prompt(message).catch((e: unknown) => toast.add({ title: 'Couldn\'t send your notes', description: errorText(e), color: 'error' }))
}
const formOf = (d: Dialog) => (d.method === 'ask' ? askForm(d.questions) : d.method === 'form' ? parseHtmlForm(d.html) : undefined)
const questionsForm = computed(() => (shown.value?.kind === 'questions' ? formOf(shown.value.dialog) : undefined))

const typed = ref('')
/** omp's base-branch question lists the branch the session is on, which it then refuses: the
 *  last status the Git view or This session read says which (see `dialogView`). */
const view = computed(() => {
  if (shown.value?.kind !== 'dialog') return undefined
  const git = props.session.lastGit.value
  return dialogView(shown.value.dialog, git?.repo ? (git.branch ?? undefined) : undefined)
})
/** A long list (branches, commits) gets a filter. */
const LONG = 8
const filter = ref('')
watch(view, () => (filter.value = ''))
const choices = computed(() => {
  if (view.value?.kind !== 'choice') return []
  const q = filter.value.trim().toLowerCase()
  return q ? view.value.options.filter(o => o.label.toLowerCase().includes(q)) : view.value.options
})
watch(view, v => (typed.value = v?.kind === 'text' ? v.prefill : ''))

// --- time limits: a dialog omp limits answers itself as cancelled when time runs out

const timers = new Map<string, ReturnType<typeof setTimeout>>()
watch(() => props.session.dialogs.value, (list) => {
  const ids = new Set(list.map(d => d.id))
  for (const [id, t] of timers) {
    if (!ids.has(id)) {
      clearTimeout(t)
      timers.delete(id)
    }
  }
  for (const d of list) {
    const limit = timeoutOf(d)
    if (limit && !timers.has(d.id)) timers.set(d.id, setTimeout(() => void reply(d, cancelled(true)), limit))
  }
}, { immediate: true })
onBeforeUnmount(() => timers.forEach(t => clearTimeout(t)))

// --- keys

/** Enter: the card's primary action. */
function primary(): boolean {
  const r = current.value
  if (!r) return false
  if (r.kind === 'rewind') emit('rewindConfirm')
  else if (r.kind === 'approval') {
    const a = approval.value?.actions.find(x => x.primary)
    if (!a) return false
    act(r.dialog, a)
  }
  else if (r.kind === 'terminal') terminal.show(terminal.asks.value[0]!)
  else if (r.kind === 'dialog' && view.value?.kind === 'confirm') void reply(r.dialog, confirm(true))
  else if (r.kind === 'dialog' && view.value?.kind === 'text') void reply(r.dialog, typedText(typed.value))
  else return false
  return true
}
/** Esc: deny, cancel or close. Plan review has no dismissing action, nor has a command that runs. */
function dismiss(): boolean {
  const r = current.value
  if (!r) return false
  if (r.kind === 'rewind') emit('rewindCancel')
  else if (r.kind === 'approval') {
    const a = approval.value?.actions.find(x => x.dismiss)
    if (!a) return false
    act(r.dialog, a)
  }
  else if (r.kind === 'dialog') void reply(r.dialog, cancelled())
  else if (r.kind === 'offer') void reply(r.dialog, choose(OFFER_NOT_NOW))
  else return false
  return true
}
defineExpose({ primary, dismiss, open })

const questions = useTemplateRef<{ onKey: (e: KeyboardEvent) => void }>('questions')
function onKey(e: KeyboardEvent) {
  const r = current.value
  if (r?.kind === 'questions') return questions.value?.onKey(e)
  if (!r || r.kind === 'plan') return
  const inField = e.target instanceof HTMLTextAreaElement || (e.target instanceof HTMLInputElement && r.kind !== 'dialog')
  if (e.key === 'Escape' && dismiss()) {
    e.preventDefault()
    e.stopPropagation()
  }
  else if (e.key === 'Enter' && !e.shiftKey && !inField && !(e.target instanceof HTMLButtonElement) && primary()) {
    e.preventDefault()
  }
}

// A new card takes the keyboard, unless the user is in the middle of typing a message.
const card = useTemplateRef<HTMLElement>('card')
const filterInput = useTemplateRef<{ inputRef?: HTMLInputElement }>('filterInput')
const ping = ref(false)
function focusControl(field?: HTMLElement) {
  const el = card.value
  if (!el || !props.active || !open.value || (field && !el.contains(field))) return
  const body = el.querySelector<HTMLElement>('.q') ?? el
  if (!field) body.scrollTop = 0
  const target = field ?? el
  target.focus({ preventScroll: true })
  if (!field) return
  // Reveal an overflowing input inside the card, never by scrolling its sticky ancestors.
  const box = body.getBoundingClientRect()
  const rect = field.getBoundingClientRect()
  if (rect.bottom > box.bottom) body.scrollTop += rect.bottom - box.bottom + 12
  else if (rect.top < box.top) body.scrollTop += rect.top - box.top - 12
}
watch(() => current.value?.key, async (k) => {
  const hadFocus = card.value?.contains(document.activeElement)
  const island = !k && hadFocus ? card.value?.closest('.island') : undefined
  ping.value = false
  await nextTick()
  if (!props.active || k !== current.value?.key) return
  const active = document.activeElement
  if (!k) {
    if (hadFocus && (active === document.body || card.value?.contains(active))) {
      island?.querySelector<HTMLElement>('.composer textarea, .composer [contenteditable="true"]')?.focus({ preventScroll: true })
    }
    return
  }
  ping.value = true
  const typing = active instanceof HTMLTextAreaElement ? active.value.trim() : active instanceof HTMLElement && active.isContentEditable && active.textContent.trim()
  if (!typing || hadFocus) focusControl(filterInput.value?.inputRef)
})
</script>

<template>
  <div
    class="slot"
    :class="{ open }"
    :inert="!open"
  >
    <div>
      <div
        v-if="shown"
        ref="card"
        tabindex="-1"
        class="ask"
        :class="{ calm: shown.kind !== 'approval', questions: shown.kind === 'questions' && questionsForm, ping }"
        role="dialog"
        :aria-label="shown.kind === 'approval' ? approval?.what : shown.kind === 'rewind' ? 'Rewind to here?' : shown.kind === 'plan' ? 'Review the plan' : shown.kind === 'offer' ? 'omp made a plugin' : shown.kind === 'terminal' ? 'Waiting for you in the terminal' : 'Question from omp'"
        @keydown="onKey"
      >
        <p
          v-if="queue.length > 1"
          class="num mb-1 text-xs text-dimmed"
        >
          1 of {{ queue.length }} waiting
        </p>

        <PluginOffer
          v-if="shown.kind === 'offer'"
          :key="shown.key"
          :session="session"
          :dialog="shown.dialog"
        />
        <TerminalAskCard
          v-else-if="shown.kind === 'terminal'"
          :asks="terminal.asks.value"
          @show="terminal.show"
          @stop="terminal.stop"
        />
        <template v-else-if="shown.kind === 'rewind'">
          <div class="what">
            Rewind to here?
          </div>
          <p class="why">
            {{ shown.text }}
          </p>
          <div class="btns mt-3">
            <UButton
              label="Rewind"
              size="sm"
              @click="emit('rewindConfirm')"
            >
              <template #trailing>
                <kbd class="opacity-60">↵</kbd>
              </template>
            </UButton>
            <UButton
              label="Cancel"
              size="sm"
              variant="outline"
              @click="emit('rewindCancel')"
            >
              <template #trailing>
                <kbd class="text-xs opacity-60">esc</kbd>
              </template>
            </UButton>
          </div>
        </template>

        <div
          v-else-if="shown.kind === 'approval' && approval"
          :key="shown.key"
          class="contents"
        >
          <div class="what">
            <i aria-hidden="true" />{{ approval.what }}
          </div>
          <p
            v-if="approval.why"
            class="why"
          >
            {{ approval.why }}
          </p>
          <pre
            v-if="approval.detail"
            :title="approval.detail === approval.fullDetail ? undefined : approval.fullDetail"
            class="detail"
          >{{ approval.detail }}</pre>
          <div class="btns">
            <template
              v-for="(a, i) in approval.actions"
              :key="a.label"
            >
              <!-- Ask and remember's grants sit in one menu after Allow once (plans/W11 D2). -->
              <UDropdownMenu
                v-if="i === 1 && rememberItems.length"
                :items="rememberItems"
                :content="{ align: 'start' }"
                :ui="{ content: 'max-w-96', itemDescription: 'truncate' }"
              >
                <UButton
                  label="Remember…"
                  trailing-icon="i-lucide-chevron-down"
                  size="sm"
                  variant="outline"
                />
              </UDropdownMenu>
              <UButton
                :label="a.label"
                size="sm"
                :variant="a.primary ? 'solid' : 'outline'"
                @click="act(shown.dialog, a)"
              >
                <template
                  v-if="a.primary || a.dismiss"
                  #trailing
                >
                  <kbd :class="a.primary ? 'opacity-60' : 'text-xs opacity-60'">{{ a.primary ? '↵' : 'esc' }}</kbd>
                </template>
              </UButton>
            </template>
          </div>
        </div>

        <QuestionsCard
          v-else-if="shown.kind === 'questions' && questionsForm"
          ref="questions"
          :key="shown.key"
          :form="questionsForm"
          @focus-control="focusControl"
          @submit="(input, notes) => submitQuestions((shown as { dialog: Dialog }).dialog, input, notes)"
          @cancel="reply((shown as { dialog: Dialog }).dialog, cancelled())"
        />

        <template v-else-if="shown.kind === 'dialog' && view">
          <div
            v-if="'title' in view"
            class="what whitespace-pre-wrap"
          >
            {{ view.title }}
          </div>
          <template v-if="view.kind === 'choice'">
            <UInput
              v-if="view.options.length > LONG"
              ref="filterInput"
              v-model="filter"
              placeholder="Filter"
              aria-label="Filter the choices"
              size="sm"
              icon="i-lucide-search"
              class="mt-2.5 w-full"
            />
            <div
              class="mt-2.5 flex flex-col gap-1"
              :class="{ 'max-h-72 overflow-y-auto': view.options.length > LONG }"
            >
              <button
                v-for="o in choices"
                :key="o.value"
                type="button"
                class="choice"
                @click="reply(shown.dialog, choose(o.value))"
              >
                <span class="text-highlighted">{{ o.label }}</span>
                <span
                  v-if="o.description"
                  class="block text-xs text-muted"
                >{{ o.description }}</span>
              </button>
              <p
                v-if="!choices.length"
                class="text-xs text-muted"
              >
                Nothing matches.
              </p>
            </div>
            <div class="btns mt-2.5">
              <UButton
                label="Cancel"
                size="sm"
                variant="ghost"
                @click="reply(shown.dialog, cancelled())"
              >
                <template #trailing>
                  <kbd class="text-xs opacity-60">esc</kbd>
                </template>
              </UButton>
            </div>
          </template>
          <template v-else-if="view.kind === 'confirm'">
            <p class="why whitespace-pre-wrap">
              {{ view.message }}
            </p>
            <div class="btns mt-3">
              <UButton
                label="Yes"
                size="sm"
                @click="reply(shown.dialog, confirm(true))"
              >
                <template #trailing>
                  <kbd class="opacity-60">↵</kbd>
                </template>
              </UButton>
              <UButton
                label="No"
                size="sm"
                variant="outline"
                @click="reply(shown.dialog, confirm(false))"
              />
            </div>
          </template>
          <template v-else-if="view.kind === 'text'">
            <UTextarea
              v-if="view.multiline"
              v-model="typed"
              autoresize
              :rows="6"
              class="mt-2.5 w-full font-mono"
            />
            <UInput
              v-else
              v-model="typed"
              :placeholder="view.placeholder"
              class="mt-2.5 w-full"
            />
            <div class="btns mt-2.5">
              <UButton
                label="Submit"
                size="sm"
                @click="reply(shown.dialog, typedText(typed))"
              >
                <template
                  v-if="!view.multiline"
                  #trailing
                >
                  <kbd class="opacity-60">↵</kbd>
                </template>
              </UButton>
              <UButton
                label="Cancel"
                size="sm"
                variant="ghost"
                @click="reply(shown.dialog, cancelled())"
              >
                <template #trailing>
                  <kbd class="text-xs opacity-60">esc</kbd>
                </template>
              </UButton>
            </div>
          </template>
        </template>

        <PlanReview
          v-else-if="shown.kind === 'plan' && session.pendingPlan.value"
          :session="session"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
/* The gap folds away with the request, not with the queue. */
.slot { display: grid; grid-template-rows: 0fr; transition: grid-template-rows .22s var(--ease-out); }
.slot.open { grid-template-rows: 1fr; }
/* Reserve the question's final height once; the footer must be usable on the first frame. */
.slot:has(.ask.questions) { transition: none; }
@media (prefers-reduced-motion: no-preference) {
  .ask.questions { animation: question-in .14s var(--ease-out); }
}
@keyframes question-in { from { opacity: .75; translate: 0 3px; } }
.slot > div { overflow: hidden; min-height: 0; }
.ask {
  max-height: min(60vh, 34rem);
  overflow-y: auto;
  background: var(--ask);
  border: 1px solid var(--ask-line);
  margin-bottom: 8px;
  border-radius: 12px;
  padding: 12px;
  font-size: 14px;
  opacity: 0;
  outline: none;
  transition: opacity .18s ease-out, background-color .18s, border-color .18s;
}
.ask.questions:has(.q) {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  max-height: clamp(9.5rem, var(--request-room, 60dvh) - 8px, 21rem);
}
.slot.open .ask { opacity: 1; }
.ask.calm { background: var(--ui-bg); border-color: var(--ui-border); }
.what { display: flex; align-items: center; gap: 8px; font-weight: 500; color: var(--ui-text-highlighted); }
.what i { position: relative; width: 7px; height: 7px; flex: none; border-radius: 50%; background: var(--ui-warning); }
/* The marker rings once when the request lands. */
.ask.ping .what i::after { content: ''; position: absolute; inset: 0; border-radius: 50%; box-shadow: 0 0 0 1px var(--ui-warning); animation: ping .25s ease-out .1s both; }
@keyframes ping { from { opacity: .9; } to { opacity: 0; transform: scale(2.6); } }
.why { margin-top: 2px; font-size: 13px; overflow-wrap: anywhere; color: var(--ui-text-muted); }
.detail { margin: 8px 0 12px; max-height: 12rem; overflow: auto; font-family: var(--font-mono); font-size: 12.5px; white-space: pre-wrap; word-break: break-word; color: var(--ui-text); }
.why + .btns { margin-top: 12px; }
.btns { display: flex; flex-wrap: wrap; gap: 6px; }
.choice { padding: 6px 10px; border: 1px solid var(--ui-border); border-radius: 8px; text-align: left; transition: background-color .15s ease-out; }
.choice:hover { background: var(--ui-bg-elevated); }
@media (prefers-reduced-motion: reduce) { .slot { transition: none; } .ask.ping .what i::after { animation: none; } }
</style>
