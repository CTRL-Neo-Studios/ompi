<script setup lang="ts">
// One file's change in the Git view (plans/W10-git.md §3.1–3.2): git's diff as numbered lines
// per hunk, coloured like the conversation's edit rows, each hunk with what can be done to it; a
// picture's two versions; or why there is nothing to draw.
import type { GitDiff, HunkAction } from '~/utils/omp/git'
import { parseUnifiedDiff } from '~/utils/omp/git'
import { copyItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'

/** `mark`: lines of the new file to pick out and scroll to (a review's finding, plans/W17 §3.3). */
const props = defineProps<{ diff: GitDiff, actions?: readonly HunkAction[], busy?: boolean, mark?: [number, number] }>()
const emit = defineEmits<{ hunk: [action: HunkAction, index: number, changed: number] }>()
const ACTION: Record<HunkAction, { label: string, icon: string }> = {
  stage: { label: 'Stage this hunk', icon: 'i-lucide-plus' },
  unstage: { label: 'Unstage this hunk', icon: 'i-lucide-minus' },
  discard: { label: 'Throw away this hunk…', icon: 'i-lucide-undo-2' },
}

/** Lines drawn at most; a longer diff says how many more there are. */
// ponytail: a cap, not virtual scrolling; one file's diff rarely runs past it.
const MAX_LINES = 2000

const hunks = computed(() => {
  if (props.diff.kind !== 'text') return []
  let left = MAX_LINES
  return parseUnifiedDiff(props.diff.diff).flatMap((h) => {
    if (left <= 0) return []
    const lines = h.lines.slice(0, left)
    left -= lines.length
    return [{ ...h, lines }]
  })
})
const total = computed(() => (props.diff.kind === 'text' ? parseUnifiedDiff(props.diff.diff).reduce((n, h) => n + h.lines.length, 0) : 0))
const MARKER = /^(<{7}|={7}|>{7}|\|{7})( |$)/
const marks = (n: number | undefined) => n !== undefined && !!props.mark && n >= props.mark[0] && n <= props.mark[1]
const root = useTemplateRef<HTMLElement>('root')
watch([() => props.diff, () => props.mark], () => nextTick(() => root.value?.querySelector('.line.mark')?.scrollIntoView({ block: 'center' })), { immediate: true })
type Hunk = (typeof hunks.value)[number]
const changedIn = (h: Hunk) => h.lines.filter(l => l.kind === 'add' || l.kind === 'del').length
const hunkMenu = (h: Hunk, i: number): MenuItems => [
  (props.actions ?? []).map(a => ({ ...ACTION[a], disabled: props.busy, onSelect: () => emit('hunk', a, i, changedIn(h)) })),
  [copyItem('Copy this hunk', [h.header, ...h.lines.map(l => `${{ add: '+', del: '-', ctx: ' ', note: '\\ ' }[l.kind]}${l.text}`)].join('\n'))],
]
</script>

<template>
  <div
    ref="root"
    class="gd"
  >
    <template v-if="diff.kind === 'text'">
      <p
        v-if="!hunks.length"
        class="side-note px-3 py-2"
      >
        No change in the text (only its mode or name).
      </p>
      <section
        v-for="(h, i) in hunks"
        :key="i"
        v-menu="() => hunkMenu(h, i)"
      >
        <div class="hunk">
          <span class="min-w-0 truncate">{{ h.header }}</span>
          <UButton
            v-for="a in actions"
            :key="a"
            :icon="ACTION[a].icon"
            :aria-label="ACTION[a].label"
            :title="ACTION[a].label"
            :disabled="busy"
            size="xs"
            variant="ghost"
            color="neutral"
            class="shrink-0 font-sans first-of-type:ms-auto"
            @click="emit('hunk', a, i, changedIn(h))"
          />
        </div>
        <div
          v-for="(l, j) in h.lines"
          :key="j"
          class="line"
          :class="[l.kind, { mark: marks(l.new) }]"
        >
          <span class="n">{{ l.old }}</span><span class="n">{{ l.new }}</span><span class="t">{{ l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' ' }}{{ l.text }}</span>
        </div>
      </section>
      <p
        v-if="total > MAX_LINES"
        class="side-note px-3 py-2"
      >
        {{ total - MAX_LINES }} more lines not shown.
      </p>
    </template>
    <div
      v-else-if="diff.kind === 'image'"
      class="pics"
    >
      <figure v-if="diff.old">
        <figcaption class="side-note">
          Before
        </figcaption>
        <img
          :src="diff.old"
          alt="The picture before the change"
        >
      </figure>
      <figure v-if="diff.new">
        <figcaption class="side-note">
          {{ diff.old ? 'After' : 'New' }}
        </figcaption>
        <img
          :src="diff.new"
          alt="The picture after the change"
        >
      </figure>
      <p
        v-if="!diff.old && !diff.new"
        class="side-note"
      >
        A picture, too large to show here.
      </p>
    </div>
    <p
      v-else-if="diff.kind === 'binary'"
      class="side-note px-3 py-2"
    >
      A binary file, changed.
    </p>
    <template v-else-if="diff.kind === 'conflict'">
      <p class="side-note px-3 pt-2 pb-1">
        Both sides changed these lines. Resolve them in your editor, or ask omp, then stage the file.
      </p>
      <div
        v-for="(l, j) in diff.text.split(/\r?\n/)"
        :key="j"
        class="line"
        :class="{ marker: MARKER.test(l) }"
      >
        <span class="n">{{ j + 1 }}</span><span class="t">{{ l }}</span>
      </div>
    </template>
    <p
      v-else
      class="side-note px-3 py-2"
    >
      Too large to show here ({{ (diff.bytes / 2 ** 20).toFixed(1) }} MB).
    </p>
  </div>
</template>

<style scoped>
.gd { overflow: auto; border-radius: 8px; background: var(--ui-bg-elevated); font-family: var(--font-mono); font-size: 12px; line-height: 1.6; }
.hunk { position: sticky; left: 0; display: flex; align-items: center; gap: 2px; padding: 2px 6px 0 12px; color: var(--ui-text-dimmed); }
.line { display: flex; min-width: max-content; white-space: pre; }
.line .n { flex: none; width: 3.2em; padding-right: .6em; text-align: right; color: var(--ui-text-dimmed); user-select: none; }
.line .t { padding: 0 12px 0 4px; color: var(--ui-text-muted); }
.line.add { background: color-mix(in oklab, var(--ui-success) 12%, transparent); }
.line.add .t { color: var(--ui-success); }
.line.del { background: color-mix(in oklab, var(--ui-error) 12%, transparent); }
.line.del .t { color: var(--ui-error); }
.line.note .t { color: var(--ui-text-dimmed); font-style: italic; }
.line.marker { background: color-mix(in oklab, var(--ui-warning) 16%, transparent); }
.line.marker .t { color: var(--ui-warning); }
.pics { display: flex; flex-wrap: wrap; gap: 12px; padding: 10px 12px; font-family: var(--font-sans); }
.pics img { max-width: 100%; max-height: 14rem; border-radius: 6px; border: 1px solid var(--ui-border); background: repeating-conic-gradient(var(--ui-bg-accented) 0 25%, transparent 0 50%) 0 0 / 12px 12px; }
.line.mark { box-shadow: inset 3px 0 0 var(--ui-warning); }
</style>
