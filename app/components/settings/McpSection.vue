<script setup lang="ts">
// Settings › MCP servers: the servers in omp's own `mcp.json` (the agent folder), listed one per
// row; a row opens its editor in place, like Projects. The host changes only the server being
// saved and keeps the rest of the file. "Test" connects the way a session would and lists the
// server's tools. Header and environment values can be secrets: they show only in the editor.
import { errorText } from '~/utils/background'
import { copyItem, vMenu } from '~/utils/menus'
import { mcpForm, mcpFromForm, mcpKind, mcpSummary } from '~/utils/omp/config'
import type { McpForm } from '~/utils/omp/config'
import { host } from '~/utils/omp/host'
import type { McpProbe, McpServer } from '~/utils/omp/types'

const toast = useToast()

const servers = ref<Record<string, McpServer>>()
const loading = ref(false)
const loadError = ref<string>()
async function load() {
  loading.value = true
  try {
    servers.value = await host.mcpServers()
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

/** The row key of a server that isn't saved yet. No real name can be this: names are trimmed. */
const NEW = ' new'
/** The row whose editor is open: a server's name in the file, or `NEW` for one being added. */
const editingKey = ref<string>()
const BLANK: McpForm = { name: '', kind: 'stdio', url: '', command: '', pairs: '' }
const draft = ref<McpForm>({ ...BLANK })
const confirming = ref(false)
const busy = ref<'save' | 'remove'>()
const testing = ref(new Set<string>())
const probes = ref<Record<string, McpProbe>>({})

const rows = computed(() => {
  const list = Object.entries(servers.value ?? {}).map(([name, server]) => ({ key: name, name, server }))
  if (editingKey.value === NEW) list.unshift({ key: NEW, name: draft.value.name || 'New server', server: {} })
  return list.map(r => ({ ...r, probe: probes.value[r.key] }))
})

const KINDS = [
  { label: 'Command (stdio)', value: 'stdio', description: 'A program omp starts on this computer' },
  { label: 'HTTP', value: 'http', description: 'A server at a URL' },
  { label: 'SSE', value: 'sse', description: 'An older server at a URL' },
]

function toggle(key: string) {
  confirming.value = false
  const server = servers.value?.[key]
  if (editingKey.value === key || !server) return void (editingKey.value = undefined)
  draft.value = mcpForm(key, server)
  editingKey.value = key
}

function add() {
  confirming.value = false
  draft.value = { ...BLANK }
  editingKey.value = NEW
}

/** The definition the open form describes, over the stored one so unknown fields survive. */
function drafted(): McpServer {
  const key = editingKey.value
  return mcpFromForm(draft.value, key && key !== NEW ? servers.value?.[key] : {})
}

async function save() {
  const original = editingKey.value
  if (!original) return
  const name = draft.value.name.trim()
  busy.value = 'save'
  try {
    if (!name) throw new Error('Give the server a name.')
    servers.value = await host.mcpSave(name, drafted(), original === NEW ? null : original)
    if (original !== name) {
      const { [original]: moved, ...rest } = probes.value
      probes.value = moved ? { ...rest, [name]: moved } : rest
    }
    editingKey.value = undefined
    toast.add({ title: `${name} saved`, description: 'New sessions load it.', icon: 'i-lucide-check' })
  }
  catch (err) {
    toast.add({ title: 'Couldn\'t save the server', description: errorText(err), color: 'error' })
  }
  finally {
    busy.value = undefined
  }
}

async function remove() {
  const original = editingKey.value
  if (!original) return
  busy.value = 'remove'
  try {
    servers.value = await host.mcpSave(original, null, null)
    const { [original]: _, ...rest } = probes.value
    probes.value = rest
    editingKey.value = undefined
  }
  catch (err) {
    toast.add({ title: 'Couldn\'t remove the server', description: errorText(err), color: 'error' })
  }
  finally {
    busy.value = undefined
    confirming.value = false
  }
}

/** Test what the editor holds (saved or not), or a closed row's stored definition. */
async function test(key: string) {
  let server: McpServer | undefined
  try {
    server = editingKey.value === key ? drafted() : servers.value?.[key]
  }
  catch (err) {
    return void toast.add({ title: 'Couldn\'t test the server', description: errorText(err), color: 'error' })
  }
  if (!server || testing.value.has(key)) return
  testing.value = new Set([...testing.value, key])
  try {
    probes.value = { ...probes.value, [key]: await host.mcpTest(server) }
  }
  catch (err) {
    probes.value = { ...probes.value, [key]: { ok: false, serverName: null, serverVersion: null, tools: [], error: errorText(err), ms: 0 } }
  }
  finally {
    const next = new Set(testing.value)
    next.delete(key)
    testing.value = next
  }
}

// In the script: vue-tsc loses the row's scope after a URL in a static attribute here.
const URL_HINT = 'https://example.com/mcp'
const COMMAND_HELP = 'The program and its arguments. Put double quotes around a part with spaces.'
const ENV_HELP = 'One KEY=value per line, added to the program\'s environment.'
const HEADERS_HELP = 'One Name=value per line, sent with every request.'

const SHOWN_TOOLS = 6
function toolsLine(p: McpProbe): string {
  if (!p.tools.length) return 'No tools'
  const more = p.tools.length - SHOWN_TOOLS
  return `${p.tools.length === 1 ? '1 tool' : `${p.tools.length} tools`}: ${p.tools.slice(0, SHOWN_TOOLS).join(', ')}${more > 0 ? ` and ${more} more` : ''}`
}
const took = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`)
</script>

<template>
  <SettingsSection
    title="MCP servers"
    description="New sessions load these. Project-level .mcp.json files are read by omp too and aren't listed here."
  >
    <template #actions>
      <UButton
        label="Add a server…"
        icon="i-lucide-plus"
        size="sm"
        variant="soft"
        :disabled="!servers || editingKey === NEW"
        @click="add"
      />
    </template>
    <UAlert
      v-if="loadError"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-alert"
      title="Couldn't read mcp.json"
      :description="loadError"
    />
    <p
      v-else-if="servers && !rows.length"
      class="text-sm text-dimmed"
    >
      No servers yet. Add one to give sessions more tools.
    </p>
    <div
      v-if="rows.length"
      class="set-card list"
    >
      <div
        v-for="r in rows"
        :id="r.key === NEW ? undefined : `setting-mcp-${r.key}`"
        :key="r.key"
      >
        <div class="flex items-center">
          <button
            v-menu="() => r.key === NEW ? [] : [[{ label: editingKey === r.key ? 'Close' : 'Edit', onSelect: () => toggle(r.key) }, { label: 'Test', onSelect: () => test(r.key) }], [copyItem('Copy name', r.name), ...mcpSummary(r.server) ? [copyItem('Copy command', mcpSummary(r.server))] : []]]"
            type="button"
            class="srv"
            :aria-expanded="editingKey === r.key"
            @click="toggle(r.key)"
          >
            <UIcon
              :name="r.key === NEW ? 'i-lucide-plus' : mcpKind(r.server) === 'stdio' ? 'i-lucide-square-terminal' : 'i-lucide-globe'"
              class="size-4 shrink-0 text-dimmed"
            />
            <span class="min-w-0 flex-1">
              <span class="flex items-center gap-2">
                <span class="truncate text-sm font-medium text-highlighted">{{ r.name }}</span>
                <UBadge
                  v-if="r.key !== NEW"
                  :label="mcpKind(r.server)"
                  size="sm"
                  color="neutral"
                  variant="subtle"
                />
              </span>
              <span
                v-if="r.key !== NEW"
                class="block truncate font-mono text-xs text-dimmed"
              >{{ mcpSummary(r.server) || 'nothing to run' }}</span>
            </span>
            <UIcon
              name="i-lucide-chevron-right"
              class="size-4 shrink-0 text-dimmed transition-transform duration-150 ease-out"
              :class="{ 'rotate-90': editingKey === r.key }"
            />
          </button>
          <UButton
            v-if="editingKey !== r.key"
            label="Test"
            size="xs"
            color="neutral"
            variant="ghost"
            class="ms-3 shrink-0"
            :loading="testing.has(r.key)"
            :aria-label="`Test ${r.name}`"
            @click="test(r.key)"
          />
        </div>

        <form
          v-if="editingKey === r.key"
          class="editor"
          @submit.prevent="save"
        >
          <SettingRow
            label="Name"
            description="What omp calls the server; its tools carry this name."
          >
            <UInput
              v-model="draft.name"
              placeholder="github"
              class="w-64"
              :autofocus="r.key === NEW"
              aria-label="Server name"
            />
          </SettingRow>
          <SettingRow label="Type">
            <USelect
              v-model="draft.kind"
              :items="KINDS"
              class="w-64"
              :ui="{ content: 'min-w-72' }"
              aria-label="Server type"
            />
          </SettingRow>
          <SettingRow
            :label="draft.kind === 'stdio' ? 'Command' : 'URL'"
            :description="draft.kind === 'stdio' ? COMMAND_HELP : undefined"
            stacked
          >
            <UInput
              v-if="draft.kind === 'stdio'"
              v-model="draft.command"
              placeholder="npx -y @modelcontextprotocol/server-filesystem ~/Documents"
              class="w-full font-mono"
              aria-label="Command"
            />
            <UInput
              v-else
              v-model="draft.url"
              :placeholder="URL_HINT"
              class="w-full font-mono"
              aria-label="URL"
            />
          </SettingRow>
          <SettingRow
            :label="draft.kind === 'stdio' ? 'Environment' : 'Headers'"
            :description="draft.kind === 'stdio' ? ENV_HELP : HEADERS_HELP"
            stacked
          >
            <UTextarea
              v-model="draft.pairs"
              :rows="2"
              autoresize
              :placeholder="draft.kind === 'stdio' ? 'API_KEY=…' : 'Authorization=Bearer …'"
              class="w-full font-mono"
              spellcheck="false"
              :aria-label="draft.kind === 'stdio' ? 'Environment' : 'Headers'"
            />
          </SettingRow>
          <div class="flex items-center gap-2 py-3">
            <template v-if="confirming">
              <span class="text-sm text-muted">Remove {{ r.name }}?</span>
              <UButton
                label="Yes, remove"
                size="sm"
                color="error"
                variant="soft"
                :loading="busy === 'remove'"
                @click="remove"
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
                v-if="r.key !== NEW"
                label="Remove"
                icon="i-lucide-trash-2"
                size="sm"
                color="neutral"
                variant="ghost"
                @click="confirming = true"
              />
              <span class="flex-1" />
              <UButton
                v-if="r.key === NEW"
                label="Cancel"
                size="sm"
                color="neutral"
                variant="ghost"
                @click="editingKey = undefined"
              />
              <UButton
                label="Test"
                size="sm"
                color="neutral"
                variant="soft"
                :loading="testing.has(r.key)"
                @click="test(r.key)"
              />
              <UButton
                type="submit"
                label="Save"
                size="sm"
                :loading="busy === 'save'"
              />
            </template>
          </div>
        </form>

        <div
          v-if="testing.has(r.key)"
          class="probe"
          role="status"
        >
          <UIcon
            name="i-mg-ring"
            class="mt-0.5 size-3.5 shrink-0 animate-spin text-dimmed"
          />
          <span class="text-muted">Connecting…</span>
        </div>
        <div
          v-else-if="r.probe?.ok"
          class="probe"
          role="status"
        >
          <UIcon
            name="i-lucide-check"
            class="mt-0.5 size-3.5 shrink-0 text-success"
          />
          <span class="min-w-0">
            <span class="text-default">{{ r.probe.serverName ?? 'Connected' }}</span>
            <span
              v-if="r.probe.serverVersion"
              class="num ms-1 text-dimmed"
            >{{ r.probe.serverVersion }}</span>
            <span class="text-dimmed"> · {{ took(r.probe.ms) }}</span>
            <span class="block text-muted">{{ toolsLine(r.probe) }}</span>
          </span>
        </div>
        <div
          v-else-if="r.probe"
          class="probe"
          role="status"
        >
          <UIcon
            name="i-lucide-circle-alert"
            class="mt-0.5 size-3.5 shrink-0 text-error"
          />
          <span class="min-w-0 whitespace-pre-wrap break-words text-muted">{{ r.probe.error ?? 'The test failed.' }}</span>
        </div>
      </div>
    </div>
  </SettingsSection>
</template>

<style scoped>
.srv {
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
.srv:hover { background: var(--ui-bg-elevated); }
.srv:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
.editor { margin: 0 0 4px 28px; }
.editor > * + * { border-top: 1px solid var(--ui-border-muted); }
.probe { display: flex; align-items: flex-start; gap: 8px; margin: 0 0 8px 28px; font-size: 12px; line-height: 1.5; }
</style>
