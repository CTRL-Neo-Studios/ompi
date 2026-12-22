<script setup lang="ts">
// Roles and presets go through `omp config set` as whole records. Context overrides belong to
// the exact provider and model in the shared models file, never a role or preset.
import LabelModal from '~/components/LabelModal.vue'
import ModelContextModal from '~/components/settings/ModelContextModal.vue'
import { modelKey } from '~/utils/model-picker'
import { errorText } from '~/utils/background'
import { DEFAULT_THINKING_LEVELS, ROLE_THINKING_LEVELS, presetsOf, roleRows, splitSelector, stringRecord, withRole } from '~/utils/omp/config'
import type { ModelPreset } from '~/utils/omp/config'
import { host } from '~/utils/omp/host'
import { copyItem, vMenu } from '~/utils/menus'
import type { OmpConfigEntry } from '~/utils/omp/types'

const toast = useToast()
const overlay = useOverlay()
const tabs = useTabs()
const { catalog, invalidate } = useModelCatalog()
const recent = tabs.recent.value.find(t => t.kind === 'session')
const current = recent && tabs.sessionOf(recent.id)?.state.value?.model
const choice = ref(current && modelKey(current))
const target = computed(() => catalog.value?.find(m => modelKey(m) === choice.value) ?? (current && modelKey(current) === choice.value ? current : undefined))
function editContext() {
  if (!target.value) return
  const { provider, id } = target.value
  overlay.create(ModelContextModal, { destroyOnClose: true }).open({ provider, modelId: id })
}

const config = ref<Record<string, OmpConfigEntry>>()
const loading = ref(false)
const loadError = ref<string>()
async function load() {
  loading.value = true
  try {
    config.value = await host.ompConfigList()
    loadError.value = undefined
  }
  catch (e) {
    loadError.value = errorText(e)
  }
  finally {
    loading.value = false
  }
}
onMounted(load)

const roles = computed(() => stringRecord(config.value?.modelRoles?.value))
const presets = computed(() => presetsOf(config.value?.modelPresets?.value))
const thinking = computed(() => (typeof config.value?.defaultThinkingLevel?.value === 'string' ? config.value.defaultThinkingLevel.value : undefined))
const rows = computed(() => roleRows(roles.value).map(r => ({ ...r, ...splitSelector(roles.value[r.role]) })))

/** The key being written, so its control shows it and a second change waits. */
const saving = ref<string>()
async function write(key: string, value: string, what: string): Promise<boolean> {
  saving.value = key
  try {
    const entry = await host.ompConfigSet(key, value)
    if (config.value) config.value[key] = entry
    return true
  }
  catch (e) {
    toast.add({ title: `Couldn't ${what}`, description: errorText(e), color: 'error' })
    return false
  }
  finally {
    saving.value = undefined
  }
}

const INHERIT = '·default'
const levelItems: { label: string, value: string }[] = [{ label: 'Default', value: INHERIT }, ...ROLE_THINKING_LEVELS.map(l => ({ label: l, value: l }))]
const thinkingItems: { label: string, value: string }[] = DEFAULT_THINKING_LEVELS.map(l => ({ label: l, value: l }))

/** One write at a time: each starts from the record the one before it left. */
let chain: Promise<unknown> = Promise.resolve()
function queue<T>(task: () => Promise<T>): Promise<T> {
  const next = chain.then(task, task)
  chain = next.catch(() => undefined)
  return next
}

const setRole = (role: string, model: string | undefined, level: string | undefined) =>
  queue(() => write('modelRoles', JSON.stringify(withRole(roles.value, role, { model, level })), `set the ${role} model`))

const apply = (name: string, preset: ModelPreset) => queue(async () => {
  if (!await write('modelRoles', JSON.stringify({ ...roles.value, ...preset.modelRoles }), 'apply the preset')) return
  if (preset.defaultThinkingLevel && !await write('defaultThinkingLevel', preset.defaultThinkingLevel, 'apply the preset\'s thinking')) return
  toast.add({ title: `${name} applied`, description: 'New sessions use it. Open sessions keep their models.', icon: 'i-lucide-check' })
})

const remove = (name: string) => queue(() => {
  const { [name]: _, ...rest } = presets.value
  return write('modelPresets', JSON.stringify(rest), 'delete the preset')
})

async function saveAs() {
  const name = await overlay.create(LabelModal, { destroyOnClose: true }).open({ title: 'Name this preset' })
  if (!name) return
  await queue(async () => {
    const preset: ModelPreset = { modelRoles: roles.value, ...(thinking.value ? { defaultThinkingLevel: thinking.value } : {}) }
    if (await write('modelPresets', JSON.stringify({ ...presets.value, [name]: preset }), 'save the preset')) {
      toast.add({ title: `${name} saved`, description: 'Apply it here, or with /modelpreset in omp.', icon: 'i-lucide-check' })
    }
  })
}

