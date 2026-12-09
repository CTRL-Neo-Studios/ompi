<script setup lang="ts">
// A document artifact, edited as it reads (plans/W14-artifacts.md §3.2): the Markdown is the
// document, so only what the user types changes in the file. Obsidian's own syntax is off, since
// ompi's chat doesn't draw it: wikilinks, embeds, tags, `==highlights==` and `%%comments%%` stay
// text.
import type { MarkdownOptions } from '@type32/codemirror-rich-obsidian-editor'
import { blockDragHandle, selectionToolbar, slashMenu } from '@type32/codemirror-rich-obsidian-editor/ext'
import { Editor } from '@type32/codemirror-rich-obsidian-editor/vue'

defineProps<{ value: string, readonly: boolean }>()
const emit = defineEmits<{ change: [text: string] }>()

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
const EXTENSIONS = [
  selectionToolbar({ items: [['bold', 'italic', 'strikethrough'], ['link']] }),
  slashMenu(),
  blockDragHandle(),
]
</script>

<template>
  <Editor
    :model-value="value"
    :markdown="MARKDOWN"
    :extensions="EXTENSIONS"
    :disabled="readonly"
    :properties="false"
    class="h-full w-full overflow-y-auto"
    @update:model-value="emit('change', $event ?? '')"
  />
</template>
