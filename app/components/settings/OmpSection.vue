<script setup lang="ts">
// Settings › omp settings: omp's own config (`omp config list --json`, about 690 keys). A short
// card of the ones that matter most for context, then every key, searchable and grouped by its
// first segment. Only open groups (or search matches, capped) are rendered. Every change runs
// `omp config set` and shows what omp stored; omp validates, and its refusal is shown as it is.
import type { DropdownMenuItem } from '@nuxt/ui'
import ExtendedContext from './ExtendedContext.vue'
import MethodOrder from './MethodOrder.vue'
import { errorText } from '~/utils/background'
import { configArg, configGroup } from '~/utils/omp/config'
import { host } from '~/utils/omp/host'
import type { OmpConfigEntry } from '~/utils/omp/types'

const toast = useToast()
function showContext() {
  const el = document.getElementById('setting-extended-context')
  el?.focus({ preventScroll: true })
  el?.scrollIntoView({ block: 'center' })
}

const config = ref<Record<string, OmpConfigEntry>>()
const loading = ref(false)
const loadError = ref<string>()
async function load() {
  loading.value = true
  try {
    config.value = await host.ompConfigList()
    loadError.value = undefined
    drafts.value = {}
  }
  catch (e) {
    loadError.value = errorText(e)
  }
  finally {
    loading.value = false
  }
}
onMounted(load)

/** Keys being written right now. */
const saving = ref(new Set<string>())
/** Text typed but not yet stored, by key (strings, numbers and JSON). */
const drafts = ref<Record<string, string>>({})

async function run(key: string, task: () => Promise<OmpConfigEntry>, what: string) {
  saving.value = new Set([...saving.value, key])
  let keep = false
  try {
    const entry = await task()
    if (config.value) config.value[key] = entry
  }
  catch (e) {
    toast.add({ title: `Couldn't ${what} ${key}`, description: errorText(e), color: 'error' })
    // A refused one-line value goes back to what omp holds; typed JSON stays, to be fixed.
    keep = isJson(config.value?.[key] ?? { type: 'string', description: '' })
  }
  finally {
    if (!keep) {
      const { [key]: _, ...rest } = drafts.value
      drafts.value = rest
    }
    const next = new Set(saving.value)
    next.delete(key)
    saving.value = next
  }
}
const set = (key: string, value: unknown) => run(key, () => host.ompConfigSet(key, configArg(config.value?.[key]?.type ?? 'string', value)), 'change')
const reset = (key: string) => run(key, () => host.ompConfigReset(key), 'reset')

const isJson = (e: OmpConfigEntry) => e.type === 'array' || e.type === 'record'
/** A stored value as the text its editor shows. */
function shown(e: OmpConfigEntry): string {
  if (e.value === undefined || e.value === null) return ''
  return isJson(e) ? JSON.stringify(e.value, null, 2) : String(e.value)
}
const text = (key: string, e: OmpConfigEntry) => drafts.value[key] ?? shown(e)
const dirty = (key: string, e: OmpConfigEntry) => drafts.value[key] !== undefined && drafts.value[key] !== shown(e)

/** Store a typed string or number, if it changed. An emptied number is left as it was. */
function commit(key: string, e: OmpConfigEntry) {
  if (!dirty(key, e)) return
  const draft = drafts.value[key]!
  if (e.type === 'number' && (draft.trim() === '' || !Number.isFinite(Number(draft)))) {
    const { [key]: _, ...rest } = drafts.value
    drafts.value = rest
    return
  }
  void set(key, e.type === 'number' ? draft.trim() : draft)
}

function commitJson(key: string, e: OmpConfigEntry) {
  const draft = drafts.value[key] ?? ''
  try {
    const parsed: unknown = JSON.parse(draft)
    const fits = e.type === 'array' ? Array.isArray(parsed) : !!parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    if (!fits) throw new Error(e.type === 'array' ? 'This setting is a list: [ … ]' : 'This setting is an object: { … }')
    void set(key, JSON.stringify(parsed))
  }
  catch (err) {
    toast.add({ title: 'That isn\'t valid JSON', description: errorText(err), color: 'error' })
  }
}

/** What an enum accepts, asked once per key when its menu first opens. */
const options = ref<Record<string, string[]>>({})
const asking = new Set<string>()
async function askOptions(key: string) {
  if (options.value[key] || asking.has(key) || config.value?.[key]?.type !== 'enum') return
  asking.add(key)
  try {
    options.value = { ...options.value, [key]: await host.ompConfigOptions(key) }
  }
  catch (e) {
    toast.add({ title: `Couldn't list the choices for ${key}`, description: errorText(e), color: 'error' })
  }
  finally {
    asking.delete(key)
  }
}
function enumItems(key: string, e: OmpConfigEntry): string[] {
  const current = typeof e.value === 'string' && e.value ? [e.value] : []
  const known = options.value[key]
  return known?.length ? [...known, ...current.filter(c => !known.includes(c))] : current
}

