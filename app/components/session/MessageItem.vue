<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import { errorText } from '~/utils/background'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { UDropdownMenu, UTooltip } from '#components'
import LabelModal from '~/components/LabelModal.vue'
import { Bare } from '~/utils/bare'
import type { Session } from '~/composables/useSession'
import type { Item, Part, StepPlace } from '~/utils/omp/transcript'
import { textOf } from '~/utils/omp/transcript'
import { isInterruptedAbort } from '~/utils/omp/recovery'
import type { Version } from '~/utils/omp/types'
import { routeSlash, typedCommand } from '~/utils/omp/slash'
import { mentionChip } from '~/utils/omp/mentions'
import { ARTIFACT_TIME, MENTION_CHIPS, keepArtifactNames } from '~/composables/useSessionHere'
import { editHandled } from '~/composables/useUi'
import { bubbleMarkdown } from '~/utils/composer-markdown'
import { vMenu } from '~/utils/menus'
import { baseName, tilde } from '~/utils/paths'

// One message (UI-OVERHAUL §7): a user turn is a right-aligned bubble, a reply is unboxed. Under
// each, on hover or focus: copy, edit, rewind to here, show in outline, and the time.
const props = defineProps<{
  session: Session
  item: Item
  canRewind?: boolean
  historical?: boolean
  dropped?: boolean
  /** Where this step sits in its reply: the header goes on the first, the actions on the last. */
  place?: StepPlace
  /** The whole reply's text, for the copy action on its last step. */
  replyText?: string
  /** Its calls follow a thought in the step before (`TurnParts`' `under`). */
  under?: boolean
}>()
const emit = defineEmits<{ rewind: [] }>()
const toast = useToast()
const { settings } = useSettings()
const overlay = useOverlay()
const ws = useWorkspaces()
/** A move's row names the worktree's branch, else the folder (plans/W16 §3.1). */
const moved = computed(() => {
  const folder = props.item.kind === 'event' ? props.item.folder : undefined
  if (!folder) return undefined
  const wt = ws.worktreeOf(folder)
  return wt ? `Moved to a worktree on ${wt.branch ?? 'no branch'}` : `Moved to ${tilde(folder, ws.home.value)}`
})

const editing = ref(false)
const resending = ref(false)
const draft = ref<string[]>([])
const editor = useTemplateRef<{ textareaRef?: HTMLTextAreaElement }[]>('editor')
/** An event with memories (omp recalled them into the session's first turn) opens to them, each
 *  with Forget: a kept turn that got something wrong comes back as a memory (plans/W9 §6). */
const memoriesOpen = ref(false)
const forgotten = ref(new Set<string>())
/** A message omp expanded from a command (`/commit`) shows as typed, and opens to the rest. */
const typed = computed(() => (props.item.kind === 'user' ? typedCommand(props.item.text) : undefined))
const sentOpen = ref(false)
// Mentions keep their place in the bubble, each a chip saying what omp did with it (plans/W15
// §3.2): in the Markdown bubble and on the paperclip's files here, in the plain one `UserText`.
const chipFor = (path: string) => (props.item.kind === 'user' ? mentionChip(props.item.read, path) : undefined)
provide(MENTION_CHIPS, chipFor)
// What the user wrote stays as written: only omp's words name artifacts by their titles.
if (props.item.kind === 'user') keepArtifactNames()
else {
  provideFileLinks(props.session)
  if (props.item.kind === 'assistant') provide(ARTIFACT_TIME, () => props.item.kind === 'assistant' ? Date.parse(props.item.time) : NaN)
}
const hasChip = (path: string) => !!chipFor(path)
async function forgetMemory(id: string): Promise<void> {
  try {
    const status = await props.session.memoryForget(id)
    if (status !== 'deleted' && status !== 'invalidated') throw new Error(status === 'not_editable' ? 'omp derived it from another memory.' : 'omp no longer has it.')
    forgotten.value = new Set([...forgotten.value, id])
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t forget it', description: errorText(e), color: 'error' })
  }
}

const textParts = computed(() => (props.item.kind === 'assistant' ? props.item.parts.filter((p): p is Extract<Part, { kind: 'text' }> => p.kind === 'text') : []))
const label = computed(() => (props.item.kind !== 'event' ? props.session.entryLabels.value.get(props.item.entryId) : undefined))
const readOnly = computed(() => props.historical || props.session.readOnly.value)
const canEdit = computed(() => !readOnly.value && (props.item.kind === 'user' ? !props.item.audio : props.item.kind === 'assistant' && textParts.value.length > 0 && props.session.caps.value.editAssistant))

