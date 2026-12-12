<script setup lang="ts">
// Inline code in a reply (`OmpMarkdown`), or maths the visuals plugin marked (`$…$`, `$$…$$`,
// `\(…\)`, `\[…\]`, utils/markdown-visuals.ts): drawn by temml as MathML, which the webview lays
// out itself, loaded on first use. temml leaves out links and HTML unless trusted, and isn't.
// Maths it can't read shows as the LaTeX, in code. A mention in a user's bubble is its chip. An
// artifact's file name or `local://artifacts/` path reads as its title and opens it
// (plans/W19-artifact-fold.md §3.3); the plugin marks any plain file name, the session says
// whether it made one by that name.
import { ProseCode } from '#components'
import MentionChip from '~/components/session/MentionChip.vue'
import LinkChip from '~/components/session/LinkChip.vue'
import { titleOf } from '~/utils/omp/artifacts'
import { copyItem, vMenu } from '~/utils/menus'
import { linkPieces } from '~/utils/omp/mention-kinds'

defineOptions({ inheritAttrs: false })
const props = defineProps<{ math?: string, display?: boolean, mention?: string, artifact?: string, link?: string, keyword?: string }>()
const linkPiece = computed(() => (props.link === undefined ? undefined : linkPieces(props.link).find(p => typeof p !== 'string')))
const known = useArtifactKnown()
const html = ref<string>()
watch(() => [props.math, props.display] as const, async ([latex, display]) => {
  html.value = undefined
  if (latex === undefined) return
  const temml = await import('temml').then(m => m.default)
  if (props.math !== latex) return
  try {
    html.value = temml.renderToString(latex, { displayMode: display, throwOnError: true })
  }
  catch {
    html.value = undefined
  }
}, { immediate: true })
</script>

<template>
  <MentionChip
    v-if="mention !== undefined"
    :path="mention"
  />
  <LinkChip
    v-else-if="linkPiece && typeof linkPiece !== 'string'"
    :piece="linkPiece"
  />
  <span
    v-else-if="keyword !== undefined"
    class="kw"
  >{{ keyword }}</span>
  <!-- temml's MathML, built from untrusted LaTeX without `trust`, so no links or HTML. -->
  <!-- eslint-disable vue/no-v-html -->
  <span
    v-else-if="html"
    v-menu="() => [copyItem('Copy as LaTeX', math!)]"
    class="math"
    :class="{ display }"
    v-html="html"
  />
  <!-- eslint-enable vue/no-v-html -->
  <button
    v-else-if="artifact !== undefined && known(artifact)"
    v-menu="() => [{ label: 'Open', icon: 'i-lucide-panel-right-open', onSelect: () => openView('artifact', artifact) }]"
    type="button"
    class="art-link"
    :title="`Open ${artifact}`"
    @click="openView('artifact', artifact)"
  >
    {{ titleOf(artifact) }}
  </button>
  <ProseCode
    v-else
    v-menu="(el: Element) => [copyItem('Copy', math ?? el.textContent ?? '')]"
    v-bind="$attrs"
  >
    <template v-if="math !== undefined">
      {{ math }}
    </template>
    <slot v-else />
  </ProseCode>
</template>

<style scoped>
.math.display { display: block; margin: .75em 0; overflow-x: auto; }
.kw { background: linear-gradient(90deg, var(--ui-primary), var(--ui-warning)); -webkit-background-clip: text; background-clip: text; color: transparent; font-weight: 600; }
.math :deep(math) { font-size: 1.05em; }
.art-link { font-weight: 500; color: var(--ui-text-highlighted); text-decoration: underline; text-decoration-color: var(--ui-border-accented); text-underline-offset: 3px; }
.art-link:hover { text-decoration-color: currentColor; }
.art-link:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: 2px; border-radius: 3px; }
</style>
