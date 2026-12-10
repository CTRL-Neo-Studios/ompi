<script setup lang="ts">
// An artifact's source, editable (plans/W14-artifacts.md §3.1). CodeMirror loads with the first
// one shown (`~/utils/codemirror`). `value` replaces the text only when it differs, so the
// user's own changes coming back don't reset the cursor.
import type { SourceEditor } from '~/utils/codemirror'

const props = defineProps<{ value: string, name: string, readonly: boolean, wrap: boolean }>()
const emit = defineEmits<{ change: [text: string] }>()

const el = useTemplateRef<HTMLElement>('el')
let editor: SourceEditor | undefined
let gone = false

onMounted(async () => {
  const { createEditor } = await import('~/utils/codemirror')
  if (gone || !el.value) return
  editor = await createEditor(el.value, { doc: props.value, name: props.name, readOnly: props.readonly, wrap: props.wrap, onChange: text => emit('change', text) })
  if (gone) return editor.destroy()
  // What changed while CodeMirror loaded.
  editor.setDoc(props.value)
  editor.setReadOnly(props.readonly)
  editor.setWrap(props.wrap)
})
onBeforeUnmount(() => {
  gone = true
  editor?.destroy()
})
watch(() => props.value, v => editor?.setDoc(v))
watch(() => props.readonly, r => editor?.setReadOnly(r))
watch(() => props.wrap, w => editor?.setWrap(w))
</script>

<template>
  <div
    ref="el"
    class="h-full min-h-0 overflow-hidden"
  />
</template>
