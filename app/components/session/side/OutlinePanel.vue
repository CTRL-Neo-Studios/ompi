<script setup lang="ts">
// The outline (plans/W29-conversations.md §3.3), in place of Tree: one row per turn of the
// conversation as it stands, oldest first and flat, with W18's strip of what the turn did. The
// turn in view is marked and the mark follows the conversation's scroll (Transcript publishes the
// entry at its top). A turn opens to its steps; its versions, in this file and in the
// conversation's other files, open one level in under it and no deeper. Every row's actions are
// on its right-click menu, on its "…" while it is the one picked, and on keys while the list has
// focus (↑/↓, Enter goes, → opens, ←).
import type { DropdownMenuItem } from '@nuxt/ui'
import type { Session } from '~/composables/useSession'
import ConfirmModal from '~/components/ConfirmModal.vue'
import DeleteVersionsModal from '~/components/DeleteVersionsModal.vue'
import LabelModal from '~/components/LabelModal.vue'
import { errorText } from '~/utils/background'
import { copyItem, vMenu } from '~/utils/menus'
import { searchEntries } from '~/utils/omp/insights'
import { branchOf, outlineOf, stepsOf, turnIndex } from '~/utils/omp/outline'
import type { OutlineStep, OutlineTurn } from '~/utils/omp/outline'
import { activePath } from '~/utils/omp/transcript'
import { NO_PROJECT } from '~/composables/useWorkspaces'
import { sameFolder } from '~/utils/paths'
import { conversationOf, shortAgo } from '~/utils/sessions'

const props = defineProps<{ session: Session, pick?: { entryId: string, seq: number } }>()
const ui = useUi()
const ws = useWorkspaces()
const tabs = useTabs()
const toast = useToast()
const report = useReport()
const overlay = useOverlay()

type Filter = 'prompts' | 'steps' | 'failed' | 'edits' | 'labelled'
const FILTERS: { value: Filter, label: string }[] = [
  { value: 'prompts', label: 'Prompts' },
  { value: 'steps', label: 'Steps' },
  { value: 'failed', label: 'Failed' },
  { value: 'edits', label: 'Edits' },
  { value: 'labelled', label: 'Labelled' },
]
const filter = ref<Filter>('prompts')
const query = ref('')

// Rows are made once per change of the conversation: turns keep their identity across a sync
// (`outlineOf`), and a turn's steps are worked out once, when first shown.
const turns = computed<OutlineTurn[]>(prev => outlineOf(props.session.items.value, prev))
const turnAt = computed(() => turnIndex(turns.value))
const stepCache = new WeakMap<OutlineTurn, OutlineStep[]>()
function steps(t: OutlineTurn): OutlineStep[] {
  let s = stepCache.get(t)
  if (!s) stepCache.set(t, s = stepsOf(t))
  return s
}
const labels = computed(() => props.session.entryLabels.value)
const labelled = (t: OutlineTurn) => labels.value.has(t.id) || t.reply.some(s => labels.value.has(s.entryId))

/** A version of a turn: another way its prompt was taken, in this file (`id`) or another (`file`). */
interface VersionRow { id?: string, file?: string, text: string, lastMs: number, turns: number, answered: boolean }
const otherFiles = (t: OutlineTurn) => props.session.versionsAt.value.get(t.id) ?? []
const versionCount = (t: OutlineTurn) => t.prompt.siblings.count - 1 + otherFiles(t).length
function versionsOf(t: OutlineTurn): VersionRow[] {
  const tree = props.session.tree.value
  return [
    ...t.prompt.siblings.ids.filter(id => id !== t.id).map(id => branchOf(tree, id)),
    ...otherFiles(t).map(v => ({ file: v.file, text: v.prompt ?? 'No prompt of its own', lastMs: v.lastActivityMs, turns: v.turns, answered: v.answered })),
  ]
}

