<script setup lang="ts">
// An artifact in the conversation (plans/W19-artifact-fold.md §3): the tile at the end of a reply
// for each artifact it made or changed, and the same tile, with the lines so far, while omp
// writes one. A click puts the artifact on the stage.
import { copyItem, revealItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import { KIND_ICON, artifactPath, kindOf, titleOf } from '~/utils/omp/artifacts'

const props = defineProps<{
  name: string
  /** The line under its title: its kind, and what happened to it. */
  note: string
  running?: boolean
}>()
const session = useSessionHere()

/** The right-click menu: Open, and the file itself once the session has one. */
function menu(): MenuItems {
  const file = session?.sessionFile.value
  const path = file && artifactPath(file, props.name)
  return [
    [{ label: 'Open', icon: 'i-lucide-panel-right-open', onSelect: () => openView('artifact', props.name) }],
    ...(path ? [[revealItem(path), copyItem('Copy path', path)]] : []),
  ]
}
</script>

<template>
  <button
    v-menu="menu"
    type="button"
    class="art-card"
    :title="`Open ${titleOf(name)}`"
    @click="openView('artifact', name)"
  >
    <UIcon
      :name="KIND_ICON[kindOf(name)]"
      class="size-5 shrink-0 text-muted"
    />
    <span class="flex min-w-0 flex-col">
      <span class="truncate font-medium text-highlighted">{{ titleOf(name) }}</span>
      <span class="flex items-center gap-1.5 text-xs text-muted">
        <i
          v-if="running"
          class="spin work-flow"
          aria-hidden="true"
        />
        <span class="truncate">{{ note }}</span>
      </span>
    </span>
  </button>
</template>

<style scoped>
.art-card {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  max-width: 320px;
  padding: 8px 14px 8px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-bg-elevated);
  font-size: 13.5px;
  text-align: left;
  transition: border-color .15s ease-out;
}
.art-card:hover { border-color: var(--ui-border-accented); }
.art-card:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: 2px; }
</style>
