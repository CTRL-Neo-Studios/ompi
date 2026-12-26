<script setup lang="ts">
// An artifact's source, editable (plans/W14-artifacts.md §3.1). CodeMirror loads with the first
// one shown (`~/utils/codemirror`). `value` replaces the text only when it differs, so the
// user's own changes coming back don't reset the cursor.
import type { EditorPosition, SourceEditor } from '~/utils/codemirror'

const props = defineProps<{ value: string, name: string, readonly: boolean, wrap: boolean, position?: EditorPosition }>()
const emit = defineEmits<{ change: [text: string], select: [from: number, to: number] }>()

const el = useTemplateRef<HTMLElement>('el')
let editor: SourceEditor | undefined
let gone = false
let release: (() => void) | undefined
let stopWatching: (() => void) | undefined

onMounted(async () => {
  const { createEditor, trackEditorPosition } = await import('~/utils/codemirror')
  if (gone || !el.value) return
  let text = props.value
  const source = await createEditor(el.value, {
    doc: text,
    name: props.name,
    readOnly: props.readonly,
    wrap: props.wrap,
    onChange(value) {
      text = value
      emit('change', value)
    },
    onSelect: (from, to) => emit('select', from, to),
  })
  if (gone) return source.view.destroy()
  editor = source
  editor.setReadOnly(props.readonly)
  editor.setWrap(props.wrap)
  // Also catch a new file value received while the language loaded.
  if (text !== props.value) {
    text = props.value
    source.setDoc(text)
  }
  release = trackEditorPosition(source.view, props.position)
  stopWatching = watch(() => props.value, (value) => {
    if (text === value) return
    release?.()
    text = value
    source.setDoc(value)
    release = trackEditorPosition(source.view, props.position)
  })
})
onBeforeUnmount(() => {
  gone = true
  stopWatching?.()
  release?.()
  editor?.view.destroy()
})
watch(() => props.readonly, r => editor?.setReadOnly(r))
watch(() => props.wrap, w => editor?.setWrap(w))
</script>

<template>
  <div
    ref="el"
    class="h-full min-h-0 overflow-hidden"
  />
</template>
