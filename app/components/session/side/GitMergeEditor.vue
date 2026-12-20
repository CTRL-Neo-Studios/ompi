<script setup lang="ts">
// Loaded only when the resolver opens a file. The parent owns the write, draft and navigation.
import { redo, redoDepth, undo, undoDepth } from '@codemirror/commands'
import { StateEffect, Transaction } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { createEditor } from '~/utils/codemirror'
import type { SourceEditor } from '~/utils/codemirror'
import type { MergeInput } from '~/utils/omp/conflicts'
import { choose, jump, lineRange, mergeDraft, mergeExtensions, mergeField, startMerge, transfer, unresolved } from '~/utils/omp/merge-editor'
import type { MergeDraft, Side } from '~/utils/omp/merge-editor'
import { mergePane, paintMerge, paneLines } from '~/utils/omp/merge-editor-view'
import type { DocumentPane, Pane } from '~/utils/omp/merge-editor-view'

const props = defineProps<{
  root: string
  path: string
  input: MergeInput
  local: Side
  localLabel: string
  incomingLabel: string
  busy: boolean
  next: boolean
  draft?: MergeDraft
}>()
const emit = defineEmits<{ back: [], discard: [], draft: [value: MergeDraft], apply: [text: string, next: boolean] }>()

type Source = 'local' | 'incoming'
const names: Pane[] = ['local', 'result', 'incoming']
if (props.input.base !== undefined) names.push('base')
const [localName, ...localInfo] = props.localLabel.split(' · ')
const [incomingName, ...incomingInfo] = props.incomingLabel.split(' · ')
const labels = { local: localName!, result: 'Result', incoming: incomingName!, base: 'Base' }
const info = { local: localInfo.join(' · '), incoming: incomingInfo.join(' · ') }
const actions = {
  local: localName === 'Local' ? 'local' : labels.local,
  incoming: incomingName === 'Incoming' ? 'incoming' : labels.incoming,
}
const side: Record<Source, Side> = { local: props.local, incoming: props.local === 'ours' ? 'theirs' : 'ours' }
const initial = props.draft
const state = shallowRef(initial?.merge ?? startMerge(props.input))
const current = computed(() => state.value.regions[state.value.current]!)
const remaining = computed(() => state.value.regions.filter(r => !r.resolved).length)
const active = ref<Source>('local')
const compare = ref<Exclude<Pane, 'result'>>()
const ready = ref(false)
const failed = ref('')
const locked = computed(() => !ready.value || props.busy)
const canUndo = ref(false)
const canRedo = ref(false)
const destination = ref('')
const ranges = reactive({ local: '', incoming: '' })
const hosts: Partial<Record<Pane, HTMLElement>> = {}
function host(name: Pane, el: unknown) {
  if (el instanceof HTMLElement) hosts[name] = el
}
const panes = {} as Record<Pane, DocumentPane>
const stop = new AbortController()
let result: SourceEditor | undefined
let text = initial?.text ?? props.input.result
let frame = 0

function paint(selectSources = false) {
  if (frame) cancelAnimationFrame(frame)
  frame = 0
  if (!ready.value) return
  const targets = paintMerge(panes.result, panes[compare.value ?? 'local'], compare.value ? undefined : panes.incoming)
  if (selectSources && !compare.value) {
    for (const name of ['local', 'incoming'] as const) {
      const view = panes[name].view
      const line = targets[name]
      if (line !== undefined) view.dispatch({ selection: { anchor: view.state.doc.line(line + 1).from } })
    }
  }
  sync(panes.result.view.scrollDOM)
}

function sync(from: HTMLElement) {
  if (!ready.value || !from.clientHeight) return
  for (const name of names) {
    const to = panes[name].view.scrollDOM
    if (to !== from && to.clientHeight && to.scrollTop !== from.scrollTop) to.scrollTop = from.scrollTop
  }
}

function selection(pane: DocumentPane) {
  const { doc, selection } = pane.view.state
  const { from, to } = selection.main
  const { first, last } = lineRange(doc, from, to)
  const range = first === last ? `L${first}` : `L${first}–${last}`
  if (pane.name === 'result') destination.value = from === to ? `Insert at ${range}:${from - doc.line(first).from + 1}` : `Replace ${range}`
  else if (pane.name !== 'base') ranges[pane.name] = pane.lines[first - 1] ? range : ''
}

