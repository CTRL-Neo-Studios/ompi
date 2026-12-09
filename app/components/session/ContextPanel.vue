<script setup lang="ts">
// The right sidebar for one session (plans/W12-focus.md §3.2): one view at a time, named in its
// header with a menu of the others, on the ground beside the panel. Views open from what they are
// about (`openView`): a part of the live line, a tool row, an artifact card, `/tree`, the palette.
// A view stays mounted once shown, so going back to it doesn't load it again. An artifact opens on
// the stage, the `artifact` view, which has its own header. The shell sizes the sidebar to the view
// shown (app.vue), so each view says which it is. Usage is its own dialog (`UsageDialog.vue`).
import type { DropdownMenuItem } from '@nuxt/ui'
import type { Session } from '~/composables/useSession'
import { viewHandled } from '~/composables/useUi'
import type { SideView, StagedArtifact } from '~/composables/useUi'
import { artifactPath, titleOf } from '~/utils/omp/artifacts'

const props = defineProps<{ session: Session }>()
const emit = defineEmits<{ reveal: [entryId: string], view: [view: SideView] }>()
const ui = useUi()
const tabs = useTabs()

const VIEWS: { value: Exclude<SideView, 'artifact'>, label: string, icon: string }[] = [
  { value: 'overview', label: 'Session', icon: 'i-lucide-activity' },
  { value: 'artifacts', label: 'Artifacts', icon: 'i-lucide-shapes' },
  { value: 'tree', label: 'Tree', icon: 'i-lucide-git-branch' },
  { value: 'browser', label: 'Browser', icon: 'i-lucide-globe' },
  { value: 'loaded', label: 'Loaded', icon: 'i-lucide-layers' },
  { value: 'memory', label: 'Memory', icon: 'i-lucide-brain-circuit' },
  { value: 'git', label: 'Git', icon: 'i-lucide-git-compare' },
]
const view = ref<SideView>('overview')
const staged = ref<StagedArtifact>()
const pick = ref<{ entryId: string, seq: number }>()
/** The file `Show in Git` asked for, by its absolute path, and lines to pick out in its diff. */
const gitPick = ref<{ path: string, lines?: [number, number], seq: number }>()
const visited = reactive(new Set<SideView>())
watch(view, (v) => {
  visited.add(v)
  emit('view', v)
}, { immediate: true })

function open(v: SideView, arg?: string, seq = 0, lines?: [number, number]): void {
  if (v === 'artifact') {
    const file = props.session.sessionFile.value
    if (!arg || !file) return
    staged.value = { name: arg, path: artifactPath(file, arg) }
  }
  if (v === 'tree' && arg) pick.value = { entryId: arg, seq }
  if (v === 'git' && arg) gitPick.value = { path: arg, lines, seq }
  view.value = v
}

// Only the session in front follows requests; the others keep their own view. A request can
// come before this panel exists (it mounts when the sidebar first opens), so it is read on mount
// too, once: `viewHandled` keeps a later panel from replaying an old one.
watch(() => ui.viewRequest.value?.seq, () => {
  const r = ui.viewRequest.value
  if (!r || r.seq <= viewHandled.seq || tabs.activeSession.value !== props.session) return
  viewHandled.seq = r.seq
  open(r.view, r.arg, r.seq, r.lines)
}, { immediate: true })

const current = computed(() => VIEWS.find(v => v.value === view.value) ?? VIEWS[0]!)
const menu = computed((): DropdownMenuItem[][] => [
  VIEWS.map(v => ({ label: v.label, icon: v.icon, type: 'checkbox' as const, checked: view.value === v.value, onSelect: () => open(v.value) })),
  ...(staged.value ? [[{ label: titleOf(staged.value.name), icon: 'i-lucide-panel-right-open', onSelect: () => open('artifact', staged.value!.name) }]] : []),
])

function closeStage(): void {
  staged.value = undefined
  visited.delete('artifact')
  view.value = 'artifacts'
}
</script>

<template>
  <div class="flex h-full min-h-0 flex-col">
    <ArtifactStage
      v-if="staged"
      v-show="view === 'artifact'"
      :key="staged.path"
      class="min-h-0 flex-1"
      :session="session"
      :name="staged.name"
      :path="staged.path"
      @close="closeStage"
    />
    <div
      v-show="view !== 'artifact'"
      class="flex min-h-0 flex-1 flex-col"
    >
      <header class="vhead">
        <UDropdownMenu
          :items="menu"
          :content="{ align: 'start' }"
        >
          <UButton
            :label="current.label"
            :icon="current.icon"
            trailing-icon="i-lucide-chevron-down"
            size="sm"
            color="neutral"
            variant="ghost"
            aria-label="Choose what the panel shows"
          />
        </UDropdownMenu>
        <span class="flex-1" />
        <UButton
          icon="i-lucide-x"
          size="sm"
          color="neutral"
          variant="ghost"
          aria-label="Close the panel"
          title="Close the panel"
          @click="ui.sidePanelOpen.value = false"
        />
      </header>

      <div
        v-if="visited.has('overview')"
        v-show="view === 'overview'"
        v-fade-edges
        class="body"
      >
        <OverviewPanel
          :session="session"
          @reveal="emit('reveal', $event)"
        />
      </div>
      <div
        v-if="visited.has('artifacts')"
        v-show="view === 'artifacts'"
        v-fade-edges
        class="body"
      >
        <ArtifactsPanel
          :session="session"
          @open="open('artifact', $event.name)"
        />
      </div>
      <div
        v-if="visited.has('tree')"
        v-show="view === 'tree'"
        v-fade-edges
        class="body"
      >
        <TreePanel
          :session="session"
          :pick="pick"
          @reveal="emit('reveal', $event)"
        />
      </div>
      <div
        v-if="visited.has('browser')"
        v-show="view === 'browser'"
        v-fade-edges
        class="body"
      >
        <BrowserPanel
          :session="session"
          @reveal="emit('reveal', $event)"
        />
      </div>
      <div
        v-if="visited.has('loaded')"
        v-show="view === 'loaded'"
        v-fade-edges
        class="body"
      >
        <LoadedPanel :session="session" />
      </div>
      <div
        v-if="visited.has('memory')"
        v-show="view === 'memory'"
        v-fade-edges
        class="body"
      >
        <MemoryPanel :session="session" />
      </div>
      <div
        v-if="visited.has('git')"
        v-show="view === 'git'"
        v-fade-edges
        class="body"
      >
        <GitPanel
          :session="session"
          :pick="gitPick"
          @reveal="emit('reveal', $event)"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
/* Inset like the body, so the view menu and the close button sit clear of the window's edge and its
   rounded corner. */
.vhead { display: flex; align-items: center; gap: 4px; padding: 6px 12px 10px 8px; }
.body { min-height: 0; flex: 1; overflow-y: auto; padding: 0 14px 16px; }
</style>
