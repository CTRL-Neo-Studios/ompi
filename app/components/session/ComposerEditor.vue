<script setup lang="ts">
// The composer's text box when Settings › Appearance › Composer › "Format Markdown as you type"
// is on (QoL1 §3.5): Nuxt UI's editor in `UChatPrompt`'s body, loaded only then. Bold, italic,
// strikethrough, inline code, code blocks and the two lists format as they're typed; nothing else
// does. The message it holds (`v-model`) is `promptText`'s, never the editor's own Markdown,
// which escapes text meant literally; text the app puts in, and every paste, goes in as plain
// lines. Keys go to the composer first (`onKey`): Enter sends, Shift+Enter is the editor's Enter.
import { Extension, markInputRule } from '@tiptap/core'
import type { Editor } from '@tiptap/core'
import { INPUT_RULES, plainDoc, plainParagraphs, promptText } from '~/utils/composer-markdown'
import type { PmNode } from '~/utils/composer-markdown'
import { fitBefore, mentionTail } from '~/utils/omp/mentions'
import { collapses, holdsFiles } from '~/utils/omp/composer-extras'

const props = defineProps<{ placeholder: string, onKey: (e: KeyboardEvent) => void, onPaste: (e: ClipboardEvent) => void }>()
const emit = defineEmits<{ caret: [before: string] }>()
const text = defineModel<string>({ required: true })

/** The text this editor last sent out: a change to the model that isn't it came from outside. */
let sent = text.value
const doc = ref<PmNode>(plainDoc(text.value))
const editorRef = useTemplateRef<{ editor?: Editor }>('editor')

watch(text, (v) => {
  if (v === sent) return
  sent = v
  const editor = editorRef.value?.editor
  if (!editor) return
  editor.commands.setContent(plainDoc(v))
  editor.commands.focus('end')
})

// UEditor configures its placeholder once, so the composer's changing one (steering, an agent's
// name) stayed at the first. A function is read on every redraw; a change asks for one.
const placeholderOption = { placeholder: () => props.placeholder }
watch(() => props.placeholder, () => {
  const editor = editorRef.value?.editor
  editor?.view.dispatch(editor.state.tr)
})

function onUpdate(value: PmNode): void {
  sent = promptText(value)
  text.value = sent
}

// Only the marks' own rules, which form around words (`INPUT_RULES`); lists and code blocks keep
// the editor's, at the start of a line. Everything else's input rules are off (`enableInputRules`).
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
  onSelectionUpdate() {
    const { $from } = this.editor.state.selection
    emit('caret', $from.parent.textBetween(0, $from.parentOffset, undefined, ' '))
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

const editorProps = {
  handleKeyDown: (_view: unknown, e: KeyboardEvent) => {
    props.onKey(e)
    return e.defaultPrevented
  },
  // Pasted text is always text, a paragraph per line (in a code block, as it is): never parsed as
  // Markdown, so pasted code arrives as it was. Images and files copied in the file manager go to
  // the composer.
  handlePaste: (_view: unknown, e: ClipboardEvent) => {
    const editor = editorRef.value?.editor
    if (!editor) return false
    if (holdsFiles(e.clipboardData) || [...(e.clipboardData?.items ?? [])].some(i => i.type.startsWith('image/'))) {
      props.onPaste(e)
      return true
    }
    const pasted = e.clipboardData?.getData('text/plain') ?? ''
    if (!pasted) return false
    // A long paste is the composer's to collapse (plans/W42 §3.2).
    if (collapses(pasted)) {
      props.onPaste(e)
      return true
    }
    if (editor.isActive('codeBlock')) editor.commands.insertContent({ type: 'text', text: pasted })
    else editor.commands.insertContent(plainParagraphs(pasted))
    return true
  },
}

defineExpose({
  focus: () => editorRef.value?.editor?.commands.focus('end'),
  /** Put `insert` (a picked `@` mention) in place of the mention at the caret: the `length`
   *  characters before it and the rest of the word after it. */
  replaceMention: (length: number, quoted: boolean, insert: string) => {
    const editor = editorRef.value?.editor
    if (!editor) return
    const { $from, from } = editor.state.selection
    const after = $from.parent.textBetween($from.parentOffset, $from.parent.content.size, undefined, ' ')
    const tail = mentionTail(after, quoted)
    editor.chain().focus().deleteRange({ from: from - length, to: from + tail }).insertContent(fitBefore(insert, after.slice(tail))).run()
  },
  /** Put `text` at the caret (a paste's token, a picture's marker). */
  insert: (text: string) => editorRef.value?.editor?.chain().focus().insertContent(text).run(),
})
</script>

<template>
  <UEditor
    ref="editor"
    :model-value="doc"
    content-type="json"
    :starter-kit="{ heading: false, blockquote: false, horizontalRule: false, link: false, underline: false, dropcursor: false, gapcursor: false, trailingNode: false }"
    :image="false"
    :mention="false"
    :placeholder="placeholderOption"
    :extensions="[ComposerMarks, ComposerKeys, ComposerCaret]"
    :enable-input-rules="['bulletList', 'orderedList', 'codeBlock', 'composerMarks']"
    :enable-paste-rules="false"
    :editor-props="editorProps"
    autofocus="end"
    class="composer-editor min-h-11 w-full ps-1.5 pe-8"
    :ui="{ base: '*:my-0 sm:px-0 px-0 py-1 [&_p]:leading-6 [&_pre]:my-1 [&_:is(ul,ol)]:my-0.5 [&_li]:my-0 text-base text-highlighted' }"
    @update:model-value="onUpdate"
  />
</template>

<style scoped>
.composer-editor { max-height: 15rem; overflow-y: auto; }
</style>
