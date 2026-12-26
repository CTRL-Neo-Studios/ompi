<script setup lang="ts">
// Search temporarily covers the current page, so clearing it preserves edits and scroll.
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
import { matchWords, searchTerms } from '~/utils/search'
import { ATTACHMENT_INCLUDE, ATTACHMENT_LIMITS, ATTACHMENT_OVERFLOW, LAYOUTS, MODES, THOUGHT_LINES, TOOL_FOLDS, UPDATE_CHANNELS, WORKING } from '~/utils/settings'

const { tab } = defineProps<{ tab: Tab }>()
const ui = useUi()
const ws = useWorkspaces()

const tabs = useTabs()
const returnLabel = computed(() => tabs.recent.value[1]?.kind === 'session' ? 'Back to session' : 'Back to Home')
const modes = useModes()
const palettes = usePalettes()
const { settings } = useSettings()

interface Section { id: SettingsSection, label: string, icon: string, component: Component, words?: string }
const groups: { label: string, items: Section[] }[] = [
  { label: 'Personal', items: [
    { id: 'appearance', label: 'Appearance', icon: 'i-lucide-palette', component: AppearanceSection },
    { id: 'notifications', label: 'Notifications', icon: 'i-lucide-bell', component: NotificationsSection },
    { id: 'shortcuts', label: 'Shortcuts', icon: 'i-lucide-keyboard', component: ShortcutsSection },
  ] },
  { label: 'Workspace', items: [
    { id: 'projects', label: 'Projects', icon: 'i-lucide-folder', component: ProjectsSection, words: 'workspace folders primary tags access scope model rules always allow hidden' },
    { id: 'modes', label: 'Modes', icon: 'i-lucide-sparkles', component: ModesSettings, words: 'instructions system prompt custom mode build plan' },
    { id: 'accounts', label: 'Accounts', icon: 'i-lucide-key-round', component: AccountsSection, words: 'sign in log in login logout sign out provider api key credentials subscription anthropic claude openai codex gemini' },
    { id: 'models', label: 'Models', icon: 'i-lucide-cpu', component: ModelsSection },
    { id: 'memory', label: 'Memory', icon: 'i-lucide-brain-circuit', component: MemorySection },
  ] },
  { label: 'Tools', items: [
    { id: 'computer', label: 'Computer use', icon: 'i-lucide-mouse-pointer-2', component: ComputerSection },
    { id: 'mcp', label: 'MCP servers', icon: 'i-lucide-plug', component: McpSection, words: 'tools add remove test stdio http sse command url headers env mcp.json' },
    { id: 'plugins', label: 'Plugins', icon: 'i-lucide-package', component: PluginsSection, words: 'package npm extension skill enable disable features settings config upgrade remove uninstall doctor check' },
  ] },
  { label: 'System', items: [
    { id: 'storage', label: 'Storage', icon: 'i-lucide-hard-drive', component: StorageSection },
    { id: 'omp', label: 'omp settings', icon: 'i-lucide-sliders-horizontal', component: OmpSection },
    { id: 'about', label: 'About', icon: 'i-lucide-info', component: AboutSection },
  ] },
]
if (import.meta.dev) {
  groups.push({ label: 'Developer', items: [{
    id: 'materials', label: 'Material playground', icon: 'i-lucide-grid-3x3',
    component: defineAsyncComponent(() => import('~/components/settings/MaterialPlayground.vue')),
    words: 'digitization dither bayer noise halftone atkinson diffusion pattern',
  }] })
}
const sections = groups.flatMap(g => g.items)
const sectionOf = (id: SettingsSection) => sections.find(s => s.id === id) ?? sections[0]!
const current = computed(() => sectionOf(ui.settingsSection.value))
const menu = computed(() => groups.map(g => [
  { type: 'label' as const, label: g.label },
  ...g.items.map(s => ({ label: s.label, icon: s.icon, active: s === current.value, onSelect: () => go(s.id) })),
]))