function publish(view: EditorView) {
  const draft = markRaw(mergeDraft(view.state))
  text = draft.text
  panes.result.lines = paneLines(text)
  emit('draft', draft)
}

function applyLines(source: Source, line?: number) {
  if (locked.value || compare.value || current.value.ignored === side[source]) return
  const { view, lines } = panes[source]
  const { from, to } = view.state.selection.main
  let { first, last } = lineRange(view.state.doc, from, to)
  if (line && (line < first || line > last)) {
    first = last = line
    view.dispatch({ selection: { anchor: view.state.doc.line(line).from } })
  }
  if (!lines[first - 1]) return
  const center = panes.result.view
  center.dispatch(transfer(center.state, lines.slice(first - 1, last).join('')))
  center.focus()
}

function decide(choice: Parameters<typeof choose>[3], ignore?: Side) {
  if (locked.value || compare.value) return
  const view = panes.result.view
  view.dispatch(choose(view.state, props.input, props.local, choice, ignore))
  view.focus()
}

function navigate(direction: -1 | 1) {
  const index = unresolved(state.value, direction)
  if (index === undefined || !ready.value) return
  const view = panes.result.view
  view.dispatch(jump(state.value, index))
  paint(true)
  view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head, { y: 'center' }) })
  view.focus()
}

function history(back: boolean) {
  if (locked.value || compare.value) return
  const view = panes.result.view
  if (back) undo(view)
  else redo(view)
  view.focus()
}

function shortcut(event: KeyboardEvent) {
  if (event.isComposing || event.target instanceof HTMLInputElement) return
  const mod = event.metaKey || event.ctrlKey
  if (event.altKey && event.key === 'ArrowUp') navigate(-1)
  else if (event.altKey && event.key === 'ArrowDown') navigate(1)
  else if (compare.value) return
  else if (event.altKey && event.key === 'Enter') applyLines(active.value)
  else if (mod && event.key === 'Enter' && !current.value.resolved) decide('mark')
  else if (mod && event.key.toLowerCase() === 'z') history(!event.shiftKey)
  else if (mod && event.key.toLowerCase() === 'y') history(false)
  else return
  event.preventDefault()
  event.stopPropagation()
}

function activate(name: Pane) {
  if (!compare.value && (name === 'local' || name === 'incoming')) active.value = name
}

async function mount(name: Pane, parent: HTMLElement) {
  const doc = name === 'result' ? text : name === 'base' ? props.input.base! : props.input[side[name]]
  const editor = await createEditor(parent, {
    doc, name: props.path, readOnly: true, wrap: false,
    onChange: () => publish(editor.view),
  })
  const { view } = editor
  if (stop.signal.aborted) return view.destroy()
  const pane = panes[name] = { name, view, lines: paneLines(doc) }
  if (name === 'result') result = editor
  view.dispatch({
    effects: StateEffect.appendConfig.of([
      mergePane(name, labels[name], (line) => {
        if (name === 'local' || name === 'incoming') applyLines(name, line)
      }),
      ...(name === 'result' ? mergeExtensions(state.value, initial) : []),
      EditorView.updateListener.of((u) => {
        if (u.selectionSet || u.docChanged) selection(pane)
        if (name !== 'result') return
        const before = u.startState.field(mergeField, false)
        const after = u.state.field(mergeField)
        state.value = after
        canUndo.value = !!undoDepth(u.state)
        canRedo.value = !!redoDepth(u.state)
        if (!before || before === after) return
        if (!u.docChanged && before.regions !== after.regions) publish(view)
        if (!frame) frame = requestAnimationFrame(() => paint())
      }),
    ]),
  })
  selection(pane)
  view.scrollDOM.addEventListener('scroll', () => sync(view.scrollDOM), { signal: stop.signal })
}

