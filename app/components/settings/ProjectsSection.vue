<script setup lang="ts">
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import type { Workspace } from '~/composables/useWorkspaces'
import { background, errorText } from '~/utils/background'
import { host } from '~/utils/omp/host'
import { copyItem, revealItem, vMenu } from '~/utils/menus'
import type { Scope } from '~/utils/omp/types'
import { tilde } from '~/utils/paths'
import { fileManager } from '~/utils/platform'
import { projectPaths } from '~/utils/projects'

const ws = useWorkspaces()
const toast = useToast()
const report = useReport()()
const folders = useProjectFolders()
const short = (p: string) => tilde(p, ws.home.value)

const query = ref('')
const sort = ref<'recent' | 'name'>('recent')
const openId = ref<string>()

const projects = computed(() => {
  const list = [...ws.workspaces.value, ...ws.hiddenWorkspaces.value]
  if (sort.value === 'name') return list.sort((a, b) => a.name.localeCompare(b.name))
  if (ws.hiddenWorkspaces.value.length) list.sort((a, b) => (b.sessions[0]?.lastActivityMs ?? 0) - (a.sessions[0]?.lastActivityMs ?? 0))
  return list
})
const shown = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return projects.value
  const matches = (s: string) => s.toLowerCase().includes(q)
  return projects.value.filter(w => matches(w.name) || projectPaths(w).some(path =>
    matches(path) || matches(short(path)) || w.prefs.tags?.[path]?.some(matches)))
})

async function edit(w?: Workspace) {
  const saved = await folders(w)
  if (!saved) return
  if (!shown.value.some(p => p.id === saved.id)) query.value = ''
  openId.value = saved.id
  await nextTick()
  document.getElementById(`setting-project-${saved.id}`)?.focus()
}

const visibilityLabel = (w: Workspace) => w.hidden ? 'Show in sidebar' : 'Hide from the sidebar'
const visibilityIcon = (w: Workspace) => w.hidden ? 'i-lucide-eye' : 'i-lucide-eye-off'

const scopeOf = (s: Scope) => SCOPES.find(x => x.value === s)
const rulesOf = (w: Workspace) => Object.entries(w.prefs.rules ?? {})

async function setScope(w: Workspace, scope: Scope) {
  await ws.setPrefs(w.id, { scope })
}

async function setModel(w: Workspace, model: string | undefined) {
  await ws.setPrefs(w.id, { model })
}

async function removeRule(w: Workspace, tool: string) {
  const { [tool]: _, ...rules } = w.prefs.rules ?? {}
  await ws.setPrefs(w.id, { rules })
  try {
    await host.setWorkspaceRules(w.id, rules)
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t update the rule', description: errorText(e), color: 'error' })
  }
}
</script>