async function startEdit() {
  if (props.item.kind === 'user') draft.value = [typed.value ?? props.item.text]
  else if (props.item.kind === 'assistant') draft.value = textParts.value.map(p => p.text)
  editing.value = true
  await nextTick()
  editor.value?.[0]?.textareaRef?.focus()
}

// The outline's Edit and resend: the transcript mounts this message, then it opens its editor.
const ui = useUi()
watch(() => ui.revealRequest.value, (r) => {
  if (r?.action === 'edit' && r.seq > editHandled.seq && r.entryId === props.item.entryId && canEdit.value) {
    editHandled.seq = r.seq
    void startEdit()
  }
}, { immediate: true })

async function run(what: string, fn: () => Promise<unknown>) {
  try {
    await fn()
  }
  catch (e) {
    toast.add({ title: `Couldn't ${what}`, description: errorText(e), color: 'error' })
  }
}

function canContinue(path: string) {
  const file = props.item.kind === 'user' && props.item.read?.[path]?.document
  return file && file.mode === 'progressive' && file.end < file.size
}

function continueReading(path: string) {
  if (props.item.kind !== 'user') return
  const range = props.item.read?.[path]?.document
  const session = props.session
  if (range) void run('continue reading', () => session.continueDocument(range.id, range.end, () => useTabs().activeSession.value === session))
}

async function saveEdit() {
  if (resending.value) return
  const item = props.item
  if (item.kind === 'user') {
    const text = draft.value[0] ?? ''
    const route = routeSlash(text, true, props.session.commands.value)
    if (route.kind === 'refuse') return void toast.add({ title: route.reason, color: 'warning' })
    resending.value = true
    await run('resend the message', async () => {
      if (await props.session.editUser(item.entryId, text, item.images, item.files)) editing.value = false
    })
    resending.value = false
  }
  else if (item.kind === 'assistant') {
    editing.value = false
    await run('edit the message', () => props.session.editAssistant(item.entryId, draft.value))
  }
}

const copied = ref(false)
async function copy() {
  await run('copy', () => writeText(copyText.value))
  copied.value = true
  setTimeout(() => (copied.value = false), 1200)
}
const time = computed(() => {
  const t = props.item.kind === 'event' ? undefined : Date.parse(props.item.time)
  return t ? new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : ''
})

const copyText = computed(() => (props.item.kind === 'user' ? typed.value ?? props.item.text : props.replyText ?? textParts.value.map(p => p.text).join('\n\n')))

const menu = computed<DropdownMenuItem[][]>(() => {
  const item = props.item
  if (item.kind === 'event') return []
  const s = props.session
  if (readOnly.value) return []
  return [
    [
      ...(item.kind === 'user' && canEdit.value ? [{ label: 'Retry', icon: 'i-lucide-refresh-cw', onSelect: () => void run('retry', () => s.editUser(item.entryId, item.text, item.images, item.files)) }] : []),
      { label: 'Fork from here', icon: 'i-lucide-git-fork', onSelect: () => void run('fork', () => s.fork(item.entryId)) },
      ...(s.caps.value.label
        ? [{
            label: label.value ? 'Remove label' : 'Label…',
            icon: 'i-lucide-bookmark',
            onSelect: async () => {
              if (label.value) return void run('remove the label', () => s.setLabel(item.entryId))
              const name = await overlay.create(LabelModal, { destroyOnClose: true }).open({ title: 'Label this message' })
              if (name) void run('add the label', () => s.setLabel(item.entryId, name))
            },
          }]
        : []),
    ],
    ...(pages.value > 1 ? [[{ label: 'Versions', icon: 'i-lucide-layers', children: versionItems() }]] : []),
  ]
})

