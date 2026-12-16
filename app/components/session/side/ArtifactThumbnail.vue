<script setup lang="ts">
// Each tile tracks its own entry. A slow preview arriving doesn't redraw the entire catalog.
import { KIND_ICON, kindOf } from '~/utils/omp/artifacts'
import type { ArtifactContent } from '~/utils/omp/host'
import { readTable } from '~/utils/omp/table'

const props = defineProps<{ name: string, previews: ReadonlyMap<string, ArtifactContent | undefined> }>()
const preview = computed<{ src?: string, rows?: string[][], text?: string } | undefined>(() => {
  const c = props.previews.get(props.name)
  if (c?.kind === 'image') return { src: `data:${c.mime};base64,${c.base64}` }
  if (c?.kind !== 'text') return
  const kind = kindOf(props.name)
  // An SVG as an image: its scripts never run.
  if (kind === 'image') return c.truncated ? undefined : { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(c.text)}` }
  // Cut short, the text ends mid-line: that line is left out.
  const cut = c.text.lastIndexOf('\n')
  const text = c.truncated && cut > 0 ? c.text.slice(0, cut) : c.text
  if (kind === 'table') return { rows: readTable(text, /\.tsv$/i.test(props.name) ? '\t' : ',').rows.slice(0, 5).map(r => r.slice(0, 4)) }
  return { text: text.split('\n', 9).join('\n') }
})
</script>

<template>
  <span
    class="preview"
    aria-hidden="true"
  >
    <img
      v-if="preview?.src"
      :src="preview.src"
      alt=""
    >
    <span
      v-else-if="preview?.rows"
      class="rows"
    >
      <span
        v-for="(r, i) in preview.rows"
        :key="i"
      >
        <span
          v-for="(c, j) in r"
          :key="j"
        >{{ c }}</span>
      </span>
    </span>
    <span
      v-else-if="preview?.text !== undefined"
      class="lines"
    >{{ preview.text }}</span>
    <UIcon
      v-else-if="previews.has(name)"
      :name="KIND_ICON[kindOf(name)]"
      class="size-7 text-dimmed"
    />
  </span>
</template>

<style scoped>
.preview { display: grid; place-items: center; height: 96px; overflow: hidden; background: var(--ui-bg-elevated); border-bottom: 1px solid var(--ui-border); }
.preview img { width: 100%; height: 100%; object-fit: cover; }
/* The start of a text or a table, small, fading out where the tile cuts it. */
.lines, .rows { place-self: stretch; padding: 8px 10px; overflow: hidden; font-size: 9px; line-height: 1.5; color: var(--ui-text-muted); -webkit-mask-image: linear-gradient(#000 65%, transparent); mask-image: linear-gradient(#000 65%, transparent); }
.lines { white-space: pre; }
.rows { display: flex; flex-direction: column; }
.rows > span { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 6px; padding: 1px 0; border-bottom: 1px solid var(--ui-border); }
.rows > span > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rows > span:first-child { font-weight: 600; color: var(--ui-text); }
</style>