/** Turns showing their steps (Prompts, Labelled) and their versions, by prompt id. */
const opened = reactive(new Set<string>())
const versionsOpen = reactive(new Set<string>())

type Row
  = | { kind: 'turn', key: string, turn: OutlineTurn, open: boolean }
    | { kind: 'step', key: string, turn: OutlineTurn, step: OutlineStep }
    | { kind: 'version', key: string, turn: OutlineTurn, v: VersionRow }
const rows = computed<Row[]>(() => {
  const f = filter.value
  const out: Row[] = []
  for (const t of turns.value) {
    if ((f === 'failed' && !t.failed) || (f === 'edits' && !t.edits) || (f === 'labelled' && !labelled(t))) continue
    const all = f !== 'prompts' && f !== 'labelled'
    const open = all || opened.has(t.id)
    out.push({ kind: 'turn', key: `t:${t.id}`, turn: t, open })
    if (versionsOpen.has(t.id)) for (const v of versionsOf(t)) out.push({ kind: 'version', key: `v:${t.id}:${v.id ?? v.file}`, turn: t, v })
    if (!open) continue
    steps(t).forEach((s, k) => {
      if ((f === 'failed' && !s.failed) || (f === 'edits' && !s.edit)) return
      out.push({ kind: 'step', key: `s:${t.id}:${k}`, turn: t, step: s })
    })
  }
  return out
})

/** The turn in view in the conversation. */
const here = computed(() => turnAt.value.get(ui.inView.value ?? ''))
const hereId = computed(() => (here.value === undefined ? undefined : turns.value[here.value]?.id))

/** The row picked: by a click, the keys, or "Show in outline". */
const cursor = ref<string>()
const list = useTemplateRef<HTMLElement>('list')
const rowId = (key: string) => `ol-${key.replace(/[^\w-]/g, '_')}`
const showRow = (key: string) => void nextTick(() => document.getElementById(rowId(key))?.scrollIntoView({ block: 'nearest' }))
// The mark follows the conversation, unless the pointer is on the list: it would move under it.
const pointer = { on: false }
watch(hereId, (id) => {
  if (id && !pointer.on && !query.value && list.value?.offsetParent) showRow(`t:${id}`)
})

// "Show in outline" from a message, or a pager's count: its turn, with its versions open when it
// has some.
watch(() => props.pick?.seq, () => {
  const i = props.pick && turnAt.value.get(props.pick.entryId)
  const t = i === undefined ? undefined : turns.value[i]
  if (!t) return
  query.value = ''
  if (!rows.value.some(r => r.key === `t:${t.id}`)) filter.value = 'prompts'
  if (versionCount(t)) versionsOpen.add(t.id)
  cursor.value = `t:${t.id}`
  showRow(cursor.value)
}, { immediate: true })

async function run(what: string, fn: () => Promise<unknown>) {
  try {
    await fn()
  }
  catch (e) {
    toast.add({ title: `Couldn't ${what}`, description: errorText(e), color: 'error' })
  }
}
const quote = (text: string) => `${text.split('\n').map(l => `> ${l}`).join('\n')}\n\n`
const ask = (text: string) => (ui.composerInsert.value = { text: quote(text), append: true, seq: (ui.composerInsert.value?.seq ?? 0) + 1 })

async function label(t: OutlineTurn) {
  if (labels.value.has(t.id)) return run('remove the label', () => props.session.setLabel(t.id))
  const name = await overlay.create(LabelModal, { destroyOnClose: true }).open({ title: 'Label this turn' })
  if (name) await run('add the label', () => props.session.setLabel(t.id, name))
}
/** Switch, carrying a summary of the branch being left (omp writes it with the session's model). */
async function summarizeAndSwitch(id: string) {
  const note = toast.add({ title: 'Summarising the current branch…', icon: 'i-mg-ring', color: 'neutral', duration: 0, actions: [{ label: 'Stop', onClick: () => void props.session.abortSummary().catch(report('stop the summary')) }] })
  try {
    await run('switch with a summary', () => props.session.continueFrom(id, {}))
  }
  finally {
    toast.remove(note.id)
  }
}
const switchTo = (v: VersionRow) => (v.id
  ? run('switch to that version', () => props.session.switchBranch(v.id!))
  : run('switch to that version', () => props.session.switchTo(v.file!)))