// Only values already known to ompi. Don't open every host section or index credentials.
const values = computed(() => {
  const { appearance: a, transcript: t, sidebar, composer, notifications, artifacts, browser, updates } = settings.value
  const label = (choices: readonly { value: string, label: string }[], value: string) => choices.find(c => c.value === value)?.label
  const name = (id: string) => palettes.find(id)?.name
  return new Map<string, string | boolean | number | undefined>([
    ['layout', label(LAYOUTS, a.layout)], ['mode', label(MODES, a.mode)],
    ['palettes', [name(a.day), name(a.night)].filter(Boolean).join(' / ')],
    ['accent', a.accent === 'palette' ? 'Palette' : a.accent === 'mono' ? 'Black and white' : a.accent],
    ['fold-tools', label(TOOL_FOLDS, t.tools)], ['fold-thinking', label(THOUGHT_LINES, t.thinking)],
    ['fold-work', t.work], ['work-shape', label(WORKING, t.working)], ['work-rail', t.rail],
    ['sidebar-projects', sidebar.projects], ['sidebar-delete-empty', sidebar.deleteEmpty],
    ['composer-markdown', composer.markdown], ['composer-living', composer.living],
    ['attachment-limit', ATTACHMENT_LIMITS.find(c => c.value === composer.attachments.limit)?.label],
    ['attachment-include', label(ATTACHMENT_INCLUDE, composer.attachments.include)],
    ['attachment-overflow', label(ATTACHMENT_OVERFLOW, composer.attachments.overflow)],
    ['browser-live', browser.live], ['artifacts-make', artifacts.make],
    ['in-app', notifications.inApp], ['system', notifications.system],
    ['needs-input', notifications.needsInput], ['finished', notifications.finished],
    ['update-channel', label(UPDATE_CHANNELS, updates.channel)],
  ])
})

