<script setup lang="ts">
// Settings (UI-POLISH Phase 3): a list of sections on the left, one section at a time on the
// right. Search looks through every setting's name and description and lands on the row.
import type { Component } from 'vue'
import type { Tab } from '~/composables/useTabs'
import type { SettingsSection } from '~/composables/useUi'
import AccountsSection from '~/components/settings/AccountsSection.vue'
import AboutSection from '~/components/settings/AboutSection.vue'
import AppearanceSection from '~/components/settings/AppearanceSection.vue'
import McpSection from '~/components/settings/McpSection.vue'
import MemorySection from '~/components/settings/MemorySection.vue'
import ModelsSection from '~/components/settings/ModelsSection.vue'
import NotificationsSection from '~/components/settings/NotificationsSection.vue'
import ComputerSection from '~/components/settings/ComputerSection.vue'
import OmpSection from '~/components/settings/OmpSection.vue'
import PluginsSection from '~/components/settings/PluginsSection.vue'
import ProjectsSection from '~/components/settings/ProjectsSection.vue'
import StorageSection from '~/components/settings/StorageSection.vue'
import ShortcutsSection from '~/components/settings/ShortcutsSection.vue'
import ModesSettings from '~/components/ModesSettings.vue'
import { KNOWN_ROLES } from '~/utils/omp/config'
import { shortcutGroups } from '~/utils/shortcuts'

const { tab } = defineProps<{ tab: Tab }>()
const ui = useUi()
const ws = useWorkspaces()

const SECTIONS: { id: SettingsSection, label: string, icon: string, component: Component }[] = [
  { id: 'appearance', label: 'Appearance', icon: 'i-lucide-palette', component: AppearanceSection },
  { id: 'notifications', label: 'Notifications', icon: 'i-lucide-bell', component: NotificationsSection },
  { id: 'modes', label: 'Modes', icon: 'i-lucide-sparkles', component: ModesSettings },
  { id: 'projects', label: 'Projects', icon: 'i-lucide-folder', component: ProjectsSection },
  { id: 'accounts', label: 'Accounts', icon: 'i-lucide-key-round', component: AccountsSection },
  { id: 'models', label: 'Models', icon: 'i-lucide-cpu', component: ModelsSection },
  { id: 'computer', label: 'Computer use', icon: 'i-lucide-mouse-pointer-2', component: ComputerSection },
  { id: 'memory', label: 'Memory', icon: 'i-lucide-brain-circuit', component: MemorySection },
  { id: 'storage', label: 'Storage', icon: 'i-lucide-hard-drive', component: StorageSection },
  { id: 'mcp', label: 'MCP servers', icon: 'i-lucide-plug', component: McpSection },
  { id: 'plugins', label: 'Plugins', icon: 'i-lucide-package', component: PluginsSection },
  { id: 'omp', label: 'omp settings', icon: 'i-lucide-sliders-horizontal', component: OmpSection },
  { id: 'shortcuts', label: 'Shortcuts', icon: 'i-lucide-keyboard', component: ShortcutsSection },
  { id: 'about', label: 'About', icon: 'i-lucide-info', component: AboutSection },
]
const devEntries: Entry[] = []
if (import.meta.dev) {
  const label = 'Material playground'
  SECTIONS.push({
    id: 'materials', label, icon: 'i-lucide-grid-3x3',
    component: defineAsyncComponent(() => import('~/components/settings/MaterialPlayground.vue')),
  })
  devEntries.push({ section: 'materials', row: '', label, words: 'digitization dither bayer noise halftone atkinson diffusion pattern' })
}
const { settings } = useSettings()
const current = computed(() => SECTIONS.find(s => s.id === ui.settingsSection.value) ?? SECTIONS[0]!)

