<script setup lang="ts">
// Settings › Plugins › Find (plans/W22-marketplace.md §3.2–§3.3): pi's own catalog, searched on
// npm, and the marketplaces the user added, read from omp's files. Every install goes through
// the warning (`PluginInstallDialog`) first; what an install did comes back as the installed list.
import { openUrl } from '@tauri-apps/plugin-opener'
import { watchDebounced } from '@vueuse/core'
import PluginInstallDialog from '~/components/settings/PluginInstallDialog.vue'
import { errorText } from '~/utils/background'
import { host } from '~/utils/omp/host'
import { copyItem, vMenu } from '~/utils/menus'
import { OFFICIAL_MARKETPLACE, compact } from '~/utils/omp/plugins'
import type { CatalogPackage, Marketplace, MarketplaceEntry, PluginList } from '~/utils/omp/plugins'

const props = defineProps<{ installed?: PluginList, markets?: Marketplace[] }>()
const emit = defineEmits<{
  /** An install finished: the list as omp has it, and whether the plugin may run code. */
  installed: [list: PluginList, code: boolean]
  markets: [list: Marketplace[]]
  /** Open an installed plugin's row. */
  show: [name: string]
}>()
const overlay = useOverlay()
const toast = useToast()
const report = useReport()

/** Where to look: pi's catalog, a marketplace by name, or adding one. The menu takes no empty
 *  value, and a marketplace's name has no spaces, so the two others are names it can't have. */
const PI = ' pi'
const ADD = ' add'
const where = ref(PI)
const places = computed(() => [
  { label: 'pi\'s catalog', value: PI },
  ...(props.markets ?? []).map(m => ({ label: m.name, value: m.name })),
  { label: 'Add a marketplace…', value: ADD },
])
const market = computed(() => props.markets?.find(m => m.name === where.value))

// ── pi's catalog ────────────────────────────────────────────────────────────────────────────
const query = ref('')
const results = ref<CatalogPackage[]>([])
const more = ref(false)
const searching = ref(false)
const searchError = ref<string>()
async function search(from = 0): Promise<void> {
  searching.value = true
  try {
    const page = await host.pluginSearch(query.value, from)
    results.value = from ? [...results.value, ...page.results] : page.results
    more.value = page.more
    searchError.value = undefined
  }
  catch (e) {
    searchError.value = errorText(e)
  }
  finally {
    searching.value = false
  }
}
watchDebounced(query, () => void search(), { debounce: 350 })
onMounted(() => void search())

const npmNames = computed(() => new Set(props.installed?.npm.map(p => p.name)))
const marketIds = computed(() => new Set(props.installed?.marketplace.map(p => p.id)))

// ── Installing ──────────────────────────────────────────────────────────────────────────────
const busy = ref<Record<string, boolean>>({})
const failed = ref<Record<string, string>>({})
/** What the warning shows (`PluginInstallDialog`'s props). */
interface Warning { kind: 'npm' | 'marketplace' | 'address', spec: string, marketplace?: Marketplace, entry?: MarketplaceEntry }
async function install(key: string, spec: string, dialog: Warning, code: boolean): Promise<void> {
  if (!(await overlay.create(PluginInstallDialog, { destroyOnClose: true }).open(dialog).result)) return
  busy.value = { ...busy.value, [key]: true }
  failed.value = Object.fromEntries(Object.entries(failed.value).filter(([k]) => k !== key))
  try {
    const list = await host.pluginInstall(spec)
    emit('installed', list, code)
    toast.add({ title: `${spec} installed`, description: 'It is in Installed, and open sessions have it.', icon: 'i-lucide-check' })
  }
  catch (e) {
    failed.value = { ...failed.value, [key]: errorText(e) }
  }
  finally {
    busy.value = { ...busy.value, [key]: false }
  }
}
const installPackage = (p: CatalogPackage) => install(p.name, p.name, { kind: 'npm', spec: p.name }, true)
function installEntry(m: Marketplace, e: MarketplaceEntry): Promise<void> {
  const code = !e.parts || e.parts.some(x => ['extensions', 'tools', 'hooks', 'MCP servers'].includes(x))
  return install(`${e.name}@${m.name}`, `${e.name}@${m.name}`, { kind: 'marketplace', spec: `${e.name}@${m.name}`, marketplace: m, entry: e }, code)
}
const address = ref('')
async function installAddress(): Promise<void> {
  const spec = address.value.trim()
  if (!spec) return
  // An npm name gets its package read for the warning; `owner/repo` and Git addresses don't.
  const npm = /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/.test(spec)
  await install(' address', spec, { kind: npm ? 'npm' : 'address', spec }, true)
  if (!failed.value[' address']) address.value = ''
}

