<script setup lang="ts">
// Inline code in a reply (`OmpMarkdown`), or maths the visuals plugin marked (`$…$`, `$$…$$`,
// `\(…\)`, `\[…\]`, utils/markdown-visuals.ts): drawn by temml as MathML, which the webview lays
// out itself, loaded on first use. temml leaves out links and HTML unless trusted, and isn't.
// Maths it can't read shows as the LaTeX, in code. A mention in a user's bubble is its chip. An
// artifact's file name or `local://artifacts/` path reads as its title and opens it
// (plans/W19-artifact-fold.md §3.3); the plugin marks any plain file name, the session says
// whether it made one by that name. A file or commit it names opens too, and shows on hover
// (plans/W79 §3–§5); with `href` it was written as a link, and looks as one.
import { LazyFilePreview, ProseA, ProseCode } from '#components'
import MentionChip from '~/components/session/MentionChip.vue'
import LinkChip from '~/components/session/LinkChip.vue'
import { artifactAt, titleOf } from '~/utils/omp/artifacts'
import { ARTIFACT_TIME } from '~/composables/useSessionHere'
import { copyItem, revealItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import { vLook } from '~/utils/looks'
import { baseName, isAbsolute, join, parentOf, sameFolder } from '~/utils/paths'
import { linkPieces } from '~/utils/omp/mention-kinds'

defineOptions({ inheritAttrs: false })
const props = defineProps<{ math?: string, display?: boolean, mention?: string, artifact?: string, link?: string, keyword?: string, names?: string, href?: string }>()
const linkPiece = computed(() => (props.link === undefined ? undefined : linkPieces(props.link).find(p => typeof p !== 'string')))
const known = useArtifactKnown()
const session = useSessionHere()
const at = inject(ARTIFACT_TIME, undefined)
const target = computed(() => {
  if (!props.artifact) return
  const name = at && session ? artifactAt(props.artifact, session.artifactMoves.value, at()) : props.artifact
  return known(name) ? name : undefined
})
const links = useFileLinks()
const named = computed(() => (props.names === undefined ? undefined : links?.(props.names)))
const overlay = useOverlay()
function open(e?: Event): void {
  const n = named.value
  // Dragging over the name selects it.
  if (!n || !session || (e?.type === 'click' && document.getSelection()?.isCollapsed === false)) return
  if (n.kind === 'commit') return openCommit(n.sha)
  void overlay.create(LazyFilePreview, { destroyOnClose: true }).open({ session, path: n.path, line: n.from, lineTo: n.to })
}
function nameMenu(): MenuItems {
  const n = named.value!
  if (n.kind === 'commit') return [{ label: 'Show commit', icon: 'i-lucide-git-commit-horizontal', onSelect: () => openCommit(n.sha) }, copyItem('Copy hash', n.sha)]
  const { path } = n
  const changed = session?.caps.value.git && session.changes.value.some(c => sameFolder(isAbsolute(c.path) ? c.path : join(session.target.cwd, c.path)) === sameFolder(path))
  return [
    { label: 'Open', icon: 'i-lucide-eye', onSelect: () => open() },
    ...(changed ? [{ label: 'Show in Git', icon: 'i-lucide-git-compare', onSelect: () => void showFileInGit(session, path).catch(() => openView('git', path)) }] : []),
    revealItem(path),
    copyItem('Copy path', path),
  ]
}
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
    v-else-if="target"
    v-menu="() => artifactOpenItems(target!)"
    type="button"
    class="art-link"
    :title="`Open ${target}`"
    @click="openView('artifact', target)"
  >
    {{ parentOf(target) ? `${parentOf(target)} › ${titleOf(target)}` : titleOf(target) }}
  </button>
  <!-- Not a button: WebKit leaves a button's words out of a selection. -->
  <a
    v-else-if="named && session"
    v-menu="nameMenu"
    v-look="{ ...named, session }"
    role="link"
    tabindex="0"
    class="name-link"
    :aria-label="named.kind === 'file' ? `Open ${baseName(named.path)}${named.from ? `, line ${named.from}` : ''}` : undefined"
    @click="open"
    @keydown.enter="open"
  ><slot v-if="href" /><ProseCode
    v-else
    v-bind="$attrs"
  ><slot /></ProseCode></a>
  <template v-else-if="href">
    <slot v-if="links" />
    <ProseA
      v-else
      :href="href"
    >
      <slot />
    </ProseA>
  </template>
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
.name-link { cursor: pointer; text-decoration: underline; text-decoration-color: var(--ui-border-accented); text-underline-offset: 3px; }
/* Code is a box of its own, which a line under its parent doesn't reach. */
.name-link :deep(code) { text-decoration: inherit; text-underline-offset: inherit; }
:is(.art-link, .name-link):hover { text-decoration-color: currentColor; }
:is(.art-link, .name-link):focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: 2px; border-radius: 3px; }
</style>