/** The right-click menu: the hover row's actions, then the More menu's. */
const contextMenu = (): DropdownMenuItem[][] => {
  const item = props.item
  if (item.kind === 'event') return []
  return [
    [
      { label: 'Copy', icon: 'i-lucide-copy', onSelect: copy },
      ...(canEdit.value ? [{ label: item.kind === 'user' ? 'Edit and resend' : 'Edit', icon: 'i-lucide-pencil', onSelect: startEdit }] : []),
      ...(props.canRewind && !props.session.streaming.value && !readOnly.value ? [{ label: 'Rewind to here', icon: 'i-lucide-history', onSelect: () => emit('rewind') }] : []),
      ...(!props.historical ? [{ label: 'Show in outline', icon: 'i-lucide-git-branch', onSelect: () => openView('outline', item.entryId) }] : []),
    ],
    ...menu.value,
    [toolCallsItem(props.session)],
  ]
}

const siblings = computed(() => (props.item.kind === 'event' ? undefined : props.item.siblings))
/** Versions in the conversation's other files at this prompt, oldest first (they arrive newest
 *  first). Only a prompt has them. */
const others = (): Version[] => (props.item.kind === 'user' ? props.session.versionsAt.value.get(props.item.entryId)?.toReversed() ?? [] : [])
/** The pager's count: the in-file siblings, in file order, then the other files' versions. This
 *  message keeps its in-file index. A number, so a new versions map re-renders no message. */
const pages = computed(() => (siblings.value?.count ?? 0) + (props.item.kind === 'user' ? props.session.versionsAt.value.get(props.item.entryId)?.length ?? 0 : 0))
/** Opens the `i`th version: an in-file sibling by switching branch, another file's by moving there. */
const goTo = (i: number) => {
  const ids = siblings.value?.ids ?? []
  const id = ids[i]
  if (id) return void run('switch version', () => props.session.switchBranch(id))
  const v = others()[i - ids.length]
  if (v) void run('switch version', () => props.session.switchTo(v.file))
}
const step = (d: -1 | 1) => goTo((siblings.value?.index ?? 0) + d)
const firstLine = (text: string) => text.trim().split('\n')[0] || '(no text)'
const cutOff = computed(() => props.item.kind === 'assistant' && props.item.aborted && isInterruptedAbort(props.session.tree.value.byId.get(props.item.entryId)))
/** Continue and Retry only make sense on the conversation's newest reply, when nothing runs. */
const isNewest = computed(() => {
  if (props.item.kind !== 'assistant' || props.session.streaming.value || readOnly.value || cutOff.value) return false
  const last = props.session.items.value.findLast(i => i.kind !== 'event')
  return last?.kind === 'assistant' && last.entryId === props.item.entryId
})
/** The Versions submenu, in the pager's order; the one shown is checked. */
const versionItems = (): DropdownMenuItem[] => {
  const sib = siblings.value
  if (!sib) return []
  const byId = props.session.tree.value.byId
  return [
    ...sib.ids.map((id, i) => {
      const e = byId.get(id)
      return { type: 'checkbox' as const, label: firstLine(e?.type === 'message' && 'content' in e.message ? textOf(e.message.content) : ''), checked: i === sib.index, disabled: i === sib.index, onSelect: () => goTo(i) }
    }),
    ...others().map((v, i) => ({ type: 'checkbox' as const, label: firstLine(v.prompt ?? ''), description: v.answered ? undefined : 'stopped before answering', checked: false, onSelect: () => goTo(sib.ids.length + i) })),
  ]
}

// The row is invisible until hover or focus, so its tooltips and More menu (each a Reka popper
// tree with a portal) mount only once the message is first hovered or focused, and then stay
// (PERFORMANCE.md P2.3). Until then the buttons stand bare: same look, clicks and labels. Pointer
// and focus both arrive before a click or a key press, so the menu opens on the first one.
const armed = ref(false)

async function arm(e: Event) {
  if (armed.value) return
  armed.value = true
  // Arming gives the buttons a new parent, so Vue re-creates them: whoever tabbed onto one gets
  // the focus back on its replacement (whose tooltip then opens, as it would have).
  const root = e.currentTarget as HTMLElement
  const i = [...root.querySelectorAll('.act')].indexOf(e.target as Element)
  if (i < 0) return
  await nextTick()
  root.querySelectorAll<HTMLElement>('.act')[i]?.focus()
}
</script>