/** What search looks through: each setting's name and the words someone might type for it. */
interface Entry { section: SettingsSection, row: string, label: string, words: string }
const INDEX = computed<Entry[]>(() => [
  { section: 'appearance', row: 'layout', label: 'Layout', words: 'preset minimal clean default digitization technical decoration density dither pixels' },
  { section: 'appearance', row: 'mode', label: 'Day or night', words: 'theme dark light system mode night day' },
  { section: 'appearance', row: 'palettes', label: 'Palettes', words: 'palette colour color theme catppuccin latte frappe macchiato mocha import export custom dark light code' },
  { section: 'appearance', row: 'accent', label: 'Accent', words: 'colour color highlight' },
  { section: 'appearance', row: 'fold-tools', label: 'Tool calls', words: 'fold collapse expand diff output preview transcript' },
  { section: 'appearance', row: 'fold-thinking', label: 'Thinking', words: 'fold collapse expand reasoning thought lines one few all transcript' },
  { section: 'appearance', row: 'fold-work', label: 'Fold work', words: 'fold collapse run steps working worked transcript' },
  { section: 'appearance', row: 'work-shape', label: 'While omp works', words: 'working segments thoughts steps run live transcript' },
  { section: 'appearance', row: 'work-rail', label: 'Rail', words: 'rail line dots timeline thoughts run transcript' },
  { section: 'appearance', row: 'artifacts-make', label: 'Artifacts on request', words: 'artifact page document stage instruction system prompt ask make file' },
  { section: 'appearance', row: 'sidebar-projects', label: 'Recent projects', words: 'sidebar projects count how many recent home' },
  { section: 'appearance', row: 'composer-markdown', label: 'Format Markdown as you type', words: 'composer prompt markdown bold italic code list heading quote link format editor rich plain text chips' },
  { section: 'appearance', row: 'composer-suggest', label: 'Suggest my next message', words: 'composer suggestion prediction tab autocomplete placeholder next prompt' },
  { section: 'appearance', row: 'composer-recap', label: 'Recap after a pause', words: 'recap summary idle pause away where things stand' },
  { section: 'appearance', row: 'browser-live', label: 'Show omp\'s browser live', words: 'browser page picture in picture pip live tern web view' },
  { section: 'computer', row: 'computer-enabled', label: 'Computer use in new sessions', words: 'computer use desktop control screen click type mouse keyboard' },
  { section: 'computer', row: 'computer-takeover', label: 'Bringing a window forward', words: 'computer takeover foreground focus pointer keyboard background' },
  { section: 'computer', row: 'computer-display', label: 'Screen', words: 'computer display monitor screenshot' },
  { section: 'computer', row: 'computer-screen', label: 'Screen Recording', words: 'computer permission privacy screen recording capture macos' },
  { section: 'computer', row: 'computer-accessibility', label: 'Accessibility', words: 'computer permission privacy accessibility input macos' },
  { section: 'notifications', row: 'in-app', label: 'In ompi', words: 'notify notice toast in-app bell' },
  { section: 'notifications', row: 'system', label: 'System notifications', words: 'notify alert background os' },
  { section: 'notifications', row: 'needs-input', label: 'When a session needs your answer', words: 'notify alert question approval' },
  { section: 'notifications', row: 'finished', label: 'When a session finishes its turn', words: 'notify alert done' },
  { section: 'modes', row: '', label: 'Modes', words: 'instructions system prompt custom mode build plan' },
  { section: 'projects', row: '', label: 'Projects', words: 'workspace folder access scope model rules always allow' },
  ...ws.workspaces.value.map(w => ({ section: 'projects' as const, row: `project-${w.id}`, label: w.name, words: `project ${w.path} ${w.prefs.extraDirs.join(' ')}` })),
  { section: 'accounts', row: '', label: 'Accounts', words: 'sign in log in login logout sign out provider api key credentials subscription anthropic claude openai codex gemini' },
  { section: 'models', row: 'default-thinking', label: 'Default thinking', words: 'model reasoning effort level minimal low medium high xhigh max auto' },
  ...KNOWN_ROLES.map(r => ({ section: 'models' as const, row: `role-${r.role}`, label: `Model for ${r.role}`, words: `role model ${r.description}` })),
  { section: 'models', row: 'model-presets', label: 'Model presets', words: 'preset modelpreset roles save apply' },
  { section: 'mcp', row: '', label: 'MCP servers', words: 'mcp server tools add remove test stdio http sse command url headers env mcp.json' },
  { section: 'plugins', row: '', label: 'Plugins', words: 'plugin plugins package npm extension skill enable disable features settings config upgrade remove uninstall doctor check' },
  { section: 'memory', row: 'memory-on', label: 'Remember across sessions', words: 'memory remember recall retain mnemopi learn past sessions' },
  { section: 'memory', row: 'memory-recall', label: 'Recall at the start of a session', words: 'memory recall first turn autorecall' },
  { section: 'memory', row: 'memory-retain', label: 'Keep finished turns', words: 'memory retain transcript autoretain keep' },
  { section: 'memory', row: 'memory-scope', label: 'Across projects', words: 'memory scoping project global bank' },
  { section: 'memory', row: 'memory-meaning', label: 'Recall by meaning', words: 'memory embeddings semantic download fastembed' },
  { section: 'memory', row: 'memory-kind', label: 'Other ways to remember', words: 'memory backend sharpshooter decisions local summaries hindsight server' },
  { section: 'storage', row: 'storage-sessions', label: 'Sessions', words: 'storage disk space size sessions files' },
  { section: 'storage', row: 'storage-archive', label: 'Archived sessions', words: 'storage archive old hidden compressed' },
  { section: 'storage', row: 'storage-clean', label: 'Clean up now', words: 'storage gc garbage clean delete free space blobs' },
  { section: 'storage', row: 'storage-archive-old', label: 'Archive old sessions', words: 'storage gc archive days retain keep newest' },
  { section: 'omp', row: 'compaction-enabled', label: 'Compact automatically', words: 'omp compaction context summarise summarize auto' },
  { section: 'omp', row: 'compaction-threshold', label: 'Compact at', words: 'omp compaction threshold percent context window summarise summarize' },
  { section: 'omp', row: 'compaction-idle', label: 'Compact while idle', words: 'omp compaction context idle' },
  { section: 'omp', row: 'compaction-mid-turn', label: 'Compact mid-turn', words: 'omp compaction context tool loop' },
  { section: 'omp', row: 'omp-all', label: 'All omp settings', words: 'omp config advanced every key' },
  ...shortcutGroups().flatMap(g => g.items.map(s => ({ section: 'shortcuts' as const, row: `shortcut-${s.id}`, label: s.label, words: `shortcut key ${s.keys.join(' ')}` }))),
  { section: 'about', row: 'ompi-version', label: 'Check for updates', words: 'ompi update version install upgrade' },
  { section: 'about', row: 'update-channel', label: 'Update channel', words: 'updates release stable beta alpha prerelease' },
  { section: 'about', row: 'omp-binary', label: 'omp to run', words: 'binary path bun homebrew npm install which version OMPI_OMP_PATH' },
  { section: 'about', row: 'omp-version', label: 'omp version', words: 'about update' },
  { section: 'about', row: 'omp-data', label: 'Data folder', words: 'agent sessions store' },
  { section: 'about', row: 'ompi-log', label: 'Log', words: 'log logs error crash report details diagnostics bug' },
  ...devEntries,
])
const query = ref('')
const results = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return []
  return INDEX.value.filter(e => `${e.label} ${e.words}`.toLowerCase().includes(q)).slice(0, 30)
})

