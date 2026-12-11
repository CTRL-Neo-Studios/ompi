<script setup lang="ts">
// Settings › Plugins (plans/W21-plugins.md, W22-marketplace.md): Installed, the plugins omp has,
// each with its switch, a row opening its features, its settings and what can be done with it;
// and Find (`PluginsFind`). Everything goes through omp's `omp plugin` CLI, which checks and
// stores it, and what shows is what omp has afterwards. A change reaches open sessions through
// `usePluginChanges`. Plugins made in Creator Mode (plans/W24-creator-mode.md) say so, and are
// changed by asking omp again (Make a plugin…, Change it…).
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import { errorText } from '~/utils/background'
import { copyItem, revealItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import { host } from '~/utils/omp/host'
import { featuresOn, pluginParts, runsCode, settingArg, splitName } from '~/utils/omp/plugins'
import type { DoctorCheck, Marketplace, MarketplacePlugin, NpmPlugin, PluginFeatures, PluginList, PluginSetting, PluginSettings, PluginUpdate } from '~/utils/omp/plugins'

const toast = useToast()
const { restartWanted, restarting, changed, restartSessions, part } = usePluginChanges()
const restartActions = computed(() => [
  { label: restarting.value ? 'Restarting…' : 'Restart them', color: 'warning' as const, variant: 'solid' as const, size: 'sm' as const, loading: restarting.value, onClick: () => void restartSessions().catch(e => toast.add({ title: 'Couldn\'t restart the sessions', description: errorText(e), color: 'error' })) },
  { label: 'Later', color: 'neutral' as const, variant: 'ghost' as const, size: 'sm' as const, disabled: restarting.value, onClick: () => void (restartWanted.value = false) },
])

const list = ref<PluginList>()
const loadError = ref<string>()
async function load(): Promise<void> {
  try {
    list.value = await host.pluginList()
    loadError.value = undefined
  }
  catch (e) {
    loadError.value = errorText(e)
  }
}
/** The marketplaces added, with their catalogs: Find lists them; Installed takes descriptions. */
const markets = ref<Marketplace[]>()
async function loadMarkets(): Promise<void> {
  markets.value = await host.marketplaces().catch(() => markets.value ?? [])
}
onMounted(() => Promise.all([load(), loadMarkets()]))
/** Made in Creator Mode: the host names its folder, found by its real path. */
const isMade = (p: NpmPlugin) => !!p.madeIn
const report = useReport()
const empty = computed(() => !!list.value && !list.value.npm.length && !list.value.marketplace.length)
/** A marketplace plugin's catalog entry, for its description. */
function entryOf(id: string) {
  const [name, market] = [id.slice(0, id.lastIndexOf('@')), id.slice(id.lastIndexOf('@') + 1)]
  return markets.value?.find(m => m.name === market)?.plugins.find(p => p.name === name)
}

async function onInstalled(next: PluginList, code: boolean): Promise<void> {
  list.value = next
  await changed(code)
}
/** Show an installed plugin from Find: its row in Installed, opened. */
async function showInstalled(name: string): Promise<void> {
  part.value = 'installed'
  const p = list.value?.npm.find(x => x.name === name)
  if (p && open.value !== name) await toggle(p)
  await nextTick()
  document.getElementById(`setting-plugin-${name}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
}

// ── Updates (W22 §3.5): asked for, never in the background ──────────────────────────────────
const updates = ref<PluginUpdate[]>()
const checkingUpdates = ref(false)
async function checkUpdates(): Promise<void> {
  checkingUpdates.value = true
  try {
    updates.value = await host.pluginUpdates()
    if (!updates.value.length) toast.add({ title: 'Every plugin is up to date', icon: 'i-lucide-check' })
    await loadMarkets()
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t check for updates', description: errorText(e), color: 'error' })
  }
  finally {
    checkingUpdates.value = false
  }
}
const updateOf = (id: string) => updates.value?.find(u => u.id === id)
const settle = (id: string) => (updates.value = updates.value?.filter(u => u.id !== id))

async function upgradeMarketplace(m: MarketplacePlugin): Promise<void> {
  const next = await act(m.id, 'upgrade', () => host.marketplaceUpgrade(m.id))
  if (!next) return
  list.value = next
  settle(m.id)
  await changed(true)
}
/** The marketplace plugin whose removal is being asked about. */
const removingId = ref<string>()
async function removeMarketplacePlugin(m: MarketplacePlugin): Promise<void> {
  removingId.value = undefined
  const next = await act(m.id, 'remove', () => host.pluginUninstall(m.id))
  if (!next) return
  list.value = next
  settle(m.id)
  await changed(true)
}

/** What runs now, by plugin (or `plugin#setting`): "switch", "features", "upgrade"… */
const busy = ref<Record<string, string>>({})
/** What failed, in omp's words, by the same key; shown until dismissed or the next try. */
const failed = ref<Record<string, string>>({})
const without = (r: Record<string, string>, key: string) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== key))
async function act<T>(key: string, what: string, fn: () => Promise<T>): Promise<T | undefined> {
  busy.value = { ...busy.value, [key]: what }
  failed.value = without(failed.value, key)
  try {
    return await fn()
  }
  catch (e) {
    failed.value = { ...failed.value, [key]: errorText(e) }
  }
  finally {
    busy.value = without(busy.value, key)
  }
}

// ── A plugin opened ─────────────────────────────────────────────────────────────────────────
const open = ref<string>()
const confirming = ref(false)
const features = ref<Record<string, PluginFeatures>>({})
const settings = ref<Record<string, PluginSettings>>({})
/** What the fields hold, by plugin and key; a secret's is empty until something is typed. */
const drafts = ref<Record<string, Record<string, unknown>>>({})
function keep(name: string, s: PluginSettings): void {
  settings.value = { ...settings.value, [name]: s }
  drafts.value = { ...drafts.value, [name]: { ...s.settings } }
}
async function toggle(p: NpmPlugin): Promise<void> {
  confirming.value = false
  if (open.value === p.name) return void (open.value = undefined)
  open.value = p.name
  await act(p.name, 'load', async () => {
    const [f, s] = await Promise.all([
      p.manifest.features ? host.pluginFeatures(p.name) : undefined,
      p.manifest.settings ? host.pluginSettings(p.name) : undefined,
    ])
    if (f) features.value = { ...features.value, [p.name]: f }
    if (s) keep(p.name, s)
  })
}

async function setEnabled(p: NpmPlugin, on: boolean): Promise<void> {
  const next = await act(p.name, 'switch', () => host.pluginSetEnabled(p.name, on))
  if (!next) return
  list.value = next
  await changed(runsCode(p.manifest))
}
async function setMarketplaceEnabled(m: MarketplacePlugin, on: boolean): Promise<void> {
  const next = await act(m.id, 'switch', () => host.pluginSetEnabled(m.id, on, m.scope))
  if (!next) return
  list.value = next
  // Its manifest isn't listed, so whether it runs code isn't known: assume it does.
  await changed(true)
}

const featureOn = (p: NpmPlugin, f: string) => featuresOn(p.manifest, features.value[p.name]?.enabledFeatures ?? p.enabledFeatures).includes(f)
async function setFeature(p: NpmPlugin, f: string, on: boolean): Promise<void> {
  const now = featuresOn(p.manifest, features.value[p.name]?.enabledFeatures ?? p.enabledFeatures)
  const next = await act(p.name, 'features', () => host.pluginSetFeatures(p.name, on ? [...now, f] : now.filter(x => x !== f)))
  if (!next) return
  features.value = { ...features.value, [p.name]: next }
  await load()
  await changed(runsCode(p.manifest))
}

const settingKey = (p: NpmPlugin, key: string) => `${p.name}#${key}`
const draft = (p: NpmPlugin, key: string) => drafts.value[p.name]?.[key]
/** A field's value as its control shows it: what is stored or typed, else the default. */
const shownBool = (p: NpmPlugin, key: string, s: PluginSetting) => Boolean(draft(p, key) ?? s.default ?? false)
function shownEnum(p: NpmPlugin, key: string, s: PluginSetting): string | undefined {
  const v = draft(p, key) ?? s.default
  return typeof v === 'string' ? v : undefined
}
function shownText(p: NpmPlugin, key: string): string {
  const v = draft(p, key)
  return v === undefined || v === null ? '' : String(v)
}
function setDraft(p: NpmPlugin, key: string, v: unknown): void {
  drafts.value = { ...drafts.value, [p.name]: { ...drafts.value[p.name], [key]: v } }
}
/** Store what the field holds; emptied, the setting goes back to its default. */
async function save(p: NpmPlugin, key: string, value = draft(p, key)): Promise<void> {
  const stored = settings.value[p.name]?.settings[key]
  const secret = p.manifest.settings?.[key]?.secret
  if (!secret && value === stored) return
  if (secret && (value === undefined || value === '')) return
  const next = await act(settingKey(p, key), 'save', () => host.pluginSetSetting(p.name, key, value === '' || value === undefined ? null : settingArg(value)))
  if (!next) return
  keep(p.name, next)
  await changed(runsCode(p.manifest))
}
async function clearSetting(p: NpmPlugin, key: string): Promise<void> {
  const next = await act(settingKey(p, key), 'save', () => host.pluginSetSetting(p.name, key, null))
  if (!next) return
  keep(p.name, next)
  await changed(runsCode(p.manifest))
}
/** What a setting falls back to, for its field's placeholder. */
function fallback(s: PluginSetting): string | undefined {
  const parts = [s.default !== undefined ? `Default: ${String(s.default)}` : undefined, s.env ? `else $${s.env}` : undefined].filter(Boolean)
  return parts.length ? parts.join(', ') : undefined
}
const limits = (s: PluginSetting) => [s.min !== undefined ? `at least ${s.min}` : '', s.max !== undefined ? `at most ${s.max}` : ''].filter(Boolean).join(', ')

async function upgrade(p: NpmPlugin): Promise<void> {
  const r = await act(p.name, 'upgrade', () => host.pluginUpgrade(p.name))
  if (!r) return
  toast.add(r.changed
    ? { title: `${p.name} upgraded`, description: `${r.from ?? '?'} → ${r.to}`, icon: 'i-lucide-check' }
    : { title: `${p.name} is up to date`, description: `Version ${r.to} is the newest.`, icon: 'i-lucide-check' })
  settle(p.name)
  if (!r.changed) return
  await load()
  await changed(runsCode(p.manifest))
}
async function remove(p: NpmPlugin, files = false): Promise<void> {
  confirming.value = false
  const next = await act(p.name, 'remove', () => host.pluginUninstall(p.name))
  if (!next) return
  list.value = next
  open.value = undefined
  if (files && p.madeIn) await host.madeRemove(p.madeIn).catch(report(`delete ${p.name}'s files`))
  await changed(runsCode(p.manifest))
}

// ── Checks (`omp plugin doctor`) ────────────────────────────────────────────────────────────
const checks = ref<DoctorCheck[]>()
const checking = ref<'check' | 'fix'>()
async function check(fix = false): Promise<void> {
  checking.value = fix ? 'fix' : 'check'
  try {
    checks.value = await host.pluginDoctor(fix)
    if (fix) await load()
  }
  catch (e) {
    toast.add({ title: fix ? 'Couldn\'t fix the plugins' : 'Couldn\'t check the plugins', description: errorText(e), color: 'error' })
  }
  finally {
    checking.value = undefined
  }
}
const problems = computed(() => checks.value?.filter(c => c.status !== 'ok') ?? [])
/** A check about the plugins folder, not one plugin. */
const general = computed(() => problems.value.filter(c => !c.name.startsWith('plugin:')))
const checkOf = (name: string) => problems.value.find(c => c.name === `plugin:${name}`)

const npmMenu = (p: NpmPlugin): MenuItems => [
  [
    { label: open.value === p.name ? 'Close' : 'Open', onSelect: () => toggle(p) },
    ...busy.value[p.name] ? [] : [{ label: p.enabled ? 'Turn off' : 'Turn on', onSelect: () => setEnabled(p, !p.enabled) }],
    isMade(p)
      ? { label: 'Change it…', icon: 'i-lucide-wand-sparkles', onSelect: () => newCreatorConversation(`Change the plugin in ${p.madeIn}: `) }
      : { label: 'Upgrade', icon: 'i-lucide-arrow-up-circle', disabled: !!busy.value[p.name], onSelect: () => upgrade(p) },
    { label: 'Remove…', icon: 'i-lucide-trash-2', disabled: !!busy.value[p.name], onSelect: () => {
      if (open.value !== p.name) void toggle(p)
      confirming.value = true
    } },
  ],
  [revealItem(p.path), copyItem('Copy name', p.name)],
]
const marketMenu = (m: MarketplacePlugin): MenuItems => [
  [
    ...updateOf(m.id) ? [{ label: 'Upgrade', onSelect: () => upgradeMarketplace(m) }] : [],
    ...busy.value[m.id] ? [] : [{ label: m.entries[0]?.enabled !== false ? 'Turn off' : 'Turn on', onSelect: () => setMarketplaceEnabled(m, m.entries[0]?.enabled === false) }],
    { label: 'Remove…', icon: 'i-lucide-trash-2', disabled: !!busy.value[m.id], onSelect: () => (removingId.value = m.id) },
  ],
  [copyItem('Copy name', m.id)],
]
</script>

<template>
  <SettingsSection
    title="Plugins"
    description="Packages that add skills, commands, tools and extensions to omp, for every project. Changes go to open sessions at once; extensions and tools need the session to restart."
  >
    <template
      v-if="part === 'installed'"
      #actions
    >
      <UButton
        label="Check for updates"
        icon="i-lucide-refresh-cw"
        size="sm"
        color="neutral"
        variant="ghost"
        :loading="checkingUpdates"
        :disabled="!list || empty"
        @click="checkUpdates"
      />
      <UButton
        label="Make a plugin…"
        icon="i-lucide-wand-sparkles"
        size="sm"
        color="neutral"
        variant="ghost"
        title="Ask omp for a plugin, in Creator Mode"
        @click="newCreatorConversation().catch(report('start Creator Mode'))"
      />
      <UButton
        label="Check"
        icon="i-lucide-stethoscope"
        size="sm"
        variant="soft"
        :loading="checking === 'check'"
        :disabled="!list || empty"
        @click="check()"
      />
    </template>

    <UTabs
      v-model="part"
      :items="[{ label: 'Installed', value: 'installed', badge: updates?.length ? String(updates.length) : undefined }, { label: 'Find', value: 'find' }]"
      :content="false"
      size="sm"
      class="w-56"
    />

    <UAlert
      v-if="restartWanted || restarting"
      color="warning"
      variant="subtle"
      icon="i-lucide-rotate-cw"
      title="Open sessions keep the plugins' old extensions and tools until they restart."
      description="A session restarts on the same conversation; one in the middle of a turn restarts when the turn ends."
      :actions="restartActions"
    />
    <template v-if="part === 'installed'">
      <UAlert
        v-if="loadError"
        color="error"
        variant="subtle"
        icon="i-lucide-circle-alert"
        title="Couldn't list the plugins"
        :description="loadError"
      />
      <p
        v-else-if="empty"
        class="text-sm text-dimmed"
      >
        No plugins installed. Plugins add skills, commands and tools to omp.
      </p>
      <div
        v-if="checks"
        class="text-sm"
        role="status"
      >
        <p
          v-if="!problems.length"
          class="flex items-center gap-2 text-muted"
        >
          <UIcon
            name="i-lucide-check"
            class="size-4 text-success"
          />
          Every check passed.
        </p>
        <template v-else>
          <p
            v-for="c in general"
            :key="c.name"
            class="flex items-start gap-2"
          >
            <UIcon
              name="i-lucide-circle-alert"
              class="mt-0.5 size-4 shrink-0"
              :class="c.status === 'error' ? 'text-error' : 'text-warning'"
            />
            <span class="text-muted">{{ c.name.replaceAll('_', ' ') }}: {{ c.message }}</span>
          </p>
          <UButton
            label="Let omp fix these"
            size="xs"
            variant="soft"
            class="mt-2"
            :loading="checking === 'fix'"
            @click="check(true)"
          />
        </template>
      </div>

      <div
        v-if="list && !empty"
        class="set-card list"
      >
        <div
          v-for="p in list.npm"
          :id="`setting-plugin-${p.name}`"
          :key="p.name"
        >
          <div class="flex items-center">
            <button
              v-menu="() => npmMenu(p)"
              type="button"
              class="plug"
              :aria-expanded="open === p.name"
              @click="toggle(p)"
            >
              <UIcon
                name="i-lucide-package"
                class="size-4 shrink-0 text-dimmed"
              />
              <span class="min-w-0 flex-1">
                <span class="flex items-center gap-2">
                  <span
                    class="truncate text-sm font-medium"
                    :class="p.enabled ? 'text-highlighted' : 'text-muted'"
                  ><span class="font-normal text-dimmed">{{ splitName(p.name).scope }}</span>{{ splitName(p.name).rest }}</span>
                  <span class="num shrink-0 text-xs text-dimmed">{{ p.version }}<span
                    v-if="updateOf(p.name)"
                    class="text-primary"
                  > → {{ updateOf(p.name)!.to }}</span></span>
                  <UBadge
                    v-if="isMade(p)"
                    label="Made here"
                    size="sm"
                    variant="subtle"
                    color="neutral"
                  />
                  <UIcon
                    v-if="checkOf(p.name)"
                    name="i-lucide-circle-alert"
                    class="size-3.5 shrink-0"
                    :class="checkOf(p.name)!.status === 'error' ? 'text-error' : 'text-warning'"
                  />
                </span>
                <span
                  v-if="p.description"
                  class="block truncate text-xs text-muted"
                >{{ p.description }}</span>
                <span
                  v-if="pluginParts(p.manifest).length"
                  class="block truncate text-xs text-dimmed"
                >Adds {{ pluginParts(p.manifest).join(', ') }}</span>
              </span>
              <UIcon
                name="i-lucide-chevron-right"
                class="size-4 shrink-0 text-dimmed transition-transform duration-150 ease-out"
                :class="{ 'rotate-90': open === p.name }"
              />
            </button>
            <USwitch
              :model-value="p.enabled"
              :loading="busy[p.name] === 'switch'"
              :disabled="!!busy[p.name]"
              class="ms-3 shrink-0"
              :aria-label="`${p.enabled ? 'Turn off' : 'Turn on'} ${p.name}`"
              @update:model-value="setEnabled(p, $event)"
            />
          </div>

          <p
            v-if="checkOf(p.name)"
            class="note"
          >
            {{ checkOf(p.name)!.message }}
          </p>
          <div
            v-if="failed[p.name]"
            class="note flex items-start gap-2 text-error"
            role="alert"
          >
            <span class="min-w-0 flex-1 whitespace-pre-wrap break-words">{{ failed[p.name] }}</span>
            <UButton
              icon="i-lucide-x"
              size="xs"
              color="neutral"
              variant="ghost"
              aria-label="Dismiss"
              @click="failed = without(failed, p.name)"
            />
          </div>

          <div
            v-if="open === p.name"
            class="editor"
          >
            <USkeleton
              v-if="busy[p.name] === 'load'"
              class="my-3 h-16 w-full"
            />
            <template v-else>
              <div
                v-if="features[p.name]?.availableFeatures.length"
                class="py-3"
              >
                <div class="mb-2 text-sm font-medium text-highlighted">
                  Features
                </div>
                <div class="flex flex-col gap-2">
                  <UCheckbox
                    v-for="f in features[p.name]!.availableFeatures"
                    :key="f"
                    :model-value="featureOn(p, f)"
                    :label="f"
                    :description="p.manifest.features?.[f]?.description"
                    :disabled="!!busy[p.name]"
                    @update:model-value="setFeature(p, f, $event === true)"
                  />
                </div>
              </div>
              <template v-if="settings[p.name]">
                <SettingRow
                  v-for="(s, key) in settings[p.name]!.schema"
                  :key="key"
                  :label="String(key)"
                  :description="[s.description, limits(s)].filter(Boolean).join(' · ') || undefined"
                >
                  <div class="flex flex-col items-end gap-1">
                    <div class="flex items-center gap-2">
                      <USwitch
                        v-if="s.type === 'boolean'"
                        :model-value="shownBool(p, String(key), s)"
                        :loading="!!busy[settingKey(p, String(key))]"
                        :aria-label="String(key)"
                        @update:model-value="save(p, String(key), $event)"
                      />
                      <USelect
                        v-else-if="s.type === 'enum'"
                        :model-value="shownEnum(p, String(key), s)"
                        :items="s.values ?? []"
                        :placeholder="fallback(s)"
                        class="w-48"
                        :aria-label="String(key)"
                        @update:model-value="save(p, String(key), $event)"
                      />
                      <template v-else-if="s.secret">
                        <UInput
                          :model-value="shownText(p, String(key))"
                          type="password"
                          :placeholder="settings[p.name]!.secretsSet.includes(String(key)) ? 'Stored; type to replace' : fallback(s)"
                          class="w-48"
                          autocomplete="off"
                          :aria-label="String(key)"
                          @update:model-value="setDraft(p, String(key), $event)"
                          @keydown.enter="save(p, String(key))"
                        />
                        <UButton
                          label="Save"
                          size="sm"
                          variant="soft"
                          :loading="!!busy[settingKey(p, String(key))]"
                          :disabled="!draft(p, String(key))"
                          @click="save(p, String(key))"
                        />
                        <UButton
                          v-if="settings[p.name]!.secretsSet.includes(String(key))"
                          label="Clear"
                          size="sm"
                          color="neutral"
                          variant="ghost"
                          @click="clearSetting(p, String(key))"
                        />
                      </template>
                      <UInput
                        v-else
                        :model-value="shownText(p, String(key))"
                        :type="s.type === 'number' ? 'number' : 'text'"
                        :min="s.min"
                        :max="s.max"
                        :step="s.step"
                        :placeholder="fallback(s)"
                        class="w-48"
                        :loading="!!busy[settingKey(p, String(key))]"
                        :aria-label="String(key)"
                        @update:model-value="setDraft(p, String(key), $event)"
                        @change="save(p, String(key))"
                      />
                    </div>
                    <span
                      v-if="failed[settingKey(p, String(key))]"
                      class="text-xs text-error"
                      role="alert"
                    >{{ failed[settingKey(p, String(key))] }}</span>
                  </div>
                </SettingRow>
              </template>
              <div class="flex flex-wrap items-center gap-2 py-3">
                <template v-if="confirming">
                  <span class="text-sm text-muted">Remove {{ p.name }}? What it adds goes from omp; {{ isMade(p) ? 'its files stay, unless you delete them too.' : 'a folder it was linked from stays where it is.' }}</span>
                  <UButton
                    label="Yes, remove"
                    size="sm"
                    color="error"
                    variant="soft"
                    :loading="busy[p.name] === 'remove'"
                    @click="remove(p)"
                  />
                  <UButton
                    v-if="isMade(p)"
                    label="Remove and delete its files"
                    size="sm"
                    color="error"
                    variant="ghost"
                    :disabled="!!busy[p.name]"
                    @click="remove(p, true)"
                  />
                  <UButton
                    label="Cancel"
                    size="sm"
                    color="neutral"
                    variant="ghost"
                    @click="confirming = false"
                  />
                </template>
                <template v-else>
                  <UButton
                    :label="`Show in ${fileManager}`"
                    icon="i-lucide-folder-open"
                    size="sm"
                    color="neutral"
                    variant="ghost"
                    @click="revealItemInDir(p.path).catch(report(`show it in ${fileManager}`))"
                  />
                  <UButton
                    label="Remove…"
                    icon="i-lucide-trash-2"
                    size="sm"
                    color="neutral"
                    variant="ghost"
                    :disabled="!!busy[p.name]"
                    @click="confirming = true"
                  />
                  <span class="flex-1" />
                  <UButton
                    v-if="isMade(p)"
                    label="Change it…"
                    icon="i-lucide-wand-sparkles"
                    size="sm"
                    variant="soft"
                    @click="newCreatorConversation(`Change the plugin in ${p.madeIn}: `).catch(report('start Creator Mode'))"
                  />
                  <UButton
                    v-else
                    label="Upgrade"
                    icon="i-lucide-arrow-up-circle"
                    size="sm"
                    variant="soft"
                    :loading="busy[p.name] === 'upgrade'"
                    :disabled="!!busy[p.name]"
                    @click="upgrade(p)"
                  />
                </template>
              </div>
            </template>
          </div>
        </div>

        <div
          v-for="m in list.marketplace"
          :id="`setting-plugin-${m.id}`"
          :key="m.id"
        >
          <div class="flex items-center">
            <div
              v-menu="() => marketMenu(m)"
              class="plug"
            >
              <UIcon
                name="i-lucide-store"
                class="size-4 shrink-0 text-dimmed"
              />
              <span class="min-w-0 flex-1">
                <span class="flex items-center gap-2">
                  <span class="truncate text-sm font-medium text-highlighted">{{ m.id }}</span>
                  <span class="num shrink-0 text-xs text-dimmed">{{ m.entries[0]?.version }}<span
                    v-if="updateOf(m.id)"
                    class="text-primary"
                  > → {{ updateOf(m.id)!.to }}</span></span>
                  <UBadge
                    v-if="m.scope === 'project'"
                    label="one project"
                    size="sm"
                    color="neutral"
                    variant="subtle"
                  />
                </span>
                <span
                  v-if="entryOf(m.id)?.description"
                  class="block truncate text-xs text-muted"
                >{{ entryOf(m.id)!.description }}</span>
                <span
                  v-if="m.shadowedBy"
                  class="block truncate text-xs text-dimmed"
                >Hidden by {{ m.shadowedBy }}</span>
              </span>
            </div>
            <template v-if="removingId === m.id">
              <span class="text-xs text-muted">Remove it?</span>
              <UButton
                label="Yes, remove"
                size="xs"
                color="error"
                variant="soft"
                class="ms-2"
                :loading="busy[m.id] === 'remove'"
                @click="removeMarketplacePlugin(m)"
              />
              <UButton
                label="Cancel"
                size="xs"
                color="neutral"
                variant="ghost"
                @click="removingId = undefined"
              />
            </template>
            <template v-else>
              <UButton
                v-if="updateOf(m.id)"
                label="Upgrade"
                size="xs"
                variant="soft"
                :loading="busy[m.id] === 'upgrade'"
                @click="upgradeMarketplace(m)"
              />
              <UButton
                icon="i-lucide-trash-2"
                size="xs"
                color="neutral"
                variant="ghost"
                :aria-label="`Remove ${m.id}…`"
                title="Remove…"
                :disabled="!!busy[m.id]"
                @click="removingId = m.id"
              />
            </template>
            <USwitch
              :model-value="m.entries[0]?.enabled !== false"
              :loading="busy[m.id] === 'switch'"
              class="ms-3 shrink-0"
              :aria-label="`${m.entries[0]?.enabled !== false ? 'Turn off' : 'Turn on'} ${m.id}`"
              @update:model-value="setMarketplaceEnabled(m, $event)"
            />
          </div>
          <div
            v-if="failed[m.id]"
            class="note flex items-start gap-2 text-error"
            role="alert"
          >
            <span class="min-w-0 flex-1 whitespace-pre-wrap break-words">{{ failed[m.id] }}</span>
            <UButton
              icon="i-lucide-x"
              size="xs"
              color="neutral"
              variant="ghost"
              aria-label="Dismiss"
              @click="failed = without(failed, m.id)"
            />
          </div>
        </div>
      </div>
    </template>
    <PluginsFind
      v-else
      :installed="list"
      :markets="markets"
      @installed="onInstalled"
      @markets="markets = $event"
      @show="showInstalled"
    />
  </SettingsSection>
</template>

<style scoped>
.plug {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 12px;
  min-width: 0;
  margin: 0 0 0 -8px;
  padding: 8px;
  text-align: left;
  border-radius: 8px;
  transition: background-color .15s ease-out;
}
button.plug:hover { background: var(--ui-bg-elevated); }
button.plug:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
.editor { margin: 0 0 4px 28px; }
.editor > * + * { border-top: 1px solid var(--ui-border-muted); }
.note { margin: 0 0 8px 28px; font-size: 12px; line-height: 1.5; color: var(--ui-text-muted); }
</style>