/** What search looks through: each setting's name and the words someone might type for it. */
interface Entry { section: SettingsSection, row: string, label: string, words: string, value?: string }
const index = computed<Entry[]>(() => [
  ...sections.map(s => ({ section: s.id, row: '', label: s.label, words: s.words ?? '' })),
  { section: 'appearance', row: 'layout', label: 'Layout', words: 'preset minimal clean default digitization technical decoration density dither pixels' },
  { section: 'appearance', row: 'mode', label: 'Day or night', words: 'theme dark light system mode night day' },
  { section: 'appearance', row: 'palettes', label: 'Palettes', words: `colour color theme import export custom dark light code ${palettes.all.value.map(p => p.name).join(' ')}` },
  { section: 'appearance', row: 'accent', label: 'Accent', words: 'colour color highlight' },
  { section: 'appearance', row: 'fold-tools', label: 'Tool calls', words: 'fold collapse expand diff output preview transcript' },
  { section: 'appearance', row: 'fold-thinking', label: 'Thinking', words: 'fold collapse expand reasoning thought lines one few all transcript' },
  { section: 'appearance', row: 'fold-work', label: 'Fold work', words: 'fold collapse run steps working worked transcript' },
  { section: 'appearance', row: 'work-shape', label: 'While omp works', words: 'working segments thoughts steps run live transcript' },
  { section: 'appearance', row: 'work-rail', label: 'Rail', words: 'fold work line dots timeline thoughts run transcript' },
  { section: 'appearance', row: 'artifacts-make', label: 'Artifacts on request', words: 'artifact page document stage instruction system prompt ask make file' },
  { section: 'appearance', row: 'sidebar-projects', label: 'Recent projects', words: 'sidebar projects count how many recent home' },
  { section: 'appearance', row: 'sidebar-delete-empty', label: 'Delete empty sessions', words: 'sidebar clean up unused blank history' },
  { section: 'appearance', row: 'composer-living', label: 'Living composer', words: 'lights glow motion typing caret animation blobs field dither' },
  { section: 'appearance', row: 'composer-markdown', label: 'Format Markdown as you type', words: 'composer prompt markdown bold italic code list heading quote link format editor rich plain text chips' },
  { section: 'appearance', row: 'composer-suggest', label: 'Suggest my next message', words: 'composer suggestion prediction tab autocomplete placeholder next prompt' },
  { section: 'appearance', row: 'composer-recap', label: 'Recap after a pause', words: 'composer recap summary idle pause away where things stand' },
  { section: 'appearance', row: 'attachment-limit', label: 'Maximum text file size', words: 'composer attachments limit MiB unlimited file document' },
  { section: 'appearance', row: 'attachment-include', label: 'Include full contents', words: 'composer attachments preview whole document' },
  { section: 'appearance', row: settings.value.composer.attachments.include === 'auto' ? 'attachment-overflow' : 'attachment-include', label: 'When context is insufficient', words: 'composer attachments overflow progressive read refuse ask first tokens' },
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
  ...modes.custom.value.map(m => ({ section: 'modes' as const, row: `mode-${m.id}`, label: m.name, words: 'custom mode' })),
  ...[...ws.workspaces.value, ...ws.hiddenWorkspaces.value].map(w => ({
    section: 'projects' as const, row: `project-${w.id}`, label: w.name, value: w.hidden ? 'Hidden' : w.path,
    words: `folder tags ${w.path} ${w.prefs.extraDirs.join(' ')} ${Object.values(w.prefs.tags ?? {}).flat().join(' ')}`,
  })),
  { section: 'models', row: 'default-thinking', label: 'Default thinking', words: 'model reasoning effort level minimal low medium high xhigh max auto' },
  { section: 'models', row: 'context-overrides', label: 'Context overrides', words: 'model input tokens fixed standard extended window limit' },
  ...KNOWN_ROLES.map(r => ({ section: 'models' as const, row: `role-${r.role}`, label: `Model for ${r.role}`, words: `role model ${r.description}` })),
  { section: 'models', row: 'model-presets', label: 'Model presets', words: 'preset modelpreset roles save apply' },
  { section: 'memory', row: 'memory-kept', label: 'What is kept', words: 'memory models retention' },
  { section: 'memory', row: 'memory-on', label: 'Remember across sessions', words: 'memory remember recall retain mnemopi learn past sessions' },
  { section: 'memory', row: 'memory-recall', label: 'Recall at the start of a session', words: 'memory recall first turn autorecall' },
  { section: 'memory', row: 'memory-retain', label: 'Keep finished turns', words: 'memory retain transcript autoretain keep' },
  { section: 'memory', row: 'memory-scope', label: 'Across projects', words: 'memory scoping project global bank' },
  { section: 'memory', row: 'memory-meaning', label: 'Recall by meaning', words: 'memory embeddings semantic download fastembed' },
  { section: 'memory', row: 'memory-kind', label: 'What omp keeps', words: 'memory backend sharpshooter decisions model local summaries hindsight server address token' },
  { section: 'storage', row: 'storage-drafts', label: 'Unsent messages', words: 'draft drafts saved composer delete privacy unsent' },
  { section: 'storage', row: 'storage-blobs', label: 'Saved images and files', words: 'disk space attachments blobs' },
  { section: 'storage', row: 'storage-blobs-clean', label: 'Delete unused saved files', words: 'disk space attachments blobs cleanup' },
  { section: 'storage', row: 'storage-sessions', label: 'Sessions', words: 'storage disk space size sessions files' },
  { section: 'storage', row: 'storage-archive', label: 'Archived sessions', words: 'storage archive old hidden compressed' },
  { section: 'storage', row: 'storage-clean', label: 'Clean up now', words: 'storage gc garbage clean delete free space blobs' },
  { section: 'storage', row: 'storage-archive-old', label: 'Archive old sessions', words: 'storage gc archive after days unused retain keep newest each project' },
  { section: 'omp', row: 'extended-context', label: 'Extended context', words: 'omp extendedContext input window limit tokens models' },
  { section: 'omp', row: 'compaction-enabled', label: 'Compact automatically', words: 'omp compaction context summarise summarize auto' },
  { section: 'omp', row: 'compaction-threshold', label: 'Compact at', words: 'omp compaction threshold percent context window summarise summarize' },
  { section: 'omp', row: 'compaction-idle', label: 'Compact while idle', words: 'omp compaction context idle' },
  { section: 'omp', row: 'compaction-mid-turn', label: 'Compact mid-turn', words: 'omp compaction context tool loop' },
  { section: 'omp', row: 'compaction-keep', label: 'Keep recent messages', words: 'omp compaction context keepRecentTokens tokens' },
  { section: 'omp', row: 'compaction-methods', label: 'Ways to compact', words: 'omp compaction methodOrder snapcompact handoff spotlight shake smolscan summary provider order' },
  { section: 'omp', row: 'omp-all', label: 'All omp settings', words: 'omp config advanced every key' },
  ...shortcutGroups().flatMap(g => g.items.map(s => ({ section: 'shortcuts' as const, row: `shortcut-${s.id}`, label: s.label, words: 'shortcut key keyboard', value: s.keys.join(' ') }))),
  { section: 'about', row: 'ompi-version', label: 'Check for updates', words: 'ompi update version install upgrade' },
  { section: 'about', row: 'update-channel', label: 'Update channel', words: 'updates release stable beta alpha prerelease' },
  { section: 'about', row: 'omp-binary', label: 'omp to run', words: 'binary path bun homebrew npm install which version OMPI_OMP_PATH' },
  { section: 'about', row: 'omp-version', label: 'omp version', words: 'about update' },
  { section: 'about', row: 'omp-data', label: 'Data folder', words: 'agent sessions store' },
  { section: 'about', row: 'ompi-log', label: 'Log', words: 'log logs error crash report details diagnostics bug' },
  { section: 'about', row: 'omp-path', label: 'Running omp', words: 'binary path executable location' },
])
const query = ref('')
const searching = computed(() => !!query.value.trim())
const results = computed(() => {
  const terms = searchTerms(query.value)
  if (!terms.length) return []
  const phrase = terms.join(' ')
  return index.value.flatMap((e) => {
    const section = sectionOf(e.section)
    const v = e.value ?? values.value.get(e.row)
    const value = typeof v === 'boolean' ? (v ? 'On' : 'Off') : v
    if (!matchWords(`${section.label} ${e.label} ${e.words} ${value ?? ''}`, terms)) return []
    const name = e.label.toLowerCase()
    const rank = name === phrase ? 0 : name.startsWith(phrase) ? 1 : matchWords(name, terms) ? 2 : 3
    return [{ ...e, rank, value, group: section }]
  }).sort((a, b) => a.rank - b.rank)
})