onMounted(async () => {
  try {
    await Promise.all(names.map(name => mount(name, hosts[name]!)))
    if (stop.signal.aborted) return
    const view = panes.result.view
    ready.value = true
    result!.setReadOnly(props.busy)
    paint(true)
    window.addEventListener('resize', () => sync(view.scrollDOM), { signal: stop.signal })
    view.dispatch({
      selection: initial?.selection ?? { anchor: current.value.from },
      annotations: Transaction.addToHistory.of(false),
    })
    view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head, { y: 'center' }) })
    view.focus()
  }
  catch (error) {
    failed.value = error instanceof Error ? error.message : String(error)
    ready.value = false
  }
})
watch([compare, () => props.busy], () => {
  result?.setReadOnly(props.busy || !!compare.value)
  paint()
}, { flush: 'post' })
watch(active, () => {
  if (ready.value) sync(panes.result.view.scrollDOM)
}, { flush: 'post' })
onBeforeUnmount(() => {
  stop.abort()
  cancelAnimationFrame(frame)
  for (const pane of Object.values(panes)) pane.view.destroy()
})
</script>

<template>
  <div
    class="merge flex h-full min-h-0 w-full flex-col text-xs"
    @keydown.capture="shortcut"
  >
    <div class="flex flex-wrap items-center gap-2 border-b border-default px-3 py-2">
      <UButton
        color="neutral"
        variant="ghost"
        size="xs"
        icon="i-lucide-arrow-left"
        label="Back"
        :disabled="busy"
        @click="emit('back')"
      />
      <div
        class="min-w-28 flex-1 truncate"
        :title="`${root}/${path}`"
      >
        <span class="text-muted">{{ root.split('/').pop() }} / </span>
        <span class="font-mono text-highlighted">{{ path }}</span>
      </div>
      <span class="tabular-nums">{{ state.current + 1 }} of {{ state.regions.length }} {{ state.regions.length === 1 ? 'conflict' : 'conflicts' }}</span>
      <UButton
        color="neutral"
        variant="ghost"
        size="xs"
        icon="i-lucide-chevron-up"
        label="Previous"
        title="Previous unresolved (Alt+↑)"
        :disabled="!ready || !remaining"
        @click="navigate(-1)"
      />
      <UButton
        color="neutral"
        variant="ghost"
        size="xs"
        icon="i-lucide-chevron-down"
        label="Next"
        title="Next unresolved (Alt+↓)"
        :disabled="!ready || !remaining"
        @click="navigate(1)"
      />
      <UButton
        v-if="input.base !== undefined"
        color="neutral"
        :variant="compare === 'base' ? 'soft' : 'outline'"
        size="xs"
        label="Compare with base"
        :disabled="!ready"
        @click="compare = 'base'"
      />
      <span
        v-else
        class="text-muted"
      >No base file</span>
    </div>
    <div
      v-if="failed"
      class="p-3 text-error"
      role="alert"
    >
      Could not open the editor: {{ failed }}
    </div>
    <div
      v-else-if="!ready"
      class="p-3 text-muted"
      role="status"
    >
      Opening merge editor…
    </div>
    <div
      v-if="input.manual"
      class="border-b border-default bg-warning/10 px-3 py-1.5 text-warning"
    >
      Existing edits · Review the entire working file. Side choices replace the whole result. Mark resolved when ready.
    </div>
    <div
      v-if="compare"
      class="flex flex-wrap items-center gap-2 border-b border-default px-3 py-2"
    >
      <UButton
        size="xs"
        color="neutral"
        variant="outline"
        icon="i-lucide-arrow-left"
        label="Return to merge"
        @click="compare = undefined"
      />
      <span class="text-error">− {{ labels[compare] }}</span>
      <span class="text-success">+ Result</span>
      <span class="text-muted">Read-only comparison</span>
    </div>
    <div
      v-else
      class="flex flex-wrap items-center gap-1 border-b border-default px-3 py-1.5"
    >
      <UButton
        class="source-switch"
        size="xs"
        color="neutral"
        variant="outline"
        icon="i-lucide-arrow-left-right"
        :label="`Show ${active === 'local' ? actions.incoming : actions.local}`"
        @click="active = active === 'local' ? 'incoming' : 'local'"
      />
      <span
        class="mr-1"
        :class="current.resolved ? 'text-success' : 'text-warning'"
      >{{ current.resolved ? 'Resolved' : 'Undecided' }}</span>
      <UButton
        size="xs"
        color="neutral"
        variant="soft"
        :label="`Use ${actions.local}`"
        :disabled="locked || current.ignored === local"
        @click="decide(local)"
      />
      <UButton
        size="xs"
        color="neutral"
        variant="soft"
        :label="`Use ${actions.incoming}`"
        :disabled="locked || current.ignored === side.incoming"
        @click="decide(side.incoming)"
      />
      <UDropdownMenu :items="[{ label: `${labels.local} then ${actions.incoming}`, onSelect: () => decide('both') }, { label: `${labels.incoming} then ${actions.local}`, onSelect: () => decide('reverse') }]">
        <UButton
          size="xs"
          color="neutral"
          variant="soft"
          label="Both"
          trailing-icon="i-lucide-chevron-down"
          :disabled="locked || !!current.ignored"
        />
      </UDropdownMenu>
      <UButton
        v-if="input.base !== undefined"
        size="xs"
        color="neutral"
        variant="ghost"
        label="Use base"
        :disabled="locked"
        @click="decide('base')"
      />
      <UButton
        size="xs"
        variant="soft"
        label="Mark resolved"
        icon="i-lucide-check"
        title="Accept the current result (Ctrl/⌘+Enter)"
        :disabled="locked || current.resolved"
        @click="decide('mark')"
      />
      <div class="ml-auto flex gap-1">
        <UButton
          size="xs"
          color="neutral"
          variant="ghost"
          icon="i-lucide-undo-2"
          aria-label="Undo"
          title="Undo"
          :disabled="locked || !canUndo"
          @click="history(true)"
        />
        <UButton
          size="xs"
          color="neutral"
          variant="ghost"
          icon="i-lucide-redo-2"
          aria-label="Redo"
          title="Redo"
          :disabled="locked || !canRedo"
          @click="history(false)"
        />
      </div>
    </div>
    <div
      class="flex min-h-0 flex-1"
      :class="{ comparing: compare }"
    >
      <section
        v-for="name in names"
        v-show="name === 'result' || (compare ? name === compare : name !== 'base')"
        :key="name"
        class="pane flex min-w-0 flex-col border-default"
        :class="[name, { active: name === active }]"
        @focusin="activate(name)"
        @pointerdown="activate(name)"
      >
        <div class="flex h-10 shrink-0 items-center gap-1 border-b border-default bg-elevated/50 px-2">
          <b class="font-medium text-highlighted">{{ labels[name] }}</b>
          <span
            v-if="name === 'result'"
            class="ml-auto truncate text-muted"
          >{{ compare ? path : destination }}</span>
          <template v-if="name === 'local' || name === 'incoming'">
            <span
              :title="name === 'local' ? localLabel : incomingLabel"
              class="min-w-0 flex-1 truncate text-muted"
            >{{ info[name] }}</span>
            <template v-if="!compare">
              <UButton
                size="xs"
                color="neutral"
                variant="ghost"
                :aria-label="`${current.ignored === side[name] ? 'Restore' : 'Ignore'} ${actions[name]}`"
                :title="`${current.ignored === side[name] ? 'Restore' : 'Ignore'} ${actions[name]} for this conflict`"
                :icon="current.ignored === side[name] ? 'i-lucide-rotate-ccw' : 'i-lucide-x'"
                :disabled="locked || current.resolved"
                @click="decide('ignore', side[name])"
              />
              <UButton
                size="xs"
                variant="soft"
                :class="{ 'order-first': name === 'incoming' }"
                :icon="name === 'local' ? 'i-lucide-arrow-right' : 'i-lucide-arrow-left'"
                :label="current.ignored === side[name] ? 'Ignored' : ranges[name]"
                :aria-label="`Apply ${actions[name]} selection`"
                :title="`Apply ${actions[name]} ${ranges[name]} · ${destination} (Alt+Enter)`"
                :disabled="locked || !ranges[name] || current.ignored === side[name]"
                @click="applyLines(name)"
              />
            </template>
          </template>
        </div>
        <div
          :ref="el => host(name, el)"
          class="min-h-0 flex-1 overflow-hidden"
        />
      </section>
    </div>
    <div class="flex flex-wrap items-center gap-2 border-t border-default px-3 py-2">
      <span
        role="status"
        :class="remaining ? 'text-warning' : 'text-success'"
      >{{ remaining ? `${remaining} unresolved` : 'All resolved' }}</span>
      <span class="hidden text-muted xl:inline">Click a line number · Shift-click for a range · Alt+Enter to apply</span>
      <UButton
        color="neutral"
        variant="ghost"
        size="xs"
        label="Discard draft"
        :disabled="locked || !draft"
        @click="emit('discard')"
      />
      <div class="ml-auto flex items-center gap-1">
        <span class="text-muted">Diff against</span>
        <UButton
          color="neutral"
          :variant="compare === 'local' ? 'soft' : 'ghost'"
          size="xs"
          :label="labels.local"
          :disabled="!ready"
          @click="compare = 'local'"
        />
        <UButton
          color="neutral"
          :variant="compare === 'incoming' ? 'soft' : 'ghost'"
          size="xs"
          :label="labels.incoming"
          :disabled="!ready"
          @click="compare = 'incoming'"
        />
      </div>
      <UButton
        color="neutral"
        variant="outline"
        size="sm"
        label="Apply and return"
        :disabled="locked || !!remaining"
        @click="emit('apply', text, false)"
      />
      <UButton
        size="sm"
        label="Apply and next"
        :disabled="locked || !!remaining || !next"
        @click="emit('apply', text, true)"
      />
    </div>
  </div>