// ── Marketplaces ────────────────────────────────────────────────────────────────────────────
const source = ref('')
const adding = ref(false)
const addError = ref<string>()
async function add(src = source.value.trim()): Promise<void> {
  if (!src) return
  adding.value = true
  addError.value = undefined
  try {
    const before = new Set(props.markets?.map(m => m.name))
    const list = await host.marketplaceAdd(src)
    emit('markets', list)
    source.value = ''
    where.value = list.find(m => !before.has(m.name))?.name ?? PI
  }
  catch (e) {
    addError.value = errorText(e)
  }
  finally {
    adding.value = false
  }
}
const refreshing = ref(false)
async function refresh(): Promise<void> {
  if (!market.value) return
  refreshing.value = true
  try {
    emit('markets', await host.marketplaceRefresh(market.value.name))
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t fetch the catalog', description: errorText(e), color: 'error' })
  }
  finally {
    refreshing.value = false
  }
}
const confirmingRemove = ref(false)
async function removeMarket(): Promise<void> {
  if (!market.value) return
  confirmingRemove.value = false
  try {
    emit('markets', await host.marketplaceRemove(market.value.name))
    where.value = PI
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t remove the marketplace', description: errorText(e), color: 'error' })
  }
}

const filter = ref('')
const ALL = ' all'
const category = ref(ALL)
const categories = computed(() => [...new Set(market.value?.plugins.flatMap(p => (p.category ? [p.category] : [])))].sort())
/** ponytail: a long catalog shows 60 rows at a time; a virtual list if browsing hundreds gets common. */
const shown = ref(60)
watch([where, filter, category], () => (shown.value = 60))
const entries = computed(() => {
  const q = filter.value.trim().toLowerCase()
  return (market.value?.plugins ?? []).filter(p => (category.value === ALL || p.category === category.value) && (!q || `${p.name} ${p.displayName ?? ''} ${p.description ?? ''}`.toLowerCase().includes(q)))
})
const date = (s?: string) => (s ? new Date(s).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '')
const open = (url?: string) => url && openUrl(url).catch(report('open the page'))
</script>

