<script setup lang="ts">
// A `write` or `edit` of an artifact (plans/ARTIFACTS.md §3.3), shown as a card in place of its
// tool row: title, kind, made or changed, and Open, which puts it on the stage. While a write
// runs or is still being written, the lines so far; the stage shows them as they come. A failed
// call stays a tool row, with its error.
import { copyItem, revealItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import type { ArtifactKind } from '~/utils/omp/artifacts'
import { KIND_LABEL, artifactPath, artifactTargets, kindOf, titleOf } from '~/utils/omp/artifacts'
import { draftTail } from '~/utils/omp/live'
import type { ToolView } from '~/utils/omp/transcript'

const props = defineProps<{ call: ToolView }>()
const created = useArtifactCreated()
const session = useSessionHere()

const ICONS: Record<ArtifactKind, string> = {
  page: 'i-lucide-app-window',
  document: 'i-lucide-file-text',
  image: 'i-lucide-image',
  table: 'i-lucide-table',
  code: 'i-lucide-file-code',
}
const running = computed(() => props.call.status === 'running')
const cards = computed(() => artifactTargets(props.call).map((name) => {
  const kind = kindOf(name)
  return { name, title: titleOf(name), kind: KIND_LABEL[kind], icon: ICONS[kind] }
}))
const state = (name: string) => {
  if (!running.value) return created(name, props.call.id) ? 'Created' : 'Updated'
  // While the model writes it, the content is in the draft; once it runs, in the arguments.
  const c = props.call
  const lines = c.draft === undefined ? (typeof c.args.content === 'string' ? c.args.content.split('\n').length : undefined) : draftTail(c.draft, 'content', 0)?.lines
  if (c.name !== 'write' || lines === undefined) return 'Updating…'
  return `Writing… ${lines.toLocaleString()} ${lines === 1 ? 'line' : 'lines'}`
}
/** The right-click menu: Open, and the file itself once the session has one. */
function menuOf(name: string): MenuItems {
  const file = session?.sessionFile.value
  const path = file && artifactPath(file, name)
  return [
    [{ label: 'Open', icon: 'i-lucide-panel-right-open', onSelect: () => openView('artifact', name) }],
    ...(path ? [[revealItem(path), copyItem('Copy path', path)]] : []),
  ]
}
</script>

<template>
  <div
    v-for="c in cards"
    :key="c.name"
    v-menu="() => menuOf(c.name)"
    class="art-card"
  >
    <UIcon
      :name="c.icon"
      class="size-5 shrink-0 text-muted"
    />
    <div class="min-w-0 flex-1">
      <div class="truncate font-medium text-highlighted">
        {{ c.title }}
      </div>
      <div class="flex items-center gap-1.5 text-xs text-muted">
        <i
          v-if="running"
          class="spin"
          aria-hidden="true"
        />
        <span>{{ c.kind }} · {{ state(c.name) }}</span>
      </div>
    </div>
    <UButton
      label="Open"
      size="sm"
      color="neutral"
      variant="soft"
      @click="openView('artifact', c.name)"
    />
  </div>
</template>

<style scoped>
.art-card {
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: 420px;
  margin: 4px 0;
  padding: 10px 10px 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-bg-elevated);
  font-size: 13.5px;
}
</style>