function openOwn(file: string) {
  const s = ws.sessionByFile(file)
  const cwd = s?.cwd ?? props.session.target.cwd
  const w = ws.byPath(cwd)
  tabs.openSession({ cwd, workspaceId: w?.id ?? NO_PROJECT, file, extraDirs: w?.prefs.extraDirs })
}
async function deleteFile(v: VersionRow) {
  const ok = await overlay.create(ConfirmModal, { destroyOnClose: true }).open({
    title: 'Delete this version?',
    description: `“${v.text}” and the ${v.turns === 1 ? 'turn' : `${v.turns} turns`} after it go, with the file that holds them. The conversation keeps what it has.`,
    action: 'Delete',
  })
  if (ok) await run('delete the version', () => ws.deleteSession(v.file!))
}

/** The conversation's other files, for "Delete earlier versions…" (§3.5). */
const otherSessions = computed(() => {
  const file = props.session.sessionFile.value
  const n = file ? conversationOf(ws.sessions.value, file) : undefined
  return n && file ? [n.meta, ...n.versions].filter(s => sameFolder(s.file) !== sameFolder(file)) : []
})
const deleteEarlier = () => overlay.create(DeleteVersionsModal, { destroyOnClose: true }).open({ file: props.session.sessionFile.value!, versions: otherSessions.value })

function menuOf(r: Row): DropdownMenuItem[][] {
  const s = props.session
  const busy = s.streaming.value
  if (r.kind === 'step') {
    return [[
      { label: 'Go to', icon: 'i-lucide-arrow-right', onSelect: () => revealEntry(r.step.entryId) },
      copyItem('Copy', r.step.text),
      { label: 'Ask omp about this', icon: 'i-lucide-message-square-quote', onSelect: () => ask(r.step.text) },
    ]]
  }
  if (r.kind === 'version') {
    const v = r.v
    return [
      [
        { label: 'Switch to it', icon: 'i-lucide-corner-down-right', disabled: busy && !!v.id, onSelect: () => void switchTo(v) },
        ...(v.id ? [{ label: 'Summarize and switch', icon: 'i-lucide-scroll-text', disabled: busy, onSelect: () => void summarizeAndSwitch(v.id!) }] : []),
        ...(v.file ? [{ label: 'Open in its own view', icon: 'i-lucide-square-arrow-out-up-right', onSelect: () => openOwn(v.file!) }] : []),
        copyItem('Copy its prompt', v.text),
      ],
      ...(v.file ? [[{ label: 'Delete…', icon: 'i-lucide-trash', color: 'error' as const, onSelect: () => void deleteFile(v) }]] : []),
    ]
  }
  const t = r.turn
  const n = versionCount(t)
  return [
    [
      { label: 'Go to', icon: 'i-lucide-arrow-right', onSelect: () => revealEntry(t.id) },
      copyItem('Copy', t.prompt.text),
      { label: 'Edit and resend', icon: 'i-lucide-pencil', disabled: busy, onSelect: () => revealEntry(t.id, 'edit') },
      { label: 'Rewind to here', icon: 'i-lucide-history', disabled: busy, onSelect: () => revealEntry(t.id, 'rewind') },
      { label: 'Fork from here', icon: 'i-lucide-git-fork', onSelect: () => void run('fork', () => s.fork(t.id)) },
    ],
    [
      ...(s.caps.value.label ? [{ label: labels.value.has(t.id) ? `Remove label “${labels.value.get(t.id)}”` : 'Label…', icon: 'i-lucide-bookmark', onSelect: () => void label(t) }] : []),
      ...(n ? [{ label: versionsOpen.has(t.id) ? 'Hide versions' : `Show ${n + 1} versions`, icon: 'i-lucide-git-branch', onSelect: () => toggle(versionsOpen, t.id) }] : []),
      { label: 'Ask omp about this', icon: 'i-lucide-message-square-quote', onSelect: () => ask(t.prompt.text) },
    ],
  ]
}
const toggle = (set: Set<string>, id: string) => (set.has(id) ? set.delete(id) : set.add(id))

