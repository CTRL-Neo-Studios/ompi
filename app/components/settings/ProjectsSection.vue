<script setup lang="ts">
// Settings › Projects (UI-POLISH D3): every project as one compact row (name, folder, access,
// model, rules), searchable and sortable, so forty read as easily as four. A row opens its
// settings in place. Not virtualized: a few hundred rows render fine.
import type { Workspace } from '~/composables/useWorkspaces'
import { background, errorText } from '~/utils/background'
import { host } from '~/utils/omp/host'
import { copyItem, revealItem, vMenu } from '~/utils/menus'
import type { Scope } from '~/utils/omp/types'
import { baseName, tilde } from '~/utils/paths'
import { projectPaths } from '~/utils/projects'

const ws = useWorkspaces()
const toast = useToast()
const report = useReport()()
const folders = useProjectFolders()
/** A project's other folders, by name, for its row (plans/W56-projects.md §3.2). */
const othersOf = (w: Workspace) => w.prefs.extraDirs.map(p => baseName(p)).join(', ')

const query = ref('')
const sort = ref<'recent' | 'name'>('recent')
const openId = ref<string>()

const shown = computed(() => {
  const q = query.value.trim().toLowerCase()
  const list = ws.workspaces.value.filter(w => !q || w.name.toLowerCase().includes(q) || projectPaths(w).some(path => path.toLowerCase().includes(q)))
  // `workspaces` is already ordered by recent activity.
  return sort.value === 'name' ? [...list].sort((a, b) => a.name.localeCompare(b.name)) : list
})

const scopeOf = (s: Scope) => SCOPES.find(x => x.value === s)
const rulesOf = (w: Workspace) => Object.entries(w.prefs.rules ?? {})
const short = (p: string) => tilde(p, ws.home.value)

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
    description="Defaults for new sessions in each project. Always-allow rules apply to every session in it."
  >
    <template #actions>
      <UButton
        label="New project…"
        icon="i-lucide-folder-plus"
        size="sm"
        variant="soft"
        @click="background(() => folders(), report)"
      />
    </template>

    <div class="flex items-center gap-2">
      <UInput
        v-model="query"
        icon="i-lucide-search"
        :placeholder="`Search ${ws.workspaces.value.length} projects`"
        class="flex-1"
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
      class="text-sm text-dimmed"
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
      >
        <button
          v-menu="() => [[{ label: openId === w.id ? 'Close' : 'Open', onSelect: () => (openId = openId === w.id ? undefined : w.id) }, { label: 'Hide from the sidebar', icon: 'i-lucide-eye-off', onSelect: () => ws.hideProject(w.id, true) }], [revealItem(w.path), copyItem('Copy path', w.path)]]"
          type="button"
          class="proj"
          :aria-expanded="openId === w.id"
          @click="openId = openId === w.id ? undefined : w.id"
        >
          <UIcon
            name="i-lucide-layers"
            class="size-4 shrink-0 text-dimmed"
          />
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-medium text-highlighted">{{ w.name }}</span>
            <span class="block truncate font-mono text-xs text-dimmed">{{ short(w.path) }}</span>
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
            class="size-4 shrink-0 text-dimmed transition-transform duration-150 ease-out"
            :class="{ 'rotate-90': openId === w.id }"
          />
        </button>

        <div
          v-if="openId === w.id"
          class="editor"
        >
          <SettingRow
            label="Folders"
            :description="w.prefs.extraDirs.length ? `Also ${othersOf(w)}. Every session here works in all of them.` : 'Add folders, rename the project or describe each folder for omp.'"
          >
            <UButton
              label="Project settings…"
              icon="i-lucide-folders"
              size="sm"
              color="neutral"
              variant="outline"
              @click="background(() => folders(w), report)"
            />
          </SettingRow>
          <SettingRow
            label="Access for new sessions"
            description="What a new session here may do without asking."
          >
            <USelect
              :model-value="w.prefs.scope"
              :items="SCOPES.map(s => ({ label: s.label, value: s.value, description: s.description, icon: s.icon }))"
              class="w-48"
              @update:model-value="v => background(() => setScope(w, v as Scope), report)"
            />
          </SettingRow>
          <SettingRow
            label="Model for new sessions"
            description="Sessions you resume keep their own."
          >
            <ModelSelect
              :model-value="w.prefs.model"
              @update:model-value="v => background(() => setModel(w, v), report)"
            />
          </SettingRow>
          <SettingRow
            label="Always-allow rules"
            :description="rulesOf(w).length ? 'Added from approvals with “Always allow here”.' : 'None yet. Choose “Always allow here” on an approval to add one.'"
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
              label="Hide from the sidebar"
              icon="i-lucide-eye-off"
              size="sm"
              variant="ghost"
              @click="background(() => ws.hideProject(w.id, true), report)"
            />
          </div>
        </div>
      </div>
    </div>
    <div v-if="ws.hiddenWorkspaces.value.length">
      <h3 class="mb-2 text-sm font-medium text-muted">
        Hidden from the sidebar
      </h3>
      <div class="set-card list">
        <div
          v-for="w in ws.hiddenWorkspaces.value"
          :key="w.id"
          v-menu="() => [[{ label: 'Show in sidebar', onSelect: () => ws.hideProject(w.id, false) }], [revealItem(w.path), copyItem('Copy path', w.path)]]"
          class="flex items-center gap-3 py-2"
        >
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-medium text-highlighted">{{ w.name }}</span>
            <span class="block truncate font-mono text-xs text-dimmed">{{ w.path }} · {{ w.sessions.length === 1 ? '1 session' : `${w.sessions.length} sessions` }}</span>
          </span>
          <UButton
            label="Show in sidebar"
            size="xs"
            color="neutral"
            variant="ghost"
            @click="background(() => ws.hideProject(w.id, false), report)"
          />
        </div>
      </div>
    </div>
  </SettingsSection>
</template>

<style scoped>
.proj {
  display: flex;
  align-items: center;
  gap: 12px;
  width: calc(100% + 16px);
  margin: 0 -8px;
  padding: 8px;
  text-align: left;
  border-radius: 8px;
  transition: background-color .15s ease-out;
}
.proj:hover { background: var(--ui-bg-elevated); }
.proj:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
.facts { display: flex; flex: none; align-items: center; gap: 12px; font-size: 12px; color: var(--ui-text-muted); }
.editor { margin: 0 0 4px 28px; }
.rule { display: inline-flex; align-items: center; gap: 6px; padding: 2px 6px 2px 8px; font-size: 12px; border-radius: 6px; background: var(--ui-bg-elevated); }
</style>
