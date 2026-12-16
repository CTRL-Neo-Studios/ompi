<script setup lang="ts">
// A document artifact, edited as it reads (plans/W14-artifacts.md §3.2): the Markdown is the
// document, so only what the user types changes in the file. Obsidian's own syntax is off, since
// ompi's chat doesn't draw it: wikilinks, embeds, tags, `==highlights==` and `%%comments%%` stay
// text. ```svg and ```mermaid blocks draw as in a reply; ⌘F finds and replaces; the lines that
// changed since `previous` are marked, and so are the words open comments are on (§3.3).
import { search, searchKeymap } from '@codemirror/search'
import { StateEffect, StateField } from '@codemirror/state'
import { Decoration, EditorView, keymap } from '@codemirror/view'
import type { DecorationSet } from '@codemirror/view'
import { headingsField } from '@type32/codemirror-rich-obsidian-editor'
import type { Heading, MarkdownOptions, SpecialCodeBlockMapping } from '@type32/codemirror-rich-obsidian-editor'
import { blockDragHandle, selectionToolbar, slashMenu, toolbarItems } from '@type32/codemirror-rich-obsidian-editor/ext'
import type { EditorAction } from '@type32/codemirror-rich-obsidian-editor/kit'
import { Editor } from '@type32/codemirror-rich-obsidian-editor/vue'
import DocumentDrawing from './DocumentDrawing.vue'
import { panels, trackEditorPosition } from '~/utils/codemirror'
import type { EditorPosition } from '~/utils/codemirror'
import { changedLines, wordCount } from '~/utils/document-changes'
import { anchorAt, locate } from '~/utils/omp/comments'
import type { Thread } from '~/utils/omp/comments'

export interface DocumentStats {
  headings: Heading[]
  words: number
}

const props = defineProps<{ value: string, readonly: boolean, previous?: string, threads?: readonly Thread[], activeThread?: string, position?: EditorPosition }>()
const emit = defineEmits<{
  change: [text: string]
  stats: [stats: DocumentStats]
  /** The user asked to comment on the selection. */
  comment: [anchor: Pick<Thread, 'quote' | 'prefix' | 'suffix'>]
  /** The user clicked the words a thread is on. */
  thread: [id: string]
}>()

// Module constants: a new object reconfigures the editor (its README, "Extensions"). Lezer's
// `remove` only reaches parsers from an earlier `configure`, and the editor adds Obsidian's in the
// same one, so each is replaced by a parser of the same name that never matches.
const never = (name: string) => ({ name, parse: () => -1 })
const MARKDOWN: MarkdownOptions = {
  extensions: [{
    parseInline: ['InternalLink', 'Embed', 'HashtagTag', 'Mark', 'CommentInline'].map(never),
    parseBlock: [{ name: 'CommentBlock', parse: () => false }],
  }],
}
const DRAWINGS: SpecialCodeBlockMapping[] = [
  { codeInfo: 'svg', component: markRaw(DocumentDrawing) },
  { codeInfo: 'mermaid', component: markRaw(DocumentDrawing) },
]

/** The changed lines, as line decorations; they follow the text as it is edited. */
const setChanged = StateEffect.define<number[]>()
const CHANGED = Decoration.line({ class: 'cm-omp-changed' })
const changedField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    for (const e of tr.effects) {
      if (e.is(setChanged)) return Decoration.set(e.value.filter(n => n <= tr.state.doc.lines).map(n => CHANGED.range(tr.state.doc.line(n).from)))
    }
    return deco.map(tr.changes)
  },
  provide: f => EditorView.decorations.from(f),
})

/** The words open threads are on; they follow the text as it is edited. */
const setComments = StateEffect.define<DecorationSet>()
const commentsField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    for (const e of tr.effects) {
      if (e.is(setComments)) return e.value
    }
    return deco.map(tr.changes)
  },
  provide: f => EditorView.decorations.from(f),
})

function markThreads(v: EditorView): void {
  const doc = v.state.doc.toString()
  const marks = (props.threads ?? []).filter(t => !t.resolved).flatMap((t) => {
    const at = locate(doc, t)
    const cls = t.id === props.activeThread ? 'cm-omp-comment cm-omp-comment-active' : 'cm-omp-comment'
    return at && at.to > at.from ? [Decoration.mark({ class: cls, attributes: { 'data-thread': t.id } }).range(at.from, at.to)] : []
  })
  v.dispatch({ effects: setComments.of(Decoration.set(marks, true)) })
}