/** What Enter or a click does: go there; on a version, switch to it. */
function act(r: Row) {
  cursor.value = r.key
  if (r.kind === 'version') return void switchTo(r.v)
  revealEntry(r.kind === 'turn' ? r.turn.id : r.step.entryId)
}
function onKey(e: KeyboardEvent) {
  const list = rows.value
  const i = list.findIndex(r => r.key === cursor.value)
  const r = list[i]
  const move = (to: number) => {
    const next = list[Math.max(0, Math.min(list.length - 1, to))]
    if (next) showRow(cursor.value = next.key)
  }
  if (e.key === 'ArrowDown') move(i + 1)
  else if (e.key === 'ArrowUp') move(i < 0 ? list.length - 1 : i - 1)
  else if (e.key === 'Home') move(0)
  else if (e.key === 'End') move(list.length - 1)
  else if (e.key === 'Enter' && r) act(r)
  else if (e.key === 'ArrowRight' && r?.kind === 'turn' && !r.open) opened.add(r.turn.id)
  else if (e.key === 'ArrowLeft' && r?.kind === 'turn' && opened.has(r.turn.id)) opened.delete(r.turn.id)
  else if (e.key === 'ArrowLeft' && r && r.kind !== 'turn') move(list.findIndex(x => x.key === `t:${r.turn.id}`))
  else return
  e.preventDefault()
}

const hits = computed(() => (query.value.trim()
  ? searchEntries(activePath(props.session.tree.value, props.session.leafId.value), labels.value, query.value)
  : []))
const ago = (ms: number) => (ms ? shortAgo(ms) : '')
const facts = (v: VersionRow) => [ago(v.lastMs), v.answered ? `went on for ${v.turns} ${v.turns === 1 ? 'turn' : 'turns'}` : 'stopped before answering', ...(v.file ? ['another file'] : [])].filter(Boolean).join(' · ')
</script>