const content = useTemplateRef<HTMLElement>('content')
async function go(section: SettingsSection, row?: string) {
  ui.settingsSection.value = section
  query.value = ''
  await nextTick()
  if (!row) return content.value?.scrollTo({ top: 0 })
  const el = document.getElementById(`setting-${row}`)
  if (!el) return
  el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  el.classList.remove('flash')
  void el.offsetWidth
  el.classList.add('flash')
}
watch(() => ui.settingsSection.value, () => content.value?.scrollTo({ top: 0 }))
</script>

<template>
  <UDashboardPanel
    :id="`settings-${tab.id}`"
    class="min-h-0"
    :ui="{ root: 'min-h-0', body: 'p-0 sm:p-0 overflow-hidden' }"
  >
    <template #body>
      <div class="@container flex h-full min-h-0 w-full">
        <div class="flex min-h-0 w-full flex-col @2xl:flex-row">
          <nav
            aria-label="Settings sections"
            class="flex shrink-0 flex-col gap-3 px-4 pt-[calc(var(--ui-header-height)+16px)] @2xl:w-56 @2xl:ps-6"
          >
            <UInput
              v-model="query"
              icon="i-lucide-search"
              placeholder="Search settings"
              size="sm"
              @keydown.enter="results[0] && go(results[0].section, results[0].row || undefined)"
              @keydown.esc="query = ''"
            />
            <ul
              v-if="query"
              class="flex flex-col gap-0.5"
            >
              <li v-if="!results.length">
                <p class="px-2 py-1 text-sm text-dimmed">
                  Nothing matches.
                </p>
              </li>
              <li
                v-for="r in results"
                :key="`${r.section}:${r.row}:${r.label}`"
              >
                <button
                  type="button"
                  class="navi"
                  @click="go(r.section, r.row || undefined)"
                >
                  <span class="truncate">{{ r.label }}</span>
                  <small
                    v-if="r.row"
                    class="ms-auto shrink-0 text-dimmed"
                  >{{ SECTIONS.find(s => s.id === r.section)?.label }}</small>
                </button>
              </li>
            </ul>
            <ul
              v-else
              class="flex gap-0.5 overflow-x-auto [scrollbar-width:none] @2xl:flex-col @2xl:overflow-y-auto [&::-webkit-scrollbar]:hidden"
            >
              <li
                v-for="s in SECTIONS"
                :key="s.id"
              >
                <button
                  type="button"
                  class="navi"
                  :class="{ on: s.id === current.id }"
                  :aria-current="s.id === current.id ? 'page' : undefined"
                  @click="go(s.id)"
                >
                  <UIcon
                    :name="s.icon"
                    class="size-4 shrink-0"
                  />
                  {{ s.label }}
                </button>
              </li>
            </ul>
          </nav>

          <div
            ref="content"
            v-fade-edges
            class="min-h-0 min-w-0 flex-1 overflow-y-auto"
          >
            <div class="mx-auto w-full max-w-2xl px-6 pt-6 pb-16 @2xl:pt-[calc(var(--ui-header-height)+16px)]">
              <Transition
                name="view"
                :css="settings.appearance.layout !== 'digitization'"
                mode="out-in"
              >
                <component
                  :is="current.component"
                  :key="current.id"
                />
              </Transition>
            </div>
          </div>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>

<style scoped>
.navi {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 6px 10px;
  font-size: 14px;
  white-space: nowrap;
  text-align: left;
  color: var(--ui-text-muted);
  border-radius: 7px;
  transition: background-color .15s ease-out, color .15s ease-out;
}
.navi:hover { background: var(--ui-bg-elevated); color: var(--ui-text-highlighted); }
.navi.on { background: var(--ui-bg-accented); color: var(--ui-text-highlighted); }
.navi:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
</style>
