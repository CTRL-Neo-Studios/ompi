<script setup lang="ts">
// Loaded (plans/W5-project-inventory.md): everything this session's omp read before its first
// word, as omp's `/extensions` lists it: context files, skills, rules, MCP servers, extensions and
// the rest, each with where it comes from. A row opens its description and file; its switch adds
// it to omp's off-list (`disabledExtensions`), which every session and project shares and open
// sessions follow at once (W5.0).
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import type { Session } from '~/composables/useSession'
import type { InventoryItem } from '~/utils/omp/inventory'
import { inventoryGroups, itemName, sourceText, stateText, switchable, toggled, withOffList } from '~/utils/omp/inventory'
import { host } from '~/utils/omp/host'
import { errorText } from '~/utils/background'
import { isAbsolute, tilde } from '~/utils/paths'
import { fileManager } from '~/utils/platform'
import { copyItem, revealItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'

const props = defineProps<{ session: Session }>()
const toast = useToast()
const ws = useWorkspaces()

const items = ref<InventoryItem[]>()
/** omp's off-list, as last read or written. */
const off = ref<string[]>([])
const error = ref('')
const loading = ref(false)
async function load(): Promise<void> {
  if (!props.session.caps.value.inventory || props.session.handle.value === undefined) return
  loading.value = true
  try {
    const r = await props.session.inventory()
    items.value = r.items
    off.value = r.disabled
    error.value = ''
  }
  catch (e) {
    error.value = errorText(e)
  }
  finally {
    loading.value = false
  }
}
// When the tab opens, and when the session (re)starts. Nothing polls.
// A plugin changed in Settings: the list again, once the session has loaded its plugins again.
const plugins = usePluginChanges()
watch([() => props.session.handle.value, () => props.session.caps.value.inventory, plugins.generation], () => void load(), { immediate: true })

/** The ID being written, so its switch shows it is busy and can't be flipped again meanwhile. */
const writing = ref<string>()
async function setOn(i: InventoryItem, on: boolean) {
  if (writing.value) return
  writing.value = i.id
  try {
    // The reply is the list as omp stored it, which the rows then follow.
    const stored = (await host.ompConfigSet('disabledExtensions', JSON.stringify(toggled(off.value, i.id, on)))).value
    off.value = Array.isArray(stored) ? stored.filter((x): x is string => typeof x === 'string') : toggled(off.value, i.id, on)
    items.value = withOffList(items.value ?? [], off.value)
  }
  catch (e) {
    toast.add({ title: `Couldn't switch ${itemName(i)} ${on ? 'on' : 'off'}`, description: errorText(e), color: 'error' })
  }
  finally {
    writing.value = undefined
  }
}

const query = ref('')
const groups = computed(() => inventoryGroups(items.value ?? [], query.value))
/** Folded groups, by kind. Tools and commands are long lists few people read. */
const folded = reactive(new Set(['tool', 'slash-command', 'prompt']))
const toggle = (kind: string) => (folded.has(kind) ? folded.delete(kind) : folded.add(kind))
const open = ref<string>()

/** `~` for the home folder, the rest as it is. */
const shortPath = (p: string) => tilde(p, ws.home.value)

async function reveal(i: InventoryItem) {
  try {
    await revealItemInDir(i.path)
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t show the file', description: errorText(e), color: 'error' })
  }
}

const menuOf = (i: InventoryItem): MenuItems => [
  [
    ...switchable(i) && !writing.value ? [{ label: i.state === 'active' ? 'Switch off' : 'Switch on', onSelect: () => setOn(i, i.state !== 'active') }] : [],
    ...i.source.provider === 'omp-plugins' ? [{ label: 'Plugin settings', icon: 'i-lucide-package', onSelect: () => openSettings('plugins') }] : [],
  ],
  [
    ...isAbsolute(i.path) ? [revealItem(i.path)] : [],
    copyItem('Copy name', itemName(i)),
    ...i.path ? [copyItem('Copy path', i.path)] : [],
  ],
]
</script>

<template>
  <div class="side-pane">
    <p
      v-if="!session.caps.value.inventory"
    >
      {{ session.handle.value === undefined || session.phase.value === 'starting' ? 'Shows once the session has started.' : 'This omp version can\'t list what it loads.' }}
    </p>
    <template v-else>
      <div class="flex items-center gap-1.5">
        <UInput
          v-model="query"
          icon="i-lucide-search"
          placeholder="Filter"
          size="sm"
          class="flex-1"
        />
        <UButton
          icon="i-lucide-refresh-cw"
          size="sm"
          color="neutral"
          variant="ghost"
          aria-label="Read again"
          title="Read again"
          :loading="loading"
          @click="load"
        />
      </div>
      <p class="side-note mt-2">
        A switch applies to every project, and to open sessions at once.
      </p>
      <p
        v-if="error"
        class="side-note mt-2 text-error"
      >
        {{ error }}
      </p>
      <p
        v-else-if="items && !groups.length"
        class="side-note mt-2"
      >
        {{ query ? 'Nothing matches.' : 'This session loads nothing beyond omp itself.' }}
      </p>
      <section
        v-for="g in groups"
        :key="g.kind"
        class="mt-3"
      >
        <button
          type="button"
          class="ghead"
          :aria-expanded="query ? true : !folded.has(g.kind)"
          @click="toggle(g.kind)"
        >
          <UIcon
            name="i-lucide-chevron-right"
            class="size-3.5 shrink-0 transition-transform duration-150"
            :class="{ 'rotate-90': query || !folded.has(g.kind) }"
          />
          <span>{{ g.label }}</span>
          <small class="num">{{ g.items.length }}</small>
        </button>
        <template v-if="query || !folded.has(g.kind)">
          <template
            v-for="i in g.items"
            :key="`${i.id}:${i.path}`"
          >
            <div
              v-menu="() => menuOf(i)"
              class="irow"
              :class="{ off: i.state !== 'active', open: open === `${i.id}:${i.path}` }"
            >
              <button
                type="button"
                :aria-expanded="open === `${i.id}:${i.path}`"
                @click="open = open === `${i.id}:${i.path}` ? undefined : `${i.id}:${i.path}`"
              >
                <span class="truncate">{{ itemName(i) }}</span>
                <small>{{ stateText(i) ?? sourceText(i) }}</small>
              </button>
              <USwitch
                v-if="switchable(i)"
                :model-value="i.state === 'active'"
                :loading="writing === i.id"
                :disabled="!!writing"
                size="xs"
                :aria-label="`${itemName(i)} on`"
                @update:model-value="v => setOn(i, v)"
              />
            </div>
            <div
              v-if="open === `${i.id}:${i.path}`"
              class="idetail"
            >
              <p
                v-if="i.description"
                class="mb-1.5 text-[13px] text-default"
              >
                {{ i.description }}
              </p>
              <p v-if="i.state === 'shadowed'">
                Another {{ g.label.toLowerCase().replace(/s$/, '') }} with this name wins. The session still offers this one, under a longer name.
              </p>
              <p v-else-if="i.state === 'disabled'">
                {{ switchable(i) ? 'Switched off for every project.' : 'Its whole source is switched off in omp.' }}
              </p>
              <p v-if="i.kind === 'mcp'">
                MCP servers are switched in Settings › MCP servers.
              </p>
              <p v-if="stateText(i)">
                From {{ sourceText(i).charAt(0).toLowerCase() + sourceText(i).slice(1) }}.
              </p>
              <p
                v-if="i.trigger"
                class="font-mono"
              >
                {{ i.trigger }}
              </p>
              <p
                v-if="i.path"
                class="path"
                :title="i.path"
              >
                {{ shortPath(i.path) }}
              </p>
              <div class="mt-1.5 flex flex-wrap gap-1.5">
                <UButton
                  v-if="isAbsolute(i.path)"
                  :label="`Show in ${fileManager}`"
                  icon="i-lucide-folder-search"
                  size="xs"
                  color="neutral"
                  variant="outline"
                  @click="reveal(i)"
                />
                <UButton
                  v-if="i.source.provider === 'omp-plugins'"
                  label="Plugin settings"
                  icon="i-lucide-package"
                  size="xs"
                  color="neutral"
                  variant="outline"
                  @click="openSettings('plugins')"
                />
              </div>
            </div>
          </template>
        </template>
      </section>
    </template>
  </div>
</template>

<style scoped>
.ghead { display: flex; align-items: center; gap: 6px; width: 100%; padding: 2px 0 4px; font-size: 12px; color: var(--ui-text-dimmed); text-align: left; }
.ghead:hover { color: var(--ui-text-highlighted); }
.ghead small { margin-left: auto; font-size: 12px; }
.irow { display: flex; align-items: center; gap: 8px; width: calc(100% + 16px); margin: 0 -8px; padding: 0 8px 0 0; border-radius: 6px; font-size: 13px; color: var(--ui-text-highlighted); transition: background-color .15s ease-out; }
.irow:hover { background: var(--ui-bg-elevated); }
.irow.open { background: var(--ui-bg-accented); }
.irow > button { display: flex; flex: 1; align-items: baseline; gap: 8px; min-width: 0; padding: 3px 0 3px 8px; text-align: left; border-radius: 6px; }
.irow > button:focus-visible, .ghead:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; border-radius: 6px; }
.irow small { flex: none; max-width: 55%; margin-left: auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: var(--ui-text-dimmed); }
.irow.off span { color: var(--ui-text-muted); }
.idetail { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; padding: 6px 0 10px; font-size: 12.5px; color: var(--ui-text-muted); }
.path { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 12px/1.5 var(--font-mono); color: var(--ui-text-dimmed); }
</style>
