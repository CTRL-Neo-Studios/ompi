<script setup lang="ts">
// Keep the entire fence selectable and searchable. Tokenize as one document (a comment or
// string may cross a boundary), but only mount nearby tokens, never a VNode per token at once.
import type { Node as MarkdownNode } from 'comark'
import type { VNode } from 'vue'
import { CODE_PIECE_LINES, codePieces } from '~/utils/markdown-blocks'
import { startShiki } from '~/utils/shiki-worker'

const props = defineProps<{ source: string, language?: string, highlights?: number[] }>()
const code = useTemplateRef<HTMLElement>('code')
const pieces = computed(() => codePieces(props.source))
const painted = shallowRef(new Set<number>())
const lines = shallowRef<MarkdownNode[]>()

watchEffect((cleanup) => {
  const root = code.value
  if (!root) return
  const { source, language, highlights } = props
  let started = false
  let disposed = false
  lines.value = undefined
  const visible = new Set<number>()
  // Replacing a selected text node, even with identical highlighted text, drops the range.
  function paint() {
    if (!lines.value) return
    const selection = document.getSelection()
    if (selection && !selection.isCollapsed && selection.containsNode(root!, true)) {
      document.addEventListener('selectionchange', paint)
      return
    }
    document.removeEventListener('selectionchange', paint)
    painted.value = new Set(visible)
  }
  const observer = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      const i = Number((target as HTMLElement).dataset.piece)
      if (isIntersecting) visible.add(i)
      else visible.delete(i)
    }
    if (started) return paint()
    if (!visible.size) return
    started = true
    startShiki()([['pre', { language, highlights: toRaw(highlights) }, ['code', {}, source]]]).then(([pre]) => {
      const body = Array.isArray(pre) && pre[2]
      if (disposed || !Array.isArray(body) || !Array.isArray(body[2])) return
      lines.value = body.slice(2) as MarkdownNode[]
      paint()
    }).catch(e => console.error('[shiki]', e))
  }, { rootMargin: '600px 0px' })
  for (const piece of root.children) observer.observe(piece)
  cleanup(() => {
    disposed = true
    document.removeEventListener('selectionchange', paint)
    observer.disconnect()
  })
}, { flush: 'post' })

// Only Shiki's text and styled spans, never markup from the source.
function span(node: MarkdownNode): VNode | string {
  if (typeof node === 'string') return node
  return h('span', { class: node[1].class, style: node[1].style }, (node.slice(2) as MarkdownNode[]).map(span))
}
function Tokens({ index }: { index: number }) {
  const start = index * CODE_PIECE_LINES
  return lines.value!.slice(start, start + CODE_PIECE_LINES).map(span)
}
</script>

<template>
  <code
    ref="code"
    :class="['shiki', language && `language-${language}`]"
  ><span
    v-for="(text, i) in pieces"
    :key="i"
    :data-piece="i"
  ><Tokens
    v-if="lines && painted.has(i)"
    :index="i"
  /><template v-else>{{ text }}</template></span></code>
</template>
