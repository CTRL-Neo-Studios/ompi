<script lang="ts">
import { createMarkdownParser } from 'comark'
import security from 'comark/plugins/security'
import taskList from 'comark/plugins/task-list'
import { h, type VNodeChild } from 'vue'
import { webUrl } from '~/utils/links'
import type { PullTarget } from '~/utils/omp/pulls'

// No raw HTML, embedded components, image requests, attributes or runnable code fences.
const parse = createMarkdownParser({ registerDefaultPlugins: false, plugins: [taskList(), security()] })
const tags = new Set('p em strong del s blockquote ol ul li pre code br hr table thead tbody tr td th h1 h2 h3 h4 h5 h6'.split(' '))
</script>

<script setup lang="ts">
const props = defineProps<{ value: string, target?: PullTarget }>()
const nodes = shallowRef<unknown[]>([])
watch(() => props.value, async (value, _, invalidate) => {
  let current = true
  invalidate(() => (current = false))
  nodes.value = [value]
  const doc = await parse(value).catch(() => undefined)
  if (current && doc) nodes.value = doc.nodes
}, { immediate: true })

function render(node: unknown, link = true): VNodeChild {
  if (typeof node === 'string') {
    const target = props.target
    if (!link || !target || !node.includes('#')) return node
    return node.split(/(?<![\w/])(#\d+)\b/g).map((text, i) => {
      const n = Number(text.slice(1))
      return i % 2 && Number.isSafeInteger(n) && n > 0 ? h('button', { type: 'button', class: 'underline', onClick: () => openIssue(n, target) }, text) : text
    })
  }
  if (!Array.isArray(node)) return null
  const [tag, attrs, ...children] = node
  if (tag === 'img') return `[Image: ${attrs?.alt || 'unloaded'}]`
  if (tag === 'input') return attrs?.checked ? '[x] ' : '[ ] '
  const contents = children.map(child => render(child, link && tag !== 'a' && tag !== 'pre' && tag !== 'code'))
  if (tag === 'a') {
    const href = webUrl(attrs?.href)
    return href ? h('a', { href, title: href, class: 'underline' }, contents) : contents
  }
  return tags.has(tag) ? h(tag, null, contents) : contents
}
const Content = () => nodes.value.map(node => render(node))
</script>

<template>
  <div class="markdown min-w-0 overflow-x-auto text-sm wrap-anywhere">
    <Content />
  </div>
</template>

<style scoped>
.markdown :deep(p + p), .markdown :deep(pre), .markdown :deep(blockquote) { margin-top: 0.5em; }
.markdown :deep(blockquote) { padding-inline-start: 0.7em; border-inline-start: 2px solid var(--ui-border); color: var(--ui-text-muted); }
.markdown :deep(code) { font-size: .9em; background: var(--ui-bg-elevated); }
.markdown :deep(pre) { overflow-x: auto; padding: .5em; border-radius: 6px; background: var(--ui-bg-elevated); }
.markdown :deep(ul) { padding-inline-start: 1.4em; list-style: disc; }
.markdown :deep(ol) { padding-inline-start: 1.4em; list-style: decimal; }
.markdown :deep(td), .markdown :deep(th) { padding: 2px 5px; border: 1px solid var(--ui-border); }
</style>
