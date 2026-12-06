<script setup lang="ts">
// A `write` or `edit` of an artifact (plans/ARTIFACTS.md §3.3), shown as a card in place of its
// tool row: title, kind, made or changed, and Open, which puts it on the stage. While a write
// runs, the lines written so far. A failed call stays a tool row, with its error.
import type { ArtifactKind } from '~/utils/omp/artifacts'
import { KIND_LABEL, artifactTargets, kindOf, titleOf } from '~/utils/omp/artifacts'
import type { ToolView } from '~/utils/omp/transcript'

const props = defineProps<{ call: ToolView }>()
const created = useArtifactCreated()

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
  const text = props.call.args.content
  if (props.call.name !== 'write' || typeof text !== 'string') return 'Updating…'
  const lines = text.split('\n').length
  return `Writing… ${lines} ${lines === 1 ? 'line' : 'lines'}`
}
</script>

<template>
  <div
    v-for="c in cards"
    :key="c.name"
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
      :disabled="running"
      @click="showArtifact(c.name)"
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