<template>
  <!-- A `!cmd` the user ran through omp (plans/W41-terminal.md §3.2): the command and what it printed. -->
  <div
    v-if="item.kind === 'event' && item.shell"
    class="shrun my-1 flex flex-col transition-opacity duration-200 ease-out"
    :class="{ 'opacity-30': dropped }"
  >
    <div class="flex items-center gap-2 text-xs text-dimmed">
      <UIcon
        name="i-lucide-square-terminal"
        class="size-3.5 shrink-0"
      />
      <code class="min-w-0 flex-1 truncate font-mono text-[12.5px] text-highlighted">$ {{ item.text }}</code>
      <span
        v-if="item.shell.cancelled"
        class="shrink-0"
      >Stopped</span>
      <span
        v-else-if="item.shell.exitCode"
        class="shrink-0 text-error"
      >Exit {{ item.shell.exitCode }}</span>
      <span
        v-if="item.shell.excluded"
        class="shrink-0"
        title="Run with !!: omp's model doesn't see it"
      >Not in the model's context</span>
    </div>
    <pre
      v-if="item.shell.output.trim()"
      class="shell-out"
    >{{ item.shell.output.replace(/\n$/, '') }}</pre>
    <p
      v-if="item.shell.truncated"
      class="mt-1 text-xs text-dimmed"
    >
      Cut short<template v-if="item.shell.artifactId && session.sessionFile.value">
        ·
        <OutputLog
          :id="item.shell.artifactId"
          :file="session.sessionFile.value"
        />
      </template>
    </p>
  </div>
  <!-- An advisor's notes (plans/W43-modes.md §3.4): concerns and blockers stand out, nits stay quiet. -->
  <div
    v-else-if="item.kind === 'event' && item.advice"
    class="my-1 flex flex-col gap-1.5 transition-opacity duration-200 ease-out"
    :class="{ 'opacity-30': dropped }"
  >
    <div
      v-for="(a, i) in item.advice"
      :key="i"
      class="rounded-lg px-3 py-2 text-sm"
      :class="a.severity === 'blocker' ? 'border border-error/40 bg-error/5' : a.severity === 'concern' ? 'border border-warning/40 bg-warning/5' : 'text-muted'"
    >
      <div class="mb-0.5 flex items-center gap-1.5 text-xs">
        <UIcon
          name="i-lucide-eye"
          class="size-3.5"
          :class="a.severity === 'blocker' ? 'text-error' : a.severity === 'concern' ? 'text-warning' : 'text-dimmed'"
        />
        <span
          v-if="a.severity"
          class="font-medium"
          :class="a.severity === 'blocker' ? 'text-error' : a.severity === 'concern' ? 'text-warning' : 'text-dimmed'"
        >{{ a.severity === 'nit' ? 'Nit' : a.severity === 'concern' ? 'Concern' : 'Blocker' }}</span>
        <span class="text-dimmed">{{ a.advisor ? `Advisor ${a.advisor}` : 'Advisor' }}</span>
      </div>
      <p class="whitespace-pre-line">
        {{ a.note }}
      </p>
    </div>
  </div>
  <div
    v-else-if="item.kind === 'event'"
    class="flex flex-col transition-opacity duration-200 ease-out"
    :class="{ 'opacity-30': dropped }"
  >
    <div class="flex items-center gap-2 py-1 text-xs text-dimmed">
      <div class="fade-rule from-left flex-1" />
      <UIcon
        :name="item.icon"
        class="size-3.5"
      />
      <button
        v-if="item.memories?.length"
        type="button"
        class="flex items-center gap-1 hover:text-default"
        :aria-expanded="memoriesOpen"
        @click="memoriesOpen = !memoriesOpen"
      >
        {{ item.text }}
        <UIcon
          name="i-lucide-chevron-right"
          class="size-3 transition-transform duration-150 ease-out"
          :class="{ 'rotate-90': memoriesOpen }"
        />
      </button>
      <span
        v-else-if="moved"
        :title="item.kind === 'event' ? item.folder : undefined"
      >{{ moved }}</span>
      <span v-else>{{ item.from ? `${item.from}: ${item.text}` : item.text }}</span>
      <!-- What the row opens to: a compaction's summary, problems a server found (plans/W44). -->
      <button
        v-if="item.more"
        type="button"
        class="shrink-0 underline decoration-dotted underline-offset-2 hover:text-default"
        :aria-expanded="memoriesOpen"
        @click="memoriesOpen = !memoriesOpen"
      >
        {{ memoriesOpen ? 'Hide' : item.more.label }}
      </button>
      <div class="fade-rule to-right flex-1" />
    </div>
    <ul
      v-if="memoriesOpen && item.memories?.length"
      class="mx-auto mb-2 flex max-w-prose flex-col gap-1.5 text-sm text-muted"
    >
      <li
        v-for="m in item.memories"
        :key="m.id"
        class="flex items-start gap-2"
        :class="{ 'line-through opacity-60': forgotten.has(m.id) }"
      >
        <span
          class="line-clamp-3 flex-1 whitespace-pre-line"
          :title="m.text"
        >{{ m.text }}</span>
        <UButton
          v-if="!readOnly && session.caps.value.memory && !forgotten.has(m.id)"
          label="Forget"
          size="xs"
          variant="ghost"
          color="error"
          class="-my-0.5 shrink-0"
          @click="forgetMemory(m.id)"
        />
      </li>
      <li>
        <UButton
          label="Open Memory"
          size="xs"
          variant="ghost"
          class="-ms-2"
          @click="openView('memory')"
        />
      </li>
    </ul>
    <template v-if="memoriesOpen && item.more">
      <OmpMarkdown
        v-if="item.more.markdown"
        :value="item.more.text"
        class="mx-auto mb-2 max-h-96 w-full max-w-prose overflow-y-auto rounded-lg bg-elevated/50 px-3 py-2 text-sm text-muted *:my-1.5"
      />
      <pre
        v-else
        class="mx-auto mb-2 max-w-prose overflow-x-auto rounded-lg bg-elevated/50 px-3 py-2 font-mono text-xs whitespace-pre-wrap text-muted"
      >{{ item.more.text }}</pre>
    </template>
  </div>

  <div
    v-else
    :id="`entry-${item.entryId}`"
    v-menu="contextMenu"
    class="msg group relative flex w-full flex-col transition-opacity duration-200 ease-out"
    :class="[item.kind === 'user' ? 'user items-end gap-1' : 'items-start gap-2.5', `step-${place ?? 'only'}`, { 'opacity-30': dropped }]"
    @pointerenter="arm"
    @focusin="arm"
  >
    <!-- Technical only (main.css): a log-style header, who and when. -->
    <div
      class="msg-head"
      aria-hidden="true"
    >
      {{ item.kind === 'user' ? 'you' : 'omp' }}&nbsp;&nbsp;{{ time }}
    </div>
    <UBadge
      v-if="label"
      :label="label"
      icon="i-lucide-bookmark"
      size="sm"
      variant="subtle"
    />

    <div
      v-if="editing"
      class="flex w-full flex-col gap-2 rounded-[10px] border border-default p-2"
    >
      <UTextarea
        v-for="(_, i) in draft"
        :key="i"
        ref="editor"
        v-model="draft[i]"
        :disabled="resending"
        autoresize
        :rows="2"
        variant="none"
        @keydown.meta.enter="saveEdit"
        @keydown.esc="editing = false"
      />
      <div class="flex items-center justify-end gap-2">
        <span class="me-auto text-xs text-muted">{{ item.kind === "user" ? "Resending starts a new branch; the old answer stays in the outline." : "Later messages stay on the old branch." }}</span>
        <UButton
          label="Cancel"
          size="sm"
          variant="ghost"
          :disabled="resending"
          @click="editing = false"
        />
        <UButton
          :label="item.kind === 'user' ? (session.streaming.value ? 'Stop and resend' : 'Resend') : 'Save'"
          :loading="resending"
          size="sm"
          @click="saveEdit"
        />
      </div>
    </div>

    <template v-else-if="item.kind === 'user'">
      <span
        v-if="item.documentMissing"
        role="alert"
        class="text-xs text-warning"
      >Not attached · No document was recorded. Attach the file again.</span>
      <div
        v-if="item.files.length"
        class="flex flex-wrap justify-end gap-1"
      >
        <template
          v-for="f in item.files"
          :key="f"
        >
          <MentionChip :path="f" />
          <UButton
            v-if="!readOnly && canContinue(f)"
            label="Continue reading"
            size="xs"
            variant="soft"
            color="neutral"
            :disabled="session.streaming.value || session.admitting.value || session.controlBusy.value"
            title="Send the next part as a new turn. Unread ranges expire after 30 minutes idle or when the session closes."
            @click="continueReading(f)"
          />
        </template>
      </div>
      <UBadge
        v-for="(clip, i) in item.audio"
        :key="`audio-${i}`"
        icon="i-lucide-file-audio"
        color="neutral"
        variant="subtle"
        :label="clip.sourcePath ? baseName(clip.sourcePath) : clip.mimeType || 'Audio'"
        title="Audio attached in omp. To send it again, attach the file to a new message."
      />
      <OmpImage
        v-for="(img, i) in item.images"
        :key="i"
        :image="img"
        class="max-h-48 rounded-md border border-default"
        alt="Attached image"
      />
      <template v-if="typed">
        <p class="you max-w-full rounded-[10px] bg-elevated px-3 py-2 whitespace-pre-wrap text-highlighted">
          {{ typed }}
        </p>
        <UButton
          :label="sentOpen ? 'Hide what omp was sent' : 'What omp was sent'"
          :trailing-icon="sentOpen ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
          size="xs"
          variant="link"
          color="neutral"
          :aria-expanded="sentOpen"
          @click="sentOpen = !sentOpen"
        />
        <OmpMarkdown
          v-if="sentOpen"
          :value="item.text"
          class="max-w-[85%] rounded-[10px] border border-default px-3 py-2 text-sm text-muted *:my-2 *:first:mt-0 *:last:mb-0"
        />
      </template>
      <OmpMarkdown
        v-else-if="item.text && settings.composer.markdown"
        :value="bubbleMarkdown(item.text, hasChip, session.keywordList.value)"
        class="you max-w-full rounded-[10px] bg-elevated px-3 py-2 text-highlighted *:my-2 *:first:mt-0 *:last:mb-0 [&_p]:whitespace-pre-line"
      />
      <p
        v-else-if="item.text"
        class="you max-w-full rounded-[10px] bg-elevated px-3 py-2 whitespace-pre-wrap text-highlighted"
      >
        <UserText
          :text="item.text"
          :read="item.read"
        />
      </p>
    </template>

    <template v-else>
      <TurnParts
        :parts="item.parts"
        :under="under"
      />
      <!-- Stopped on a usage limit (plans/W44 §3.10): when it resets and what to do, in place of the error. -->
      <UsageLimit
        v-if="item.limited && isNewest"
        :session="session"
        :error="item.error ?? ''"
      />
      <div
        v-else-if="item.error"
        class="flex items-start gap-2"
      >
        <UAlert
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          :description="item.error"
        />
        <UButton
          v-if="isNewest"
          label="Retry"
          icon="i-lucide-refresh-cw"
          size="xs"
          variant="soft"
          color="neutral"
          @click="run('retry', () => session.prompt('/retry'))"
        />
      </div>
      <div
        v-if="item.aborted"
        class="flex items-center gap-2"
      >
        <p class="text-xs text-dimmed">
          {{ cutOff ? 'Cut off.' : 'Stopped.' }}
        </p>
        <!-- A plan's turn ends when it is proposed: its review, closed unanswered, opens again
             here (plans/W43 §3.6), and while it is open nothing is to be continued. -->
        <UButton
          v-if="isNewest && session.reviewablePlan.value"
          label="Review the plan"
          icon="i-lucide-map"
          size="xs"
          variant="soft"
          color="neutral"
          @click="run('open the plan', () => session.reviewPlan())"
        />
        <UButton
          v-else-if="isNewest && !session.pendingPlan.value"
          label="Continue"
          icon="i-lucide-play"
          size="xs"
          variant="soft"
          color="neutral"
          @click="run('continue', () => session.resumeTurn())"
        />
      </div>
      <!-- What the reply made, under its last step and above its actions (`MessageGroup`). -->
      <slot />
    </template>

    <div
      v-if="!editing"
      class="acts"
      :class="{ shown: pages > 1 }"
    >
      <template v-if="siblings && pages > 1 && !readOnly">
        <component
          :is="armed ? UTooltip : Bare"
          text="Previous version"
          :content="{ side: 'bottom' }"
        >
          <button
            type="button"
            class="act"
            :disabled="siblings.index === 0"
            aria-label="Previous version"
            @click="step(-1)"
          >
            <UIcon name="i-lucide-chevron-left" />
          </button>
        </component>
        <span class="num px-0.5">{{ siblings.index + 1 }}/{{ pages }}</span>
        <component
          :is="armed ? UTooltip : Bare"
          text="Next version"
          :content="{ side: 'bottom' }"
        >
          <button
            type="button"
            class="act"
            :disabled="siblings.index === pages - 1"
            aria-label="Next version"
            @click="step(1)"
          >
            <UIcon name="i-lucide-chevron-right" />
          </button>
        </component>
      </template>
      <component
        :is="armed ? UTooltip : Bare"
        :text="copied ? 'Copied' : 'Copy'"
        :content="{ side: 'bottom' }"
      >
        <button
          type="button"
          class="act"
          :aria-label="copied ? 'Copied' : 'Copy'"
          @click="copy"
        >
          <UIcon :name="copied ? 'i-lucide-check' : 'i-lucide-copy'" />
        </button>
      </component>
      <component
        :is="armed ? UTooltip : Bare"
        v-if="canEdit"
        :text="item.kind === 'user' ? 'Edit and resend' : 'Edit'"
        :content="{ side: 'bottom' }"
      >
        <button
          type="button"
          class="act"
          :aria-label="item.kind === 'user' ? 'Edit and resend' : 'Edit'"
          @click="startEdit"
        >
          <UIcon name="i-lucide-pencil" />
        </button>
      </component>
      <component
        :is="armed ? UTooltip : Bare"
        v-if="canRewind && !readOnly"
        text="Rewind to here"
        :content="{ side: 'bottom' }"
      >
        <button
          type="button"
          class="act rewind"
          aria-label="Rewind to here"
          @click="emit('rewind')"
        >
          <UIcon name="i-lucide-history" />
        </button>
      </component>
      <component
        :is="armed ? UTooltip : Bare"
        v-if="!historical"
        text="Show in outline"
        :content="{ side: 'bottom' }"
      >
        <button
          type="button"
          class="act"
          aria-label="Show in outline"
          @click="openView('outline', item.entryId)"
        >
          <UIcon name="i-lucide-git-branch" />
        </button>
      </component>
      <component
        :is="armed ? UDropdownMenu : Bare"
        v-if="!readOnly"
        :items="armed ? menu : undefined"
      >
        <button
          type="button"
          class="act"
          aria-label="More"
          aria-haspopup="menu"
          title="More"
        >
          <UIcon name="i-lucide-ellipsis" />
        </button>
      </component>
      <time
        v-if="time"
        class="num px-1.5"
        :datetime="item.time"
      >{{ time }}</time>
      <span
        v-if="item.kind === 'assistant' && item.model"
        class="truncate"
      >{{ item.model }}</span>
    </div>
  </div>