/** Comment on the selection, if there is one. */
function commentOnSelection(v: EditorView): boolean {
  const { from, to } = v.state.selection.main
  if (from === to) return false
  emit('comment', anchorAt(v.state.doc.toString(), from, to))
  return true
}
const COMMENT: EditorAction = { id: 'comment', label: 'Comment', icon: 'i-lucide-message-square-plus', run: v => void commentOnSelection(v) }

// The outline and word count, a moment after typing stops.
let statsTimer: ReturnType<typeof setTimeout> | undefined
const report = (view: EditorView) => {
  clearTimeout(statsTimer)
  statsTimer = setTimeout(() => emit('stats', { headings: view.state.field(headingsField), words: wordCount(view.state.doc.toString()) }), 300)
}

const EXTENSIONS = [
  selectionToolbar({ items: [['bold', 'italic', 'strikethrough'], ['link']] }),
  slashMenu(),
  blockDragHandle(),
  search({ top: true }),
  keymap.of(searchKeymap),
  panels,
  headingsField,
  changedField,
  commentsField,
  toolbarItems.of([COMMENT]),
  EditorView.domEventHandlers({
    click(e) {
      const id = (e.target as HTMLElement | null)?.closest?.('[data-thread]')?.getAttribute('data-thread')
      if (id) emit('thread', id)
    },
  }),
  EditorView.updateListener.of((u) => {
    if (u.docChanged) report(u.view)
  }),
]

const editor = useTemplateRef<{ view?: EditorView, $el: HTMLElement }>('editor')
const view = computed(() => editor.value?.view)
let release: (() => void) | undefined
function detach() {
  clearTimeout(statsTimer)
  release?.()
  release = undefined
}
onBeforeUnmount(detach)
watch(view, (v) => {
  if (!v || !editor.value) return
  release = trackEditorPosition(v, props.position, editor.value.$el)
  report(v)
})

// The rich wrapper dispatches model replacements as edits (including undo and change
// events). Only give it initial text, and start a fresh history on an external load.
let text = props.value
const initial = shallowRef({ text: text.replace(/\r\n?/g, '\n'), revision: 0 })
watch(() => props.value, (value) => {
  if (value === text) return
  detach()
  text = value
  initial.value = { text: text.replace(/\r\n?/g, '\n'), revision: initial.value.revision + 1 }
})
function onChange(value = '') {
  text = value
  emit('change', value)
}

// The fields map their own decorations through edits; recompute only on load or new marks.
watch([view, () => props.previous], ([v, prev]) => {
  if (!v) return
  v.dispatch({ effects: setChanged.of(prev === undefined ? [] : changedLines(prev, v.state.doc.toString())) })
}, { flush: 'post' })
watch([view, () => props.threads, () => props.activeThread], ([v]) => v && markThreads(v), { flush: 'post' })

defineExpose({
  /** Put the cursor at `pos` and bring it to the top. */
  jump(pos: number): void {
    const v = view.value
    if (!v) return
    v.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'start', yMargin: 12 }) })
    v.focus()
  },
  /** Comment on the selection; false when nothing is selected. */
  commentOnSelection: () => (view.value ? commentOnSelection(view.value) : false),
})
</script>

<template>
  <Editor
    :key="initial.revision"
    ref="editor"
    :model-value="initial.text"
    :markdown="MARKDOWN"
    :extensions="EXTENSIONS"
    :special-code-block-map="DRAWINGS"
    :disabled="readonly"
    :properties="false"
    class="h-full w-full overflow-y-auto"
    @update:model-value="onChange"
  />
</template>

<style>
/* What omp changed, until the user edits (W14 §3.2). */
.cm-rich-editor .cm-line.cm-omp-changed { background: color-mix(in oklab, var(--ui-primary) 10%, transparent); box-shadow: inset 2px 0 0 var(--ui-primary); }
/* The words a comment is on (W14 §3.3); the open thread's, stronger. */
.cm-rich-editor .cm-omp-comment { background: color-mix(in oklab, var(--ui-warning) 18%, transparent); border-bottom: 2px solid color-mix(in oklab, var(--ui-warning) 55%, transparent); cursor: pointer; }
.cm-rich-editor .cm-omp-comment-active { background: color-mix(in oklab, var(--ui-warning) 34%, transparent); border-bottom-color: var(--ui-warning); }
</style>