const field = useTemplateRef('field')
const content = useTemplateRef('content')
const list = useTemplateRef('list')
const selected = ref(0)
const previous = ref('')
const projectVisit = ref(0)
function move(i: number) {
  selected.value = i
  list.value?.children[i]?.scrollIntoView({ block: 'nearest' })
}
function keydown(e: KeyboardEvent) {
  if (e.isComposing || !searching.value) return
  const n = results.value.length
  if (e.key === 'Escape') query.value = ''
  else if (e.key === 'Enter') choose(selected.value)
  else if (n && e.key === 'ArrowDown') move((selected.value + 1) % n)
  else if (n && e.key === 'ArrowUp') move((selected.value + n - 1) % n)
  else return
  e.preventDefault()
  e.stopPropagation()
}
async function back() {
  query.value = previous.value
  await nextTick()
  field.value?.inputRef?.focus()
  move(Math.min(selected.value, Math.max(0, results.value.length - 1)))
}
function choose(i: number) {
  const hit = results.value[i]
  if (!hit) return
  selected.value = i
  if (hit.section === 'projects') projectVisit.value++
  go(hit.section, hit.row)
}

let pending: MutationObserver | undefined
const attachmentRequest = useState('attachment-settings-request', () => false)
watch(attachmentRequest, (requested) => {
  if (!requested) return
  attachmentRequest.value = false
  void go('appearance', 'attachment-limit')
}, { immediate: true, flush: 'post' })
const contextRequest = useState('omp-context-request', () => false)
watch(contextRequest, (requested) => {
  if (!requested) return
  contextRequest.value = false
  void go('omp', 'extended-context')
}, { immediate: true, flush: 'post' })
function cancelJump() {
  pending?.disconnect()
  pending = undefined
}
onBeforeUnmount(cancelJump)
watch(tabs.activeId, () => {
  query.value = ''
  cancelJump()
})
watch(current, () => {
  cancelJump()
  previous.value = query.value = ''
  content.value?.scrollTo({ top: 0 })
}, { flush: 'sync' })

