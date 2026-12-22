<script setup lang="ts">
// Keep the editor's JSON while typing. Markdown is the wire format, not the live document.
import { Extension, Mark, Node, markInputRule } from '@tiptap/core'
import type { Editor, JSONContent } from '@tiptap/core'
import { Markdown } from '@tiptap/markdown'
import type { ResolvedPos, Slice } from '@tiptap/pm/model'
import { TextSelection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import type { EditorToolbarItem } from '@nuxt/ui'
import { INPUT_RULES, pathMention, promptDoc, promptText } from '~/utils/composer-markdown'
import { baseName } from '~/utils/paths'
import { placeMention } from '~/utils/omp/mentions'
import { collapses, holdsFiles } from '~/utils/omp/composer-extras'

const props = defineProps<{ placeholder: string, active: () => boolean, attached: (token: string) => boolean, onKey: (e: KeyboardEvent) => void, onPaste: (e: ClipboardEvent) => void, chipName?: (path: string) => string }>()
const emit = defineEmits<{ caret: [before: string, canFinishFolder: boolean], preview: [kind: 'paste' | 'image', id: number], open: [path: string, token: string] }>()
const text = defineModel<string>({ required: true })

const initialDoc: JSONContent = { type: 'doc', content: [{ type: 'paragraph' }] }
// Only external changes (history, image removal, etc.) need to rebuild the document.
let sent = ''
const editorRef = useTemplateRef<{ editor?: Editor }>('editor')
// Tiptap's focus command defers focus and scrolls the selection's ancestors. Focus the
// live view synchronously, scrolling only the editor itself.
function focusEnd() {
  const editor = editorRef.value?.editor
  if (!editor || !props.active()) return
  const { state, view } = editor
  const end = TextSelection.atEnd(state.doc)
  if (!end.eq(state.selection)) view.dispatch(state.tr.setSelection(end))
  view.focus()
  const box = view.dom.closest<HTMLElement>('.composer-editor')
  if (box) box.scrollTop = box.scrollHeight
}
watch([text, () => editorRef.value?.editor], ([value, editor], [, previous]) => {
  if (!editor || (value === sent && previous)) return
  if (value !== sent) {
    sent = value
    editor.commands.setContent(promptDoc(value, editor.markdown!, props.attached), { emitUpdate: false })
  }
  if (!previous || editor.isFocused) focusEnd()
}, { flush: 'post' })

const toolbar = [[
  { kind: 'mark', mark: 'bold', icon: 'i-lucide-bold', tooltip: { text: 'Bold' } },
  { kind: 'mark', mark: 'italic', icon: 'i-lucide-italic', tooltip: { text: 'Italic' } },
  { kind: 'mark', mark: 'strike', icon: 'i-lucide-strikethrough', tooltip: { text: 'Strikethrough' } },
  { kind: 'mark', mark: 'code', icon: 'i-lucide-code', tooltip: { text: 'Inline code' } },
], [
  { kind: 'heading', level: 2, icon: 'i-lucide-heading', tooltip: { text: 'Heading' } },
  { kind: 'blockquote', icon: 'i-lucide-text-quote', tooltip: { text: 'Quote' } },
  { kind: 'bulletList', icon: 'i-lucide-list', tooltip: { text: 'Bulleted list' } },
  { kind: 'orderedList', icon: 'i-lucide-list-ordered', tooltip: { text: 'Numbered list' } },
]] satisfies EditorToolbarItem[][]
const appendTo = () => document.body

// Each reference is one caret stop. The clipboard and outgoing message keep omp's marker.
const Attachment = Node.create({
  name: 'attachment',
  inline: true,
  group: 'inline',
  atom: true,
  selectable: false,
  addAttributes: () => ({ token: {} }),
  renderText: ({ node }) => node.attrs.token,
  renderHTML({ node }) {
    const token: string = node.attrs.token
    const [label, number] = token.slice(1, -1).split(' #')
    const paste = !token.startsWith('[Image #')
    // Lines chosen from a file are told apart by their name, not a number.
    const lines = paste && !token.startsWith('[Pasted ')
    return ['button', {
      'type': 'button',
      'class': 'prompt-chip',
      'data-kind': paste ? 'paste' : 'image',
      'data-id': number,
      'aria-label': lines ? `${label}, lines from a file` : token.slice(1, -1),
      'aria-haspopup': 'dialog',
      'title': lines ? 'View these lines' : paste ? 'View pasted text' : 'View image',
    }, label!, ...(lines ? [] : [['span', `#${number}`]])] as [string, ...unknown[]]
  },
})
const PathMention = Node.create({
  name: 'pathMention',
  inline: true,
  group: 'inline',
  atom: true,
  selectable: false,
  addAttributes: () => ({ token: {}, path: {} }),
  renderText: ({ node }) => node.attrs.token,
  renderHTML({ node }) {
    const path: string = node.attrs.path
    const name = props.chipName?.(path) ?? baseName(path)
    return ['button', { 'type': 'button', 'class': 'path-chip', 'title': `${path}: open`, 'aria-label': `@${path}`, 'aria-haspopup': 'dialog', 'data-path': path, 'data-token': node.attrs.token }, `@${name || path}${name && path.endsWith('/') ? '/' : ''}`]
  },
})

// A picked folder is one editor position, but autocomplete searches its full path.
function folderBefore(pos: ResolvedPos): string | undefined {
  if (pos.textOffset) return
  const node = pos.nodeBefore
  if (node?.type.name === 'pathMention' && node.attrs.path.endsWith('/')) return node.attrs.path
}
const Reference = Mark.create({
  name: 'reference',
  inclusive: false,
  renderHTML: () => ['span', { class: 'mention' }, 0],
})

// UEditor configures its placeholder once, so the composer's changing one (queueing, an agent's
// name) stayed at the first. A function is read on every redraw; a change asks for one.
const placeholderOption = { mode: 'firstLine' as const, placeholder: () => props.placeholder }
watch(() => props.placeholder, () => {
  const editor = editorRef.value?.editor
  editor?.view.dispatch(editor.state.tr)
})

function onUpdate(value: JSONContent): void {
  sent = promptText(value)
  text.value = sent
}

// Keep paths, arithmetic and identifiers out of inline formatting.
const ComposerMarks = Extension.create({
  name: 'composerMarks',
  addInputRules() {
    const m = this.editor.schema.marks
    return (['bold', 'italic', 'strike', 'code'] as const).flatMap(name => (m[name] ? [markInputRule({ find: INPUT_RULES[name], type: m[name] })] : []))
  },
})
// The text before the caret in its paragraph, for the composer's `@` list (plans/W15 §3.1).
const ComposerCaret = Extension.create({
  name: 'composerCaret',
  onTransaction({ transaction }) {
    if (!transaction.docChanged && !transaction.selectionSet) return
    const { $from, empty } = this.editor.state.selection
    const folder = empty && folderBefore($from)
    if (folder) return emit('caret', `@"${folder}`, false)
    const before = $from.parent.textBetween(0, $from.parentOffset, undefined, ' ')
    emit('caret', before, empty && before.endsWith('/') && (!$from.nodeAfter || $from.nodeAfter.text?.[0] === '"'))
  },
})
// Shift+Enter is what Enter is in an editor: the next list item, a new line in a code block, a
// new paragraph; on an empty list item or after two blank lines in a code block it leaves them,
// and on a line that is just a fence (```, ```ts) it starts a code block. Enter itself sends (the
// composer's `onKey`).
const FENCE_LINE = /^```([\w-]*)$/
const ComposerKeys = Extension.create({
  name: 'composerKeys',
  priority: 1000,
  addKeyboardShortcuts() {
    return {
      // Every step builds on the command's own transaction (`chain`, `state`): one from
      // `editor.chain()` here would be applied against a stale state.
      'Shift-Enter': ({ editor }) => editor.commands.first(({ commands, chain, state }) => [
        () => {
          const { $from } = state.selection
          const fence = $from.parent.type.name === 'paragraph' && FENCE_LINE.exec($from.parent.textContent)
          return !!fence && chain().deleteRange({ from: $from.start(), to: $from.end() }).setCodeBlock(fence[1] ? { language: fence[1] } : undefined).run()
        },
        () => {
          const { $from, empty } = state.selection
          const code = $from.parent.textContent
          if (!empty || $from.parent.type.name !== 'codeBlock' || $from.parentOffset !== code.length || !code.endsWith('\n\n')) return false
          return chain().deleteRange({ from: $from.pos - 2, to: $from.pos }).exitCode().run()
        },
        () => commands.newlineInCode(),
        () => commands.splitListItem('listItem'),
        () => commands.liftEmptyBlock(),
        () => commands.splitBlock(),
      ]),
    }
  },
})

function insert(text: string) {
  const editor = editorRef.value?.editor
  if (!editor || !text) return
  if (props.active()) editor.view.focus()
  const chain = editor.chain()
  if (editor.isActive('codeBlock') || editor.isActive('code')) return chain.insertContent({ type: 'text', text }).run()
  const blocks = promptDoc(text, editor.markdown!, props.attached).content!
  const first = blocks[0]!
  const inline = blocks.length === 1 && first.type === 'paragraph'
  chain.insertContent(inline ? first.content! : blocks).run()
}

const editorProps = {
  // Typing a child resumes editing inside the quotes. Space or a new line keeps the chip.
  handleTextInput(view: EditorView, from: number, to: number, text: string) {
    if (from !== to || view.composing || /^\s/.test(text)) return false
    const { $from } = view.state.selection
    const folder = folderBefore($from)
    if (from !== $from.pos || !folder) return false
    const quoted = /[\s']/.test(folder)
    const prefix = quoted ? `@"${folder}` : `@${folder}`
    const tr = view.state.tr.insertText(prefix + text + (quoted ? '"' : ''), from - 1, to)
    view.dispatch(tr.setSelection(TextSelection.create(tr.doc, from - 1 + prefix.length + text.length)))
    return true
  },
  handleDOMEvents: {
    mousedown(_view: unknown, event: MouseEvent) {
      // Keep the editor selection where it was while inspecting an attachment.
      if (event.target instanceof Element && event.target.closest('.prompt-chip, .path-chip')) event.preventDefault()
    },
    keydown(_view: unknown, event: KeyboardEvent) {
      if (!(event.target instanceof HTMLButtonElement)) return false
      // Let the button handle Enter and Space instead of sending the draft.
      event.stopPropagation()
      return true
    },
    click(_view: unknown, event: MouseEvent) {
      const button = event.target instanceof Element && event.target.closest<HTMLButtonElement>('.prompt-chip')
      if (button) emit('preview', button.dataset.kind === 'image' ? 'image' : 'paste', Number(button.dataset.id))
      const path = event.target instanceof Element && event.target.closest<HTMLButtonElement>('.path-chip')
      if (path) emit('open', path.dataset.path!, path.dataset.token!)
    },
  },
  clipboardTextSerializer(slice: Slice) {
    const content = slice.content.toJSON()
    return promptText({ content: slice.content.firstChild?.isInline ? [{ type: 'paragraph', content }] : content })
  },
  handleKeyDown: (_view: unknown, e: KeyboardEvent) => {
    props.onKey(e)
    return e.defaultPrevented
  },
  // File, image and folded-paste handling is shared with the plain text composer.
  handlePaste: (_view: unknown, e: ClipboardEvent) => {
    const pasted = e.clipboardData?.getData('text/plain') ?? ''
    if (holdsFiles(e.clipboardData) || [...(e.clipboardData?.items ?? [])].some(i => i.type.startsWith('image/')) || collapses(pasted)) props.onPaste(e)
    else insert(pasted)
    return true
  },
}