<template>
  <SettingsSection
    title="Projects"
    description="Edit names, folders and tags, or set defaults for new sessions."
  >
    <template #actions>
      <UButton
        label="New project…"
        icon="i-lucide-folder-plus"
        size="sm"
        variant="soft"
        @click="background(() => edit(), report)"
      />
    </template>

    <div class="flex flex-wrap items-center gap-2">
      <UInput
        v-model="query"
        type="search"
        icon="i-lucide-search"
        placeholder="Name, path or tag"
        aria-label="Search projects by name, path or tag, including hidden projects"
        class="min-w-0 flex-1 basis-48"
      />
      <USelect
        v-model="sort"
        :items="[{ label: 'Recent first', value: 'recent' }, { label: 'By name', value: 'name' }]"
        class="w-36"
        aria-label="Sort projects"
      />
    </div>

    <p
      v-if="!shown.length"
      class="text-sm wrap-anywhere text-muted"
      role="status"
    >
      {{ query ? `No project matches "${query}".` : 'No projects yet. Create one with one or more folders.' }}
    </p>
    <div
      v-else
      class="set-card list"
    >
      <div
        v-for="w in shown"
        :id="`setting-project-${w.id}`"
        :key="w.id"
        role="group"
        :aria-label="w.name"
        tabindex="-1"
        class="rounded-md focus-visible:outline-2 focus-visible:outline-primary"
        @focus="openId = w.id"
      >
        <button
          v-menu="() => [[{ label: openId === w.id ? 'Close' : 'Open', onSelect: () => (openId = openId === w.id ? undefined : w.id) }, { label: visibilityLabel(w), icon: visibilityIcon(w), onSelect: () => ws.hideProject(w.id, !w.hidden) }], [revealItem(w.path), copyItem('Copy path', w.path)]]"
          type="button"
          class="proj"
          :aria-expanded="openId === w.id"
          @click="openId = openId === w.id ? undefined : w.id"
        >
          <UIcon
            name="i-lucide-layers"
            class="size-4 shrink-0 text-dimmed"
          />
          <span class="min-w-0">
            <span class="flex items-center gap-2">
              <span
                class="min-w-0 text-sm font-medium text-highlighted"
                :class="openId === w.id ? 'wrap-anywhere' : 'truncate'"
              >{{ w.name }}</span>
              <span
                v-if="w.hidden"
                class="shrink-0 text-xs text-muted"
              >Hidden</span>
            </span>
            <span class="flex items-center gap-2 text-xs text-muted">
              <span
                class="truncate font-mono"
                :title="w.path"
              >{{ short(w.path) }}</span>
              <span
                v-if="w.prefs.extraDirs.length"
                class="shrink-0"
              >+{{ w.prefs.extraDirs.length }} more</span>
            </span>
          </span>
          <span class="facts">
            <span
              v-if="w.prefs.model"
              class="max-w-40 truncate font-mono"
              :title="w.prefs.model"
            >{{ w.prefs.model.split('/').at(-1) }}</span>
            <span v-if="rulesOf(w).length">{{ rulesOf(w).length === 1 ? '1 rule' : `${rulesOf(w).length} rules` }}</span>
            <span class="inline-flex items-center gap-1">
              <UIcon
                :name="scopeOf(w.prefs.scope)?.icon ?? 'i-lucide-shield'"
                class="size-3.5"
              />{{ scopeOf(w.prefs.scope)?.label }}
            </span>
          </span>
          <UIcon
            name="i-lucide-chevron-right"
            class="chevron size-4 text-dimmed motion-safe:transition-transform"
            :class="{ 'rotate-90': openId === w.id }"
          />
        </button>

        <div
          v-if="openId === w.id"
          class="editor"
        >
          <div class="flex flex-wrap items-center justify-between gap-2 py-2">
            <span class="text-xs text-muted">{{ w.sessions.length === 1 ? '1 saved session' : `${w.sessions.length} saved sessions` }}</span>
            <UButton
              label="Edit project…"
              icon="i-lucide-pencil"
              size="sm"
              color="neutral"
              variant="outline"
              @click="background(() => edit(w), report)"
            />
          </div>
          <ol
            class="space-y-2 pb-3 text-xs"
            aria-label="Project folders"
          >
            <li
              v-for="(path, i) in projectPaths(w)"
              :key="path"
              v-menu="() => [revealItem(path), copyItem('Copy path', path)]"
              class="flex items-start gap-1"
            >
              <div class="min-w-0 flex-1 wrap-anywhere">
                <span class="text-muted">{{ i === 0 ? 'Main folder' : 'Additional folder' }}</span>
                <ProjectPath :path="path" />
                <div
                  v-if="w.prefs.tags?.[path]?.length"
                  class="mt-1 flex flex-wrap gap-1"
                >
                  <span
                    v-for="tag in w.prefs.tags[path]"
                    :key="tag"
                    class="rounded bg-elevated px-1.5 py-0.5"
                  >{{ tag }}</span>
                </div>
              </div>
              <UButton
                icon="i-lucide-folder-search"
                color="neutral"
                variant="ghost"
                size="xs"
                :title="`Show in ${fileManager}`"
                :aria-label="`Show ${path} in ${fileManager}`"
                @click="background(() => revealItemInDir(path), report)"
              />
              <UButton
                icon="i-lucide-copy"
                color="neutral"
                variant="ghost"
                size="xs"
                title="Copy path"
                :aria-label="`Copy path: ${path}`"
                @click="background(() => writeText(path), report)"
              />
            </li>
          </ol>
          <SettingRow
            label="Access for new sessions"
            description="What a new session here may do without asking."
          >
            <USelect
              :model-value="w.prefs.scope"
              :items="SCOPES.map(s => ({ label: s.label, value: s.value, description: s.description, icon: s.icon }))"
              class="w-48"
              aria-label="Access for new sessions"
              @update:model-value="v => background(() => setScope(w, v as Scope), report)"
            />
          </SettingRow>
          <SettingRow
            label="Model for new sessions"
            description="Sessions you resume keep their own."
          >
            <ModelSelect
              :model-value="w.prefs.model"
              aria-label="Model for new sessions"
              @update:model-value="v => background(() => setModel(w, v), report)"
            />
          </SettingRow>
          <SettingRow
            label="Always-allow rules"
            :description="rulesOf(w).length ? 'Apply to every session in this project, including open sessions.' : 'None yet. Choose “Always allow here” on an approval to add one.'"
            :stacked="rulesOf(w).length > 0"
          >
            <div
              v-if="rulesOf(w).length"
              class="flex flex-wrap gap-1.5"
            >
              <span
                v-for="[tool, policy] in rulesOf(w)"
                :key="tool"
                class="rule"
              >
                <code>{{ tool }}</code>
                <span class="text-dimmed">{{ policy }}</span>
                <button
                  type="button"
                  class="text-dimmed hover:text-highlighted"
                  :aria-label="`Remove the rule for ${tool}`"
                  @click="background(() => removeRule(w, tool), report)"
                >
                  <UIcon
                    name="i-lucide-x"
                    class="size-3.5"
                  />
                </button>
              </span>
            </div>
          </SettingRow>
          <div class="flex justify-end pb-3">
            <UButton
              :label="visibilityLabel(w)"
              :icon="visibilityIcon(w)"
              size="sm"
              variant="ghost"
              @click="background(() => ws.hideProject(w.id, !w.hidden), report)"
            />
          </div>
        </div>
      </div>
    </div>
  </SettingsSection>
</template>

<style scoped>
.proj {
  display: grid;
  grid-template-columns: 16px minmax(0, 1fr) auto 16px;
  align-items: center;
  gap: 12px;
  width: calc(100% + 16px);
  margin: 0 -8px;
  padding: 8px;
  text-align: left;
  border-radius: 8px;
}
.proj:hover { background: var(--ui-bg-elevated); }
.proj:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
.facts { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; font-size: 12px; color: var(--ui-text-muted); }
.editor { margin: 0 0 4px 28px; }
.editor > * + * { border-top: 1px solid var(--ui-border-muted); }
.editor > ol { padding-top: 12px; }
.editor > :last-child { padding-top: 8px; }
.rule { display: inline-flex; align-items: center; gap: 6px; padding: 2px 6px 2px 8px; font-size: 12px; border-radius: 6px; background: var(--ui-bg-elevated); overflow-wrap: anywhere; }
@container preferences (width < 580px) {
  .proj { grid-template-columns: 16px minmax(0, 1fr) 16px; gap: 4px 8px; }
  .facts { grid-column: 2; }
  .chevron { grid-area: 1 / 3; }
  .editor { margin-left: 0; }
}
</style>