async function go(section: SettingsSection, row?: string) {
  cancelJump()
  const term = query.value
  ui.settingsSection.value = section
  previous.value = row === undefined ? '' : term
  query.value = ''
  await nextTick()
  const panel = content.value
  if (!panel || tabs.activeId.value !== tab.id) return
  const target = () => {
    // Memory's dependent controls only exist with the corresponding backend enabled.
    const el = document.getElementById(`setting-${row}`)
      ?? (section === 'memory' ? document.getElementById('setting-memory-kind') ?? document.getElementById('setting-memory-on') : null)
    if (!el || !panel.contains(el)) return false
    cancelJump()
    for (let p = el.parentElement; p && p !== panel; p = p.parentElement) {
      if (p instanceof HTMLDetailsElement) p.open = true
    }
    el.tabIndex = -1
    el.focus({ preventScroll: true })
    el.scrollIntoView({ block: el.offsetHeight > panel.clientHeight ? 'start' : 'center' })
    return true
  }
  if (row && target()) return
  panel.scrollTop = 0
  panel.focus({ preventScroll: true })
  // Host-backed settings mount after a read. Never move focus once the user moves on.
  if (row) {
    pending = new MutationObserver(target)
    pending.observe(panel, { childList: true, subtree: true })
  }
}
</script>