defineExpose({
  focus: focusEnd,
  restoreFocus() {
    const view = editorRef.value?.editor?.view
    if (!view) return
    // WebKit scrolls the transcript when ProseMirror restores a nonempty DOM selection.
    const scroller = view.dom.closest<HTMLElement>('.island')?.closest<HTMLElement>('.overflow-y-auto')
    const top = scroller?.scrollTop
    view.focus()
    if (scroller && top !== undefined && scroller.scrollTop !== top) scroller.scrollTop = top
  },
  withPaste: (content: string) => {
    const state = editorRef.value?.editor?.state
    return state ? promptText(state.tr.insertText(content).doc.toJSON()) : text.value + content
  },
  /** Put `insert` (a picked `@` mention) in place of the mention at the caret: the `length`
   *  characters before it and the rest of the word after it. */
  replaceMention: (length: number, quoted: boolean, insert: string) => {
    const editor = editorRef.value?.editor
    if (!editor) return
    const { $from, from } = editor.state.selection
    const after = $from.parent.textBetween($from.parentOffset, $from.parent.content.size, undefined, ' ')
    const folder = folderBefore($from)
    const { tail, put, caret } = placeMention(insert, folder ? '' : after, quoted)
    const word = put.trimEnd()
    const code = editor.isActive('codeBlock') || editor.isActive('code')
    const chip = !code && pathMention(word)
    const mention: JSONContent = chip || { type: 'text', text: word }
    if (!chip && !code && insert.endsWith(' ')) mention.marks = [{ type: 'reference' }]
    const content = put === word ? [mention] : [mention, { type: 'text', text: put.slice(word.length) }]
    const start = from - (folder ? 1 : length)
    const end = start + (chip ? content.length : caret)
    if (props.active()) editor.view.focus()
    editor.chain().insertContentAt({ from: start, to: from + tail }, content).setTextSelection(end).run()
  },
  insert,
})
</script>