const short = (selector: string) => selector.split('/').slice(1).join('/') || selector
</script>

<template>
  <SettingsSection
    title="Models"
    description="Which model omp uses for each kind of work. Changing a role won’t switch models in open sessions."
  >
    <template #actions>
      <UButton
        label="Reload"
        icon="i-lucide-refresh-cw"
        size="sm"
        variant="ghost"
        :loading="loading"
        @click="invalidate(); load()"
      />
    </template>
    <UAlert
      v-if="loadError"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-alert"
      title="Couldn't read omp's settings"
      :description="loadError"
    />
    <div class="set-card">
      <SettingRow
        id="context-overrides"
        label="Context overrides"
        description="Set an input limit for an exact model in this omp profile. Choosing a model here won’t switch sessions."
        stacked
      >
        <ModelSelect
          v-model="choice"
          exact
          empty-label="Choose a model"
          empty-description="Search by provider or model ID"
          aria-label="Model for context overrides"
        />
        <UButton
          label="Context…"
          variant="soft"
          :disabled="!target"
          @click="editContext"
        />
      </SettingRow>
    </div>
    <template v-if="config">
      <div class="set-card">
        <SettingRow
          id="default-thinking"
          label="Default thinking"
          description="How hard a model thinks unless a role or a session says otherwise."
        >
          <USelect
            :model-value="thinking"
            :items="thinkingItems"
            :loading="saving === 'defaultThinkingLevel'"
            placeholder="omp default"
            class="w-36"
            aria-label="Default thinking"
            @update:model-value="v => queue(() => write('defaultThinkingLevel', String(v), 'set the default thinking'))"
          />
        </SettingRow>
      </div>

      <div>
        <h3 class="mb-2 text-sm font-medium text-muted">
          Roles
        </h3>
        <div class="set-card">
          <SettingRow
            v-for="r in rows"
            :id="`role-${r.role}`"
            :key="r.role"
            :label="r.role"
            :description="r.description"
          >
            <ModelSelect
              :model-value="r.model"
              empty-label="Not set"
              empty-description="omp picks for this role"
              @update:model-value="v => setRole(r.role, v, v ? r.level : undefined)"
            />
            <USelect
              :model-value="r.level ?? INHERIT"
              :items="levelItems"
              :disabled="!r.model"
              class="w-28"
              :aria-label="`Thinking for ${r.role}`"
              @update:model-value="v => setRole(r.role, r.model, v === INHERIT ? undefined : String(v))"
            />
          </SettingRow>
        </div>
      </div>

      <div id="setting-model-presets">
        <div class="mb-2 flex items-center gap-2">
          <h3 class="flex-1 text-sm font-medium text-muted">
            Presets
          </h3>
          <UButton
            label="Save current roles as preset…"
            icon="i-lucide-bookmark-plus"
            size="sm"
            variant="soft"
            :disabled="!Object.keys(roles).length"
            @click="saveAs"
          />
        </div>
        <p
          v-if="!Object.keys(presets).length"
          class="text-sm text-dimmed"
        >
          No presets yet. A preset keeps a set of role models to switch back to, like omp's /modelpreset.
        </p>
        <div
          v-else
          class="set-card"
        >
          <div
            v-for="(p, name) in presets"
            :key="name"
            v-menu="() => [[{ label: 'Apply', disabled: !!saving, onSelect: () => apply(String(name), p) }, { label: 'Delete', disabled: !!saving, onSelect: () => remove(String(name)) }], [copyItem('Copy name', String(name))]]"
            class="flex items-center gap-4 py-3"
          >
            <div class="min-w-0 flex-1">
              <div class="truncate text-sm font-medium text-highlighted">
                {{ name }}
              </div>
              <p class="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted">
                <span
                  v-for="(selector, role) in p.modelRoles"
                  :key="role"
                  :title="selector"
                >{{ role }} <span class="font-mono text-dimmed">{{ short(selector) }}</span></span>
                <span v-if="p.defaultThinkingLevel">thinking <span class="font-mono text-dimmed">{{ p.defaultThinkingLevel }}</span></span>
                <span v-if="!Object.keys(p.modelRoles).length && !p.defaultThinkingLevel">Empty</span>
              </p>
            </div>
            <UButton
              label="Apply"
              size="sm"
              variant="soft"
              :disabled="!!saving"
              @click="apply(String(name), p)"
            />
            <UButton
              label="Delete"
              size="sm"
              color="neutral"
              variant="ghost"
              :disabled="!!saving"
              :aria-label="`Delete the preset ${name}`"
              @click="remove(String(name))"
            />
          </div>
        </div>
      </div>
    </template>
  </SettingsSection>
</template>