<template>
  <UDashboardPanel
    :id="`settings-${tab.id}`"
    class="min-h-0"
    :ui="{ root: 'min-h-0', body: 'p-0 sm:p-0 overflow-hidden' }"
  >
    <template #body>
      <div class="@container h-full min-h-0">
        <div class="mx-auto flex h-full max-w-[990px] flex-col pt-[calc(var(--ui-header-height)+12px)] @2xl:flex-row">
          <nav
            aria-label="Settings sections"
            class="flex min-h-0 shrink-0 flex-wrap items-center gap-2 px-4 @2xl:w-56 @2xl:flex-col @2xl:flex-nowrap @2xl:items-stretch @2xl:ps-6"
          >
            <UButton
              icon="i-lucide-arrow-left"
              color="neutral"
              variant="ghost"
              size="sm"
              :aria-label="returnLabel"
              :title="returnLabel"
              @click="tabs.close(tab.id)"
            >
              <span class="hidden @2xl:inline">{{ returnLabel }}</span>
            </UButton>
            <UInput
              ref="field"
              v-model="query"
              role="combobox"
              aria-label="Search settings"
              :aria-expanded="searching"
              aria-controls="settings-results"
              aria-autocomplete="list"
              :aria-activedescendant="searching && results[selected] ? `pref-${selected}` : undefined"
              autocomplete="off"
              icon="i-lucide-search"
              placeholder="Search settings"
              class="min-w-0 flex-1 @2xl:flex-none"
              variant="soft"
              @update:model-value="selected = 0; previous = ''; list?.scrollTo({ top: 0 })"
              @keydown="keydown"
            >
              <template
                v-if="query"
                #trailing
              >
                <UButton
                  icon="i-lucide-x"
                  color="neutral"
                  variant="link"
                  size="xs"
                  aria-label="Clear search"
                  @click="query = ''; field?.inputRef?.focus()"
                />
              </template>
            </UInput>
            <UDropdownMenu
              :items="menu"
              :ui="{ content: 'nav-surface max-h-[65vh] min-w-48 motion-reduce:animate-none!' }"
            >
              <UButton
                icon="i-lucide-list"
                color="neutral"
                variant="soft"
                aria-label="Choose settings section"
                class="@2xl:hidden"
              />
            </UDropdownMenu>
            <UButton
              v-if="previous && !searching"
              icon="i-lucide-undo-2"
              aria-label="Back to results"
              title="Back to results"
              size="sm"
              color="neutral"
              variant="ghost"
              @click="back"
            >
              <span class="hidden @md:inline">Back to results</span>
            </UButton>
            <div class="hidden min-h-0 overflow-y-auto pb-6 [scrollbar-width:none] @2xl:block">
              <div
                v-for="group in groups"
                :key="group.label"
              >
                <h2 class="mt-4 mb-1 px-2.5 text-xs font-medium text-muted">
                  {{ group.label }}
                </h2>
                <button
                  v-for="s in group.items"
                  :key="s.id"
                  type="button"
                  class="navi"
                  :class="{ on: !searching && s === current }"
                  :aria-current="!searching && s === current ? 'page' : undefined"
                  @click="go(s.id)"
                >
                  <UIcon
                    :name="s.icon"
                    class="size-4 shrink-0"
                  />
                  {{ s.label }}
                </button>
              </div>
            </div>
          </nav>

          <div
            v-if="searching"
            class="flex min-h-0 min-w-0 flex-1 flex-col px-5 pt-4 @2xl:px-8 @2xl:pt-1"
          >
            <p
              role="status"
              class="mb-3 text-sm text-muted"
            >
              {{ results.length ? `${results.length} ${results.length === 1 ? 'result' : 'results'}` : 'No settings found. Try a preference, project or shortcut.' }}
            </p>
            <div
              id="settings-results"
              ref="list"
              role="listbox"
              aria-label="Settings results"
              class="nav-surface overflow-y-auto pb-6"
            >
              <div
                v-for="(r, i) in results"
                :id="`pref-${i}`"
                :key="`${r.section}:${r.row}`"
                role="option"
                :aria-selected="selected === i"
                class="result"
                @mousedown.prevent
                @click="choose(i)"
              >
                <UIcon
                  :name="r.group.icon"
                  class="size-4 shrink-0 text-muted"
                />
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-sm font-medium text-highlighted">{{ r.label }}</span>
                  <span class="block text-xs text-muted">{{ r.row ? r.group.label : 'Section' }}</span>
                </span>
                <span
                  v-if="r.value !== undefined"
                  class="max-w-[40%] truncate text-xs text-muted"
                  :title="String(r.value)"
                >{{ r.value }}</span>
                <UIcon
                  :name="selected === i ? 'i-lucide-corner-down-left' : 'i-lucide-chevron-right'"
                  class="size-3.5 shrink-0 text-muted"
                />
              </div>
            </div>
          </div>
          <div
            v-show="!searching"
            ref="content"
            v-fade-edges
            tabindex="-1"
            class="min-h-0 min-w-0 flex-1 overflow-y-auto outline-none"
            @blur="cancelJump"
            @pointerdown="cancelJump"
            @wheel.passive="cancelJump"
          >
            <div class="preferences mx-auto w-full max-w-[720px] px-4 pt-4 pb-16 @2xl:px-8 @2xl:pt-0">
              <component
                :is="current.component"
                :key="current.id === 'projects' ? `projects-${projectVisit}` : current.id"
                class="view-in"
              />
            </div>
          </div>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>

<style scoped>
.preferences { position: relative; container: preferences / inline-size; }
.preferences :deep([id^="setting-"]:focus) {
  outline: 2px solid var(--ui-primary);
  outline-offset: 3px;
  border-radius: 6px;
}
.result { display: flex; align-items: center; gap: 12px; padding: 10px 12px; border-radius: 9px; cursor: pointer; }
.result:hover { background: var(--ui-bg-muted); }
.result[aria-selected="true"] { background: var(--ui-bg-accented); }
.navi {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 6px 10px;
  font-size: 14px;
  white-space: nowrap;
  text-align: left;
  color: var(--ui-text);
  border-radius: 7px;
  @media (prefers-reduced-motion: no-preference) { transition: background-color .15s ease-out, color .15s ease-out; }
}
.navi:hover { background: var(--ui-bg-elevated); color: var(--ui-text-highlighted); }
.navi.on { background: var(--ui-bg-accented); color: var(--ui-text-highlighted); font-weight: 500; }
.navi.on > span { color: var(--ui-primary); }
.navi:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
</style>