</template>

<style scoped>
.shrun { padding: 8px 10px; border: 1px solid var(--ui-border); border-radius: 8px; }
.shell-out { margin-top: 6px; max-height: 320px; overflow: auto; font: 12px/1.5 var(--font-mono); white-space: pre; color: var(--ui-text-muted); }
/* The actions float in the gap under the message instead of taking a row of their own
   (UI-POLISH F1), 5 px clear of it; messages sit 28 px apart and the row appears on hover. */
.acts {
  position: absolute;
  top: 100%;
  left: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 2px;
  height: 22px;
  max-width: 100%;
  margin-top: 5px;
  color: var(--ui-text-dimmed);
  font-size: 12px;
  opacity: 0;
  transition: opacity .15s ease-out;
}
.msg.items-end > .acts { left: auto; right: 0; }
.msg:is(:hover, :focus-within) .acts, .acts.shown, .acts:has([data-state="open"]) { opacity: 1; }
/* A reply's steps share one row of actions, under the last step, shown on hover anywhere in it.
   A step that is part of a branch keeps its arrows. (The hover rule is in main.css: it starts
   outside this component.) */
.msg:is(.step-first, .step-middle) > .acts:not(.shown) { display: none; }
.act {
  display: grid;
  place-items: center;
  width: 24px;
  height: 22px;
  flex: none;
  border-radius: 5px;
}
.act:enabled:hover, .act[data-state="open"] { background: var(--ui-bg-elevated); color: var(--ui-text-highlighted); }
.act:disabled { opacity: .4; }
.act:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
.act :deep(svg), .act > span { width: 14px; height: 14px; }
/* Not while a reply streams. Done in CSS: toggling it in the template re-rendered every message
   when a stream started and ended (PERFORMANCE.md P1). The whole selector goes inside :global():
   Vue keeps only the part in the parentheses, so `:global(a) b` would style `a` itself. */
:global([role="log"][aria-busy] .act.rewind) { display: none; }
</style>