/** Enter commits like leaving the field does: blurring fires `change`. */
const blur = (e: Event) => (e.target as HTMLElement | null)?.blur()

/** Values someone else shouldn't read over a shoulder. */
const secret = (key: string) => /token|secret|password|apikey|api_key|credential/i.test(key)
const menu = (key: string): DropdownMenuItem[] => [{ label: 'Reset to omp\'s default', icon: 'i-lucide-rotate-ccw', onSelect: () => void reset(key) }]

// ── Context: the curated card ──
const flag = (key: string) => config.value?.[key]?.value === true
const THRESHOLD = 'compaction.thresholdPercent'
const threshold = computed(() => {
  const v = config.value?.[THRESHOLD]?.value
  return typeof v === 'number' && v >= 0 ? v : undefined
})
function commitThreshold() {
  const draft = drafts.value[THRESHOLD]
  if (draft === undefined) return
  const n = Number(draft)
  const { [THRESHOLD]: _, ...rest } = drafts.value
  if (draft.trim() === '' || n === threshold.value) return void (drafts.value = rest)
  if (!Number.isInteger(n) || n < 10 || n > 95) {
    drafts.value = rest
    return void toast.add({ title: 'Choose a whole number from 10 to 95', description: 'Or use Default to let omp decide.', color: 'error' })
  }
  void set(THRESHOLD, n)
}

const ORDER = 'compaction.methodOrder'
const order = computed(() => {
  const v = config.value?.[ORDER]?.value
  return Array.isArray(v) ? v.filter((m): m is string => typeof m === 'string') : []
})
const KEEP = 'compaction.keepRecentTokens'
const kept = computed(() => {
  const v = config.value?.[KEEP]?.value
  return typeof v === 'number' ? v : undefined
})
/** Typed in thousands. */
function commitKept() {
  const draft = drafts.value[KEEP]
  if (draft === undefined) return
  const n = Math.round(Number(draft) * 1000)
  const { [KEEP]: _, ...rest } = drafts.value
  drafts.value = rest
  if (draft.trim() === '' || n === kept.value) return
  if (!(n >= 1000 && n <= 500_000)) return void toast.add({ title: 'Choose from 1 to 500 thousand tokens', color: 'error' })
  void set(KEEP, n)
}

// ── All settings ──
type Row = [key: string, entry: OmpConfigEntry]
const query = ref('')
const MAX_MATCHES = 60
const all = computed<Row[]>(() => Object.entries(config.value ?? {}))
const matches = computed<Row[]>(() => {
  const words = query.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  return all.value.filter(([k, e]) => {
    const hay = `${k} ${e.description}`.toLowerCase()
    return words.every(w => hay.includes(w))
  })
})
const groups = computed(() => {
  const by = new Map<string, Row[]>()
  for (const row of all.value) {
    const g = configGroup(row[0])
    by.set(g, [...(by.get(g) ?? []), row])
  }
  return [...by.entries()].sort(([a], [b]) => (a === 'general' ? -1 : b === 'general' ? 1 : a.localeCompare(b)))
})
const open = ref(new Set<string>())
function toggle(group: string) {
  const next = new Set(open.value)
  if (!next.delete(group)) next.add(group)
  open.value = next
}
/** What is on screen: search matches (capped), else the rows of the open groups. */
const sections = computed<{ group?: string, count?: number, rows: Row[] }[]>(() => {
  if (query.value.trim()) return [{ rows: matches.value.slice(0, MAX_MATCHES) }]
  return groups.value.map(([group, rows]) => ({ group, count: rows.length, rows: open.value.has(group) ? rows : [] }))
})
</script>