<template>
  <UEditor
    ref="editor"
    v-slot="{ editor }"
    :model-value="initialDoc"
    content-type="json"
    aria-label="Message"
    aria-multiline="true"
    :starter-kit="{ link: { autolink: false, openOnClick: false, linkOnPaste: false, markdownLinks: true }, underline: false, dropcursor: false, gapcursor: false, trailingNode: false }"
    :image="false"
    :mention="false"
    :placeholder="placeholderOption"
    :extensions="[Markdown, Attachment, PathMention, Reference, ComposerMarks, ComposerKeys, ComposerCaret]"
    :enable-input-rules="['heading', 'blockquote', 'bulletList', 'orderedList', 'codeBlock', 'horizontalRule', 'link', 'composerMarks']"
    :enable-paste-rules="false"
    :editor-props="editorProps"
    :autofocus="false"
    class="composer-editor w-full"
    :ui="{
      base: [
        'min-h-12 sm:px-0 ps-1.5! pe-8! py-1 text-[15px] leading-6 text-highlighted *:my-0 [&_p]:leading-6',
        '[&_:is(ul,ol)]:ps-5 [&_li]:my-0 [&_li]:ps-0.5 [&_ul]:marker:text-muted',
        '[&_pre]:my-1 [&_pre]:px-3 [&_pre]:py-2 [&_code]:inline [&_code]:px-1 [&_code]:py-px [&_code]:rounded [&_code]:text-[0.9em]',
        '[&_blockquote]:border-s-2 [&_blockquote]:ps-3 [&_blockquote]:not-italic [&_blockquote]:text-default',
        '[&_h1]:text-xl [&_h2]:text-lg [&_h3]:text-base [&_h4]:text-base [&_[data-type=horizontalRule]]:my-2',
      ],
    }"
    @update:model-value="onUpdate"
  >
    <UEditorToolbar
      :editor="editor"
      :items="editor.state.selection.empty ? [] : toolbar"
      :append-to="appendTo"
      layout="bubble"
      size="xs"
      class="shadow-md"
      :ui="{ root: 'z-50' }"
    />
  </UEditor>