<template>
  <div class="side-pane">
    <UInput
      v-model="query"
      icon="i-lucide-search"
      placeholder="Search this conversation"
      aria-label="Search this conversation"
      size="sm"
      :ui="{ trailing: 'pe-1' }"
      @keydown.enter="hits[0] && revealEntry(hits[0].entryId)"
    >
      <template
        v-if="query"
        #trailing
      >
        <UButton
          icon="i-lucide-x"
          size="xs"
          variant="link"
          aria-label="Clear search"
          @click="query = ''"
        />
      </template>
    </UInput>

    <div
      v-if="query"
      class="-mx-2 flex flex-col"
    >
      <button
        v-for="h in hits"
        :key="h.entryId"
        v-menu="() => [[copyItem('Copy', h.snippet)]]"
        type="button"
        class="flex items-start gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-elevated"
        @click="revealEntry(h.entryId)"
      >
        <UIcon
          :name="h.role === 'user' ? 'i-lucide-user' : 'i-lucide-sparkles'"
          class="mt-0.5 size-3.5 shrink-0 text-dimmed"
        />
        <span class="min-w-0 flex-1 break-words text-muted">{{ h.snippet }}</span>
      </button>
      <p
        v-if="!hits.length"
        class="side-note px-2"
      >
        Nothing matches.
      </p>
    </div>

    <template v-else>
      <div class="flex flex-col items-start gap-1.5">
        <div
          class="flex flex-wrap items-center gap-1"
          role="group"
          aria-label="Show"
        >
          <UButton
            v-for="f in FILTERS"
            :key="f.value"
            :label="f.label"
            size="xs"
            color="neutral"
            :variant="filter === f.value ? 'soft' : 'ghost'"
            :aria-pressed="filter === f.value"
            @click="filter = f.value"
          />
        </div>
        <UButton
          v-if="otherSessions.length"
          :label="`Delete earlier versions… (${otherSessions.length})`"
          icon="i-lucide-history"
          size="xs"
          color="neutral"
          variant="ghost"
          class="text-muted"
          @click="deleteEarlier"
        />
      </div>

      <div
        ref="list"
        class="-mx-2 flex flex-col outline-none"
        role="tree"
        aria-label="Turns of this conversation"
        tabindex="0"
        :aria-activedescendant="cursor && rows.some(r => r.key === cursor) ? rowId(cursor) : undefined"
        @keydown="onKey"
        @pointerenter="pointer.on = true"
        @pointerleave="pointer.on = false"
      >
        <template
          v-for="r in rows"
          :key="r.key"
        >
          <div
            v-if="r.kind === 'turn'"
            :id="rowId(r.key)"
            v-menu="() => menuOf(r)"
            role="treeitem"
            :aria-level="1"
            :aria-expanded="r.open"
            :aria-selected="cursor === r.key"
            :aria-current="hereId === r.turn.id ? 'location' : undefined"
            class="row turn"
            :class="{ picked: cursor === r.key, here: hereId === r.turn.id }"
            @click="act(r)"
          >
            <div class="line">
              <button
                type="button"
                class="chev"
                :disabled="filter !== 'prompts' && filter !== 'labelled'"
                :aria-label="r.open ? 'Hide its steps' : 'Show its steps'"
                @click.stop="toggle(opened, r.turn.id)"
              >
                <UIcon
                  name="i-lucide-chevron-right"
                  class="size-3.5"
                  :class="{ open: r.open }"
                />
              </button>
              <span class="text">{{ r.turn.text }}</span>
              <span
                class="when num"
                :title="new Date(r.turn.prompt.time).toLocaleString()"
              >{{ ago(Date.parse(r.turn.prompt.time)) }}</span>
              <UDropdownMenu
                v-if="cursor === r.key"
                :items="menuOf(r)"
                :content="{ align: 'end' }"
              >
                <UButton
                  icon="i-lucide-ellipsis"
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  class="-my-1 p-0.5 text-muted"
                  aria-label="Turn actions"
                  @click.stop
                />
              </UDropdownMenu>
            </div>
            <div
              v-if="r.turn.summary.icons.length || r.turn.failed || r.turn.kept || labels.has(r.turn.id) || versionCount(r.turn)"
              class="line strip"
            >
              <UIcon
                v-for="icon in r.turn.summary.icons"
                :key="icon"
                :name="icon"
                class="size-3.5"
              />
              <span
                v-if="r.turn.failed"
                class="inline-flex items-center gap-0.5 text-error"
                :title="`${r.turn.failed} failed`"
              >
                <UIcon
                  name="i-lucide-circle-alert"
                  class="size-3.5"
                />
                <span class="num">{{ r.turn.failed }}</span>
              </span>
              <span
                v-if="r.turn.summary.added"
                class="num text-success"
              >+{{ r.turn.summary.added }}</span>
              <span
                v-if="r.turn.summary.removed"
                class="num text-error"
              >−{{ r.turn.summary.removed }}</span>
              <em v-if="labels.has(r.turn.id)">{{ labels.get(r.turn.id) }}</em>
              <em
                v-if="r.turn.kept"
                title="The model sees what is above as a summary"
              >Kept from here</em>
              <button
                v-if="versionCount(r.turn)"
                type="button"
                class="chip"
                :aria-expanded="versionsOpen.has(r.turn.id)"
                @click.stop="toggle(versionsOpen, r.turn.id)"
              >
                {{ versionCount(r.turn) + 1 }} versions
              </button>
            </div>
          </div>

          <div
            v-else-if="r.kind === 'version'"
            :id="rowId(r.key)"
            v-menu="() => menuOf(r)"
            role="treeitem"
            :aria-level="2"
            :aria-selected="cursor === r.key"
            class="row version"
            :class="{ picked: cursor === r.key }"
            @click="cursor = r.key"
          >
            <div class="line">
              <UIcon
                :name="r.v.file ? 'i-lucide-file-stack' : 'i-lucide-git-branch'"
                class="size-3.5 shrink-0 text-dimmed"
              />
              <span class="text">{{ r.v.text }}</span>
              <UButton
                label="Switch"
                size="xs"
                color="neutral"
                variant="outline"
                class="-my-1"
                :disabled="session.streaming.value && !!r.v.id"
                @click.stop="switchTo(r.v)"
              />
              <UDropdownMenu
                :items="menuOf(r)"
                :content="{ align: 'end' }"
              >
                <UButton
                  icon="i-lucide-ellipsis"
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  class="-my-1 p-0.5 text-muted"
                  aria-label="Version actions"
                  @click.stop
                />
              </UDropdownMenu>
            </div>
            <div class="line facts">
              {{ facts(r.v) }}
            </div>
          </div>

          <div
            v-else
            :id="rowId(r.key)"
            v-menu="() => menuOf(r)"
            role="treeitem"
            :aria-level="2"
            :aria-selected="cursor === r.key"
            class="row step"
            :class="{ picked: cursor === r.key, failed: r.step.failed }"
            @click="act(r)"
          >
            <UIcon
              :name="r.step.failed ? 'i-lucide-circle-alert' : r.step.icon"
              class="size-3.5 shrink-0"
            />
            <span class="text">{{ r.step.text }}</span>
          </div>
        </template>
        <p
          v-if="!rows.length"
          class="side-note px-2"
        >
          {{ turns.length ? 'No turn here has any.' : 'No turns yet.' }}
        </p>
      </div>
    </template>
  </div>
