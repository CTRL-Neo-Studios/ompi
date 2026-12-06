<script setup lang="ts">
// The right sidebar for one session (UI-OVERHAUL §7): Overview, Artifacts, Tree and Browser, on
// the ground beside the panel. `showSideTab` opens a section; with an entry it picks out that turn
// in the tree. Usage is its own dialog (`UsageDialog.vue`). An artifact opened from the Artifacts
// tab, a card in the chat or by itself (`showArtifact`) takes the whole sidebar, which the shell
// widens into a stage (`staged`, kept by app.vue).
import type { Session } from '~/composables/useSession'
import { sideTabHandled } from '~/composables/useUi'
import type { SideTab, StagedArtifact } from '~/composables/useUi'

const props = defineProps<{ session: Session, staged?: StagedArtifact }>()
const emit = defineEmits<{ reveal: [entryId: string], stage: [artifact: StagedArtifact | undefined] }>()
const ui = useUi()
const tabs = useTabs()

const TABS: { value: SideTab, label: string }[] = [
  { value: 'overview', label: 'Overview' },
  { value: 'artifacts', label: 'Artifacts' },
  { value: 'tree', label: 'Tree' },
  { value: 'browser', label: 'Browser' },
]
const tab = ref<SideTab>('overview')
const pick = ref<{ entryId: string, seq: number }>()

// Only the session in front follows requests; the others keep their own section. A request can
// come before this panel exists (it mounts when the sidebar first opens), so it is read on mount
// too, once: `sideTabHandled` keeps a later panel from replaying an old one.
watch(() => ui.sideTabRequest.value?.seq, () => {
  const r = ui.sideTabRequest.value
  if (!r || r.seq <= sideTabHandled.seq || tabs.activeSession.value !== props.session) return
  sideTabHandled.seq = r.seq
  tab.value = r.tab
  if (r.entryId) pick.value = { entryId: r.entryId, seq: r.seq }
  const file = props.session.sessionFile.value
  // The session's folder is its file without `.jsonl` (omp's layout).
  if (r.artifact && file) emit('stage', { name: r.artifact, path: `${file.replace(/\.jsonl$/, '')}/local/artifacts/${r.artifact}` })
}, { immediate: true })
</script>

<template>
  <ArtifactStage
    v-if="staged"
    :session="session"
    :name="staged.name"
    :path="staged.path"
    @close="emit('stage', undefined)"
  />
  <div
    v-else
    class="flex h-full min-h-0 flex-col"
  >
    <div
      class="rtabs"
      role="tablist"
      aria-label="Session details"
    >
      <button
        v-for="t in TABS"
        :key="t.value"
        type="button"
        role="tab"
        :aria-selected="tab === t.value"
        @click="tab = t.value"
      >
        {{ t.label }}
      </button>
    </div>

    <div
      v-fade-edges
      class="min-h-0 flex-1 overflow-y-auto pe-3.5 ps-3.5 pb-4"
    >
      <OverviewPanel
        v-if="tab === 'overview'"
        :session="session"
        @reveal="emit('reveal', $event)"
      />
      <ArtifactsPanel
        v-else-if="tab === 'artifacts'"
        :session="session"
        @open="emit('stage', $event)"
      />
      <TreePanel
        v-else-if="tab === 'tree'"
        :session="session"
        :pick="pick"
        @reveal="emit('reveal', $event)"
      />
      <BrowserPanel
        v-else
        :session="session"
        @reveal="emit('reveal', $event)"
      />
    </div>
  </div>
</template>

<style scoped>
.rtabs { display: flex; gap: 2px; padding: 2px 8px 14px; }
.rtabs button { padding: 3px 8px; border-radius: 6px; font-size: 13px; color: var(--ui-text-muted); transition: background-color .15s ease-out, color .15s ease-out; }
.rtabs button:hover { background: var(--ui-bg-elevated); }
.rtabs button[aria-selected="true"] { background: var(--ui-bg-accented); color: var(--ui-text-highlighted); }
.rtabs button:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
</style>