<template>
  <div class="flex flex-col gap-4">
    <div class="flex flex-wrap items-center gap-2">
      <USelect
        v-model="where"
        :items="places"
        class="w-56"
        aria-label="Where to look"
      />
      <UInput
        v-if="where === PI"
        v-model="query"
        icon="i-lucide-search"
        placeholder="Search pi's catalog"
        class="min-w-48 flex-1"
        :loading="searching"
        aria-label="Search pi's catalog"
      />
      <template v-else-if="market">
        <UInput
          v-model="filter"
          icon="i-lucide-search"
          :placeholder="`Filter ${market.plugins.length} plugins`"
          class="min-w-40 flex-1"
          aria-label="Filter the marketplace's plugins"
        />
        <USelect
          v-model="category"
          :items="[{ label: 'Every category', value: ALL }, ...categories.map(c => ({ label: c, value: c }))]"
          placeholder="Every category"
          class="w-44"
          aria-label="Category"
        />
      </template>
    </div>

    <!-- pi's catalog -->
    <template v-if="where === PI">
      <p class="text-sm text-muted">
        Packages written for pi and published to npm (<UButton
          label="pi.dev/packages"
          variant="link"
          size="sm"
          class="p-0"
          @click="open('https://pi.dev/packages')"
        />). omp runs most of them; it refuses one built on pi's terminal interface.
      </p>
      <UAlert
        v-if="searchError"
        color="error"
        variant="subtle"
        icon="i-lucide-circle-alert"
        title="Couldn't search npm"
        :description="searchError"
      />
      <div
        v-if="results.length"
        class="set-card list"
      >
        <div
          v-for="p in results"
          :key="p.name"
          v-menu="() => [[npmNames.has(p.name) ? { label: 'Installed', onSelect: () => emit('show', p.name) } : { label: 'Install', disabled: busy[p.name], onSelect: () => installPackage(p) }, ...p.repository || p.npm ? [{ label: 'Open its page', icon: 'i-lucide-external-link', onSelect: () => open(p.repository ?? p.npm) }] : []], [copyItem('Copy name', p.name)]]"
          class="row"
        >
          <UIcon
            name="i-lucide-package"
            class="mt-0.5 size-4 shrink-0 text-dimmed"
          />
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2">
              <span class="truncate text-sm font-medium text-highlighted">{{ p.name }}</span>
              <span class="num shrink-0 text-xs text-dimmed">{{ p.version }}</span>
            </div>
            <p
              v-if="p.description"
              class="line-clamp-2 text-xs text-muted"
            >
              {{ p.description }}
            </p>
            <p class="text-xs text-dimmed">
              {{ [p.publisher, p.downloads !== undefined ? `${compact(p.downloads)} a month` : '', date(p.date)].filter(Boolean).join(' · ') }}
            </p>
            <p
              v-if="failed[p.name]"
              class="mt-1 text-xs whitespace-pre-wrap break-words text-error"
              role="alert"
            >
              {{ failed[p.name] }}
            </p>
          </div>
          <UButton
            v-if="p.repository || p.npm"
            icon="i-lucide-external-link"
            size="xs"
            color="neutral"
            variant="ghost"
            :aria-label="`${p.name} on the web`"
            title="Its repository, or its npm page"
            @click="open(p.repository ?? p.npm)"
          />
          <UButton
            v-if="npmNames.has(p.name)"
            label="Installed"
            size="xs"
            color="neutral"
            variant="soft"
            @click="emit('show', p.name)"
          />
          <UButton
            v-else
            label="Install"
            size="xs"
            :loading="busy[p.name]"
            @click="installPackage(p)"
          />
        </div>
      </div>
      <p
        v-else-if="!searching && !searchError"
        class="text-sm text-dimmed"
      >
        Nothing in pi's catalog matches.
      </p>
      <UButton
        v-if="more"
        label="Show more"
        size="sm"
        color="neutral"
        variant="ghost"
        class="self-start"
        :loading="searching"
        @click="search(results.length)"
      />
      <form
        class="flex flex-col gap-1.5"
        @submit.prevent="installAddress"
      >
        <span class="text-sm font-medium text-highlighted">Install by name or address</span>
        <span class="text-xs text-muted">An npm package, a GitHub owner/repo or a Git address.</span>
        <div class="flex gap-2">
          <UInput
            v-model="address"
            placeholder="pi-example or github:owner/repo"
            class="flex-1 font-mono"
            aria-label="Package name or address"
          />
          <UButton
            type="submit"
            label="Install…"
            size="sm"
            variant="soft"
            :loading="busy[' address']"
            :disabled="!address.trim()"
          />
        </div>
        <span
          v-if="failed[' address']"
          class="text-xs text-error"
          role="alert"
        >{{ failed[' address'] }}</span>
      </form>
    </template>

    <!-- Adding a marketplace -->
    <template v-else-if="where === ADD">
      <p class="text-sm text-muted">
        A marketplace is a Git repository or folder with a catalog of plugins, in Claude Code's format. omp loads what it understands of them: skills, commands, tools and MCP servers; not Claude Code's hooks.
      </p>
      <form
        class="flex gap-2"
        @submit.prevent="add()"
      >
        <UInput
          v-model="source"
          placeholder="owner/repo, a URL or a folder"
          class="flex-1 font-mono"
          aria-label="Marketplace source"
        />
        <UButton
          type="submit"
          label="Add"
          size="sm"
          :loading="adding"
          :disabled="!source.trim()"
        />
      </form>
      <div
        v-if="!markets?.some(m => m.sourceUri === OFFICIAL_MARKETPLACE)"
        class="flex items-center gap-3 rounded-md bg-elevated p-3 text-sm"
      >
        <div class="min-w-0 flex-1">
          <div class="font-medium text-highlighted">
            Anthropic's official marketplace
          </div>
          <div class="text-muted">
            The one omp's guide names: about 300 plugins made for Claude Code. Adding it downloads its repository (about 30 MB).
          </div>
        </div>
        <UButton
          label="Add it"
          size="sm"
          variant="soft"
          :loading="adding"
          @click="add(OFFICIAL_MARKETPLACE)"
        />
      </div>
      <p
        v-if="addError"
        class="text-sm text-error"
        role="alert"
      >
        {{ addError }}
      </p>
    </template>

    <!-- A marketplace -->
    <template v-else-if="market">
      <div class="flex flex-wrap items-center gap-2 text-sm">
        <span class="min-w-0 flex-1 text-muted">
          {{ market.description ?? (market.owner ? `By ${market.owner}` : market.name) }}
          <span class="block text-xs text-dimmed">{{ market.sourceUri }} · fetched {{ date(market.updatedAt) }}</span>
        </span>
        <template v-if="confirmingRemove">
          <span class="text-muted">Remove {{ market.name }}? Its installed plugins stay installed.</span>
          <UButton
            label="Yes, remove"
            size="xs"
            color="error"
            variant="soft"
            @click="removeMarket"
          />
          <UButton
            label="Cancel"
            size="xs"
            color="neutral"
            variant="ghost"
            @click="confirmingRemove = false"
          />
        </template>
        <template v-else>
          <UButton
            label="Fetch again"
            icon="i-lucide-refresh-cw"
            size="xs"
            color="neutral"
            variant="ghost"
            :loading="refreshing"
            @click="refresh"
          />
          <UButton
            label="Remove…"
            icon="i-lucide-trash-2"
            size="xs"
            color="neutral"
            variant="ghost"
            @click="confirmingRemove = true"
          />
        </template>
      </div>
      <div
        v-if="entries.length"
        class="set-card list"
      >
        <div
          v-for="e in entries.slice(0, shown)"
          :key="e.name"
          v-menu="() => [[marketIds.has(`${e.name}@${market!.name}`) ? { label: 'Installed', onSelect: () => emit('show', `${e.name}@${market!.name}`) } : { label: 'Install', disabled: busy[`${e.name}@${market!.name}`], onSelect: () => installEntry(market!, e) }, ...e.homepage ? [{ label: 'Open its page', icon: 'i-lucide-external-link', onSelect: () => open(e.homepage) }] : []], [copyItem('Copy name', e.name)]]"
          class="row"
        >
          <UIcon
            name="i-lucide-store"
            class="mt-0.5 size-4 shrink-0 text-dimmed"
          />
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2">
              <span class="truncate text-sm font-medium text-highlighted">{{ e.displayName ?? e.name }}</span>
              <span class="num shrink-0 text-xs text-dimmed">{{ e.version }}</span>
              <UBadge
                v-if="e.category"
                :label="e.category"
                size="sm"
                color="neutral"
                variant="subtle"
              />
            </div>
            <p
              v-if="e.description"
              class="line-clamp-2 text-xs text-muted"
            >
              {{ e.description }}
            </p>
            <p class="text-xs text-dimmed">
              {{ [e.author, e.from === 'here' ? (e.parts?.length ? `adds ${e.parts.join(', ')}` : 'in this marketplace') : e.from ? `fetched from ${e.from}` : ''].filter(Boolean).join(' · ') }}<template v-if="e.claudeHooks">
                · its Claude Code hooks won't run
              </template>
            </p>
            <p
              v-if="failed[`${e.name}@${market.name}`]"
              class="mt-1 text-xs whitespace-pre-wrap break-words text-error"
              role="alert"
            >
              {{ failed[`${e.name}@${market.name}`] }}
            </p>
          </div>
          <UButton
            v-if="e.homepage"
            icon="i-lucide-external-link"
            size="xs"
            color="neutral"
            variant="ghost"
            :aria-label="`${e.name}'s page`"
            title="Its page"
            @click="open(e.homepage)"
          />
          <UButton
            v-if="marketIds.has(`${e.name}@${market.name}`)"
            label="Installed"
            size="xs"
            color="neutral"
            variant="soft"
            @click="emit('show', `${e.name}@${market.name}`)"
          />
          <UButton
            v-else
            label="Install"
            size="xs"
            :loading="busy[`${e.name}@${market.name}`]"
            @click="installEntry(market, e)"
          />
        </div>
      </div>
      <p
        v-else
        class="text-sm text-dimmed"
      >
        No plugin matches.
      </p>
      <UButton
        v-if="entries.length > shown"
        :label="`Show ${Math.min(60, entries.length - shown)} more of ${entries.length - shown}`"
        size="sm"
        color="neutral"
        variant="ghost"
        class="self-start"
        @click="shown += 60"
      />
    </template>
  </div>
</template>

<style scoped>
.row { display: flex; align-items: flex-start; gap: 12px; padding: 10px 0; }
.row + .row { border-top: 1px solid var(--ui-border-muted); }
</style>