</template>

<style scoped>
.pane { flex: 1 1 0; }
.result { flex-grow: 1.3; border-inline: 1px solid var(--ui-border); }
.source-switch { display: none; }
@media (max-width: 920px) {
  .source-switch { display: inline-flex; }
  :not(.comparing) > .pane:not(.active, .result) { display: none; }
}
.merge :deep(.cm-scroller) { line-height: 20px; overflow: scroll; }
.merge :deep(.cm-line) { line-height: 20px; }
.merge :deep(.cm-gutters) { background-color: var(--ui-bg); }
.merge :deep(.cm-foldGutter) { display: none; }
.merge :deep(.cm-lineNumbers) { cursor: pointer; }
.merge :deep(.merge-gutter .cm-gutterElement) { padding-inline: 3px; white-space: pre; }
.merge :deep(.merge-gutter [title]) { cursor: pointer; }
.merge :deep(.merge-gutter [title]:hover) { color: var(--ui-primary); }
.merge :deep(.merge-added) { background: color-mix(in oklab, var(--ui-success) 12%, transparent); }
.merge :deep(.merge-removed) { background: color-mix(in oklab, var(--ui-error) 12%, transparent); }
.merge :deep(.merge-space) { background: repeating-linear-gradient(-45deg, transparent 0 4px, var(--ui-bg-elevated) 4px 6px); }
.merge :deep(.merge-conflict) { background-color: color-mix(in oklab, var(--ui-warning) 13%, transparent); }
.merge :deep(.merge-current) { box-shadow: inset 3px 0 0 var(--ui-warning); }
.merge :deep(.merge-word) { background-color: color-mix(in oklab, var(--ui-warning) 28%, transparent); }
.merge :deep(.merge-added .merge-word) { background-color: color-mix(in oklab, var(--ui-success) 24%, transparent); }
.merge :deep(.merge-removed .merge-word) { background-color: color-mix(in oklab, var(--ui-error) 24%, transparent); }
.merge :deep(.merge-selection) { background-color: color-mix(in oklab, var(--ui-primary) 22%, transparent); }
.merge :deep(.merge-destination) { outline: 1px solid var(--ui-primary); outline-offset: -1px; }
.merge :deep(.cm-line[data-eol]::after) { content: attr(data-eol); margin-left: 1em; font-style: italic; color: var(--ui-text-muted); }
</style>
