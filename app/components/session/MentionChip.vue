<script setup lang="ts">
// A file or folder a sent message mentions, in its place in the bubble (plans/W15-mentions.md
// §3.2): the name, and what omp did with it. Its menu reveals it or copies the path.
import { MENTION_CHIPS } from '~/composables/useSessionHere'
import { copyItem, revealItem, vMenu } from '~/utils/menus'
import { vLook } from '~/utils/looks'
import { baseName, isAbsolute, join } from '~/utils/paths'
import { LazyFilePreview } from '#components'

const props = defineProps<{ path: string }>()
const chipFor = inject(MENTION_CHIPS, () => undefined)
const session = useSessionHere()
const chip = computed(() => chipFor(props.path))
const name = computed(() => baseName(props.path))
/** omp resolves a mention against the session's folder. */
const absolute = computed(() => (isAbsolute(props.path) || !session ? props.path : join(session.target.cwd, props.path)))
/** Another of the project's folders, named before the file (plans/W66 §3.3). */
const folder = computed(() => {
  const p = placeFor(session, absolute.value)
  return p?.folder && p.rest ? p.folder : undefined
})
/** What omp did with it goes in the card; a folder has none. */
const look = computed(() => (session && !chip.value?.folder ? { kind: 'file' as const, session, path: absolute.value, note: chip.value?.title } : undefined))
const overlay = useOverlay()
// As it is now, which may not be what omp read then.
const open = () => session && void overlay.create(LazyFilePreview, { destroyOnClose: true }).open({ session, path: props.path })
</script>

<template>
  <button
    v-look="look"
    v-menu="() => [[{ label: 'Open', icon: 'i-lucide-eye', onSelect: open }, revealItem(absolute), copyItem('Copy path', path)]]"
    type="button"
    class="mention"
    :class="{ warn: chip?.warn }"
    :title="look ? undefined : `${path}: ${chip?.title ?? chip?.note ?? ''}`"
    aria-haspopup="dialog"
    @click="open"
  >
    <UIcon
      :name="chip?.folder ? 'i-lucide-folder' : 'i-lucide-file'"
      class="icon"
    /><span
      v-if="folder"
      class="where"
    >{{ folder }} ›</span>{{ name }}<span
      v-if="chip"
      class="note"
    >{{ chip.note }}</span>
  </button>
</template>

<style scoped>
.mention { display: inline-flex; align-items: baseline; gap: 4px; max-width: 100%; padding: 0 6px; border-radius: 6px; background: var(--ui-bg-accented); font-family: var(--font-mono); font-size: .88em; white-space: nowrap; vertical-align: baseline; }
.mention:hover { color: var(--ui-text-highlighted); }
.mention:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: 1px; }
.icon { flex: none; align-self: center; width: 1em; height: 1em; color: var(--ui-text-dimmed); }
.note { font-family: var(--font-sans); font-size: .9em; color: var(--ui-text-dimmed); }
.where { color: var(--ui-text-dimmed); }
.warn .note { color: var(--ui-warning); }
</style>