<template>
  <SettingsSection
    title="omp settings"
    description="These are omp's own settings, shared with the terminal. New sessions use them."
  >
    <template #actions>
      <UButton
        label="Reload"
        icon="i-lucide-refresh-cw"
        size="sm"
        variant="ghost"
        :loading="loading"
        @click="load"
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
    <template v-if="config">
      <div>
        <h3 class="mb-2 text-sm font-medium text-muted">
          Context
        </h3>
        <div class="set-card">
          <ExtendedContext v-model="config.extendedContext" />
          <SettingRow
            id="compaction-enabled"
            label="Compact automatically"
            description="Summarise older messages when the conversation gets too large."
          >
            <USwitch
              :model-value="flag('compaction.enabled')"
              :disabled="saving.has('compaction.enabled')"
              aria-label="Compact automatically"
              @update:model-value="v => set('compaction.enabled', v)"
            />
          </SettingRow>
          <SettingRow
            id="compaction-threshold"
            label="Compact at"
            description="omp summarises the conversation when it fills this much of the model's context."
          >
            <UButton
              v-if="threshold !== undefined"
              label="Default"
              size="sm"
              color="neutral"
              variant="ghost"
              :disabled="saving.has(THRESHOLD)"
              @click="reset(THRESHOLD)"
            />
            <UInput
              :model-value="drafts[THRESHOLD] ?? (threshold === undefined ? '' : String(threshold))"
              type="number"
              :min="10"
              :max="95"
              :step="5"
              placeholder="omp default"
              class="w-36"
              :disabled="saving.has(THRESHOLD)"
              aria-label="Compact at, percent"
              @update:model-value="v => (drafts[THRESHOLD] = String(v ?? ''))"
              @change="commitThreshold"
              @keydown.enter="blur"
            >
              <template #trailing>
                <span class="text-sm text-dimmed">%</span>
              </template>
            </UInput>
          </SettingRow>
          <SettingRow
            id="compaction-idle"
            label="Compact while idle"
            description="In omp’s own terminal. ompi’s sessions never compact while you’re away."
          >
            <USwitch
              :model-value="flag('compaction.idleEnabled')"
              :disabled="saving.has('compaction.idleEnabled')"
              aria-label="Compact while idle"
              @update:model-value="v => set('compaction.idleEnabled', v)"
            />
          </SettingRow>
          <SettingRow
            id="compaction-mid-turn"
            label="Compact mid-turn"
            description="Check the threshold between tool calls too, not only between turns."
          >
            <USwitch
              :model-value="flag('compaction.midTurnEnabled')"
              :disabled="saving.has('compaction.midTurnEnabled')"
              aria-label="Compact mid-turn"
              @update:model-value="v => set('compaction.midTurnEnabled', v)"
            />
          </SettingRow>
          <SettingRow
            id="compaction-keep"
            label="Keep recent messages"
            description="How much of the newest conversation stays word for word."
          >
            <UInput
              :model-value="drafts[KEEP] ?? (kept === undefined ? '' : String(kept / 1000))"
              type="number"
              :min="1"
              :max="500"
              class="w-36"
              :ui="{ base: 'pe-20' }"
              :disabled="saving.has(KEEP)"
              aria-label="Recent messages kept, thousands of tokens"
              @update:model-value="v => (drafts[KEEP] = String(v ?? ''))"
              @change="commitKept"
              @keydown.enter="blur"
            >
              <template #trailing>
                <span class="text-sm text-dimmed">k tokens</span>
              </template>
            </UInput>
          </SettingRow>
          <SettingRow
            id="compaction-methods"
            label="Ways to compact"
            description="omp takes the first that works for the model, from the top."
            stacked
          >
            <div class="w-full">
              <MethodOrder
                :order="order"
                :disabled="saving.has(ORDER)"
                @change="next => set(ORDER, JSON.stringify(next))"
              />
              <UButton
                label="Back to omp’s order"
                size="xs"
                color="neutral"
                variant="link"
                class="mt-1 px-0"
                :disabled="saving.has(ORDER)"
                @click="reset(ORDER)"
              />
            </div>
          </SettingRow>
        </div>
      </div>

      <div id="setting-omp-all">
        <h3 class="mb-2 text-sm font-medium text-muted">
          All settings
        </h3>
        <UInput
          v-model="query"
          icon="i-lucide-search"
          :placeholder="`Search ${all.length} settings`"
          class="mb-3 w-full"
          aria-label="Search omp settings"
          @keydown.esc="query = ''"
        />
        <p
          v-if="query.trim() && !matches.length"
          class="text-sm text-dimmed"
        >
          No setting matches "{{ query.trim() }}".
        </p>
        <div
          v-else
          class="set-card list"
        >
          <div
            v-for="s in sections"
            :key="s.group ?? 'matches'"
          >
            <button
              v-if="s.group"
              type="button"
              class="grp"
              :aria-expanded="open.has(s.group)"
              @click="toggle(s.group)"
            >
              <UIcon
                name="i-lucide-chevron-right"
                class="size-4 shrink-0 text-dimmed transition-transform duration-150 ease-out"
                :class="{ 'rotate-90': open.has(s.group) }"
              />
              <span class="flex-1 truncate font-mono text-sm text-highlighted">{{ s.group }}</span>
              <span class="num text-xs text-dimmed">{{ s.count }}</span>
            </button>
            <div
              v-if="s.rows.length"
              class="rows"
              :class="{ nested: !!s.group }"
            >
              <div
                v-for="[key, e] in s.rows"
                :key="key"
                class="row"
                :class="{ stacked: isJson(e) && !e.redacted }"
              >
                <div class="min-w-0 flex-1">
                  <div class="break-all font-mono text-[13px] text-highlighted">
                    {{ key }}
                  </div>
                  <p
                    v-if="e.description"
                    class="mt-0.5 text-xs text-muted"
                  >
                    <template v-if="key === 'steeringTarget'">
                      In the omp terminal, Enter either steers the running turn or asks on the side. In ompi, start with ? to ask on the side, then choose whether to send the suggestion.
                    </template>
                    <template v-else>
                      {{ e.description }}
                    </template>
                  </p>
                </div>
                <div class="ctl">
                  <UButton
                    v-if="key === 'extendedContext'"
                    label="Extended context…"
                    variant="ghost"
                    size="sm"
                    @click="showContext"
                  />
                  <span
                    v-else-if="e.redacted"
                    class="text-sm text-dimmed"
                  >hidden</span>
                  <USwitch
                    v-else-if="e.type === 'boolean'"
                    :model-value="e.value === true"
                    :disabled="saving.has(key)"
                    :aria-label="key"
                    @update:model-value="v => set(key, v)"
                  />
                  <USelect
                    v-else-if="e.type === 'enum'"
                    :model-value="typeof e.value === 'string' && e.value ? e.value : undefined"
                    :items="enumItems(key, e)"
                    :loading="saving.has(key)"
                    placeholder="not set"
                    size="sm"
                    class="w-40"
                    :aria-label="key"
                    @update:open="o => o && askOptions(key)"
                    @update:model-value="v => v !== e.value && set(key, v)"
                  />
                  <template v-else-if="isJson(e)">
                    <UTextarea
                      :model-value="text(key, e)"
                      :rows="1"
                      :maxrows="12"
                      autoresize
                      size="sm"
                      class="min-w-0 flex-1 font-mono"
                      spellcheck="false"
                      :disabled="saving.has(key)"
                      :aria-label="key"
                      @update:model-value="v => (drafts[key] = String(v ?? ''))"
                    />
                    <UButton
                      label="Save"
                      size="sm"
                      variant="soft"
                      class="self-start"
                      :disabled="!dirty(key, e)"
                      :loading="saving.has(key)"
                      @click="commitJson(key, e)"
                    />
                  </template>
                  <UInput
                    v-else
                    :model-value="text(key, e)"
                    :type="e.type === 'number' ? 'number' : secret(key) ? 'password' : 'text'"
                    :placeholder="e.value === undefined ? 'not set' : undefined"
                    size="sm"
                    :class="e.type === 'number' ? 'w-28' : 'w-44'"
                    :disabled="saving.has(key)"
                    :aria-label="key"
                    @update:model-value="v => (drafts[key] = String(v ?? ''))"
                    @change="commit(key, e)"
                    @keydown.enter="blur"
                  />
                  <UDropdownMenu
                    v-if="!e.redacted && key !== 'extendedContext'"
                    :items="menu(key)"
                  >
                    <UButton
                      icon="i-lucide-ellipsis"
                      size="xs"
                      color="neutral"
                      variant="ghost"
                      class="self-start"
                      :aria-label="`More for ${key}`"
                    />
                  </UDropdownMenu>
                </div>
              </div>
            </div>
          </div>
          <p
            v-if="query.trim() && matches.length > MAX_MATCHES"
            class="py-2 text-sm text-dimmed"
          >
            {{ matches.length - MAX_MATCHES }} more, keep typing.
          </p>
        </div>
      </div>
    </template>
  </SettingsSection>
</template>

<style scoped>
.grp {
  display: flex;
  align-items: center;
  gap: 10px;
  width: calc(100% + 16px);
  margin: 0 -8px;
  padding: 7px 8px;
  text-align: left;
  border-radius: 8px;
  transition: background-color .15s ease-out;
}
.grp:hover { background: var(--ui-bg-elevated); }
.grp:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
.rows.nested { margin: 0 0 6px 26px; }
.row { display: flex; align-items: center; gap: 20px; padding: 10px 0; }
.row + .row { border-top: 1px solid var(--ui-border-muted); }
.row.stacked { flex-direction: column; align-items: stretch; gap: 8px; }
.ctl { display: flex; flex: none; align-items: center; gap: 6px; }
.stacked .ctl { align-items: flex-start; }
@container preferences (width < 520px) {
  .rows.nested { margin-left: 0; }
  .row { flex-direction: column; align-items: stretch; gap: 8px; }
  .ctl { flex-wrap: wrap; }
}
</style>