</template>

<style scoped>
.row { display: flex; flex-direction: column; gap: 4px; padding: 5px 8px; border-radius: 6px; font-size: 13px; color: var(--ui-text-muted); cursor: default; transition: background-color .15s ease-out; }
.row:hover { background: var(--ui-bg-elevated); }
.row.picked { background: var(--ui-bg-accented); }
[role="tree"]:focus-visible .row.picked { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
/* Where the conversation is: an accent bar at the row's edge. */
.row.here { box-shadow: inset 2px 0 0 var(--ui-primary); color: var(--ui-text-highlighted); }
.line { display: flex; align-items: center; gap: 6px; min-width: 0; }
.text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.when { font-size: 12px; color: var(--ui-text-dimmed); white-space: nowrap; }
.strip { flex-wrap: wrap; padding-left: 20px; font-size: 12px; color: var(--ui-text-dimmed); }
.strip em, .chip { padding: 0 6px; font-size: 11px; font-style: normal; color: var(--ui-text-muted); border: 1px solid var(--ui-border); border-radius: 999px; white-space: nowrap; }
.chip:hover { color: var(--ui-text-highlighted); border-color: var(--ui-border-accented); }
.chev { display: inline-flex; flex: none; width: 14px; color: var(--ui-text-dimmed); }
.chev:hover:not(:disabled) { color: var(--ui-text-highlighted); }
.chev:disabled { opacity: .4; }
.chev > * { transition: rotate .15s var(--ease-out); }
.chev > .open { rotate: 90deg; }
.version { margin-left: 20px; }
.facts { padding-left: 20px; font-size: 12px; color: var(--ui-text-dimmed); }
.step { flex-direction: row; align-items: center; gap: 6px; margin-left: 20px; padding-block: 3px; font-size: 12px; }
.step.failed { color: var(--ui-error); }
</style>