</template>

<style scoped>
.composer-editor { max-height: 15rem; overflow-y: auto; }
.composer-editor :deep(:is(h1,h2,h3,h4,h5,h6)) { line-height: 1.45; letter-spacing: -.015em; margin-block: .25em; }
.composer-editor :deep(.mention) { background: color-mix(in srgb, var(--ui-primary) 10%, transparent); border-radius: 4px; padding-inline: .2em; }
.composer-editor :deep(:is(.prompt-chip, .path-chip)) { cursor: pointer; }
.composer-editor :deep(:is(.prompt-chip, .path-chip)) {
  display: inline-flex;
  align-items: center;
  gap: .32rem;
  vertical-align: .06em;
  padding: 0 .42rem;
  border-radius: .4rem;
  background: var(--ui-bg-elevated);
  box-shadow: inset 0 0 0 1px var(--ui-border);
  color: var(--ui-text);
  font-size: .8125rem;
  line-height: 1.35rem;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.composer-editor :deep(.path-chip) {
  display: inline-block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  vertical-align: bottom;
  font-family: var(--font-mono);
  color: var(--ui-text-highlighted);
  background: color-mix(in srgb, var(--ui-primary) 10%, var(--ui-bg));
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ui-primary) 24%, transparent);
}
.composer-editor :deep(.prompt-chip > span) { color: var(--ui-text-muted); font-size: .75rem; }
.composer-editor :deep(.prompt-chip:is(:hover, :focus-visible)) {
  background: var(--ui-bg-accented);
  box-shadow: inset 0 0 0 1px var(--ui-primary);
}
</style>
