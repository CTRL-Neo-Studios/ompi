<script setup lang="ts">
// The new-session view (UI-POLISH G1): a greeting, a prompt box with the project it runs in, and
// recent sessions. Sending starts a session in that project, in this view, with the prompt.
import type { Tab } from '~/composables/useTabs'
import { background } from '~/utils/background'
import { distinctSessions, shortAgo } from '~/utils/sessions'

defineProps<{ tab: Tab }>()
const tabs = useTabs()
const ws = useWorkspaces()
const toast = useToast()
const report = (message: string) => toast.add({ title: 'That didn\'t work', description: message, color: 'error' })
const now = useNow({ interval: 60_000 })

const greeting = computed(() => {
  const h = new Date().getHours()
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
})
const recent = computed(() => distinctSessions(ws.sessions.value).filter(n => ws.byPath(n.meta.cwd)).slice(0, 6))

// The project: the one picked here, else the most recently used.
const ADD = '·add'
const picked = ref<string>()
const projectId = computed({
  get: () => picked.value ?? ws.workspaces.value[0]?.id,
  set: (v) => {
    if (v !== ADD) return (picked.value = v)
    background(async () => {
      const w = await addWorkspaceFolder()
      if (w) picked.value = w.id
    }, report)
  },
})
const project = computed(() => ws.workspaces.value.find(w => w.id === projectId.value))
const projectItems = computed(() => [
  ...ws.workspaces.value.map(w => ({ label: w.name, value: w.id, description: w.path, icon: 'i-lucide-folder' })),
  { label: 'Open a folder…', value: ADD, icon: 'i-lucide-folder-plus' },
])

const text = ref('')
const sending = ref(false)
async function send() {
  const w = project.value
  const message = text.value.trim()
  if (!w || !message || sending.value) return
  sending.value = true
  try {
    const id = tabs.openSession({ cwd: w.path, workspaceId: w.id, model: w.prefs.model, extraDirs: w.prefs.extraDirs })
    const s = tabs.sessionOf(id)
    if (!s) return
    await s.ensureRunning()
    await s.prompt(message)
    text.value = ''
  }
  catch (e) {
    report(String(e))
  }
  finally {
    sending.value = false
  }
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    void send()
  }
}
</script>

<template>
  <UDashboardPanel
    :id="`home-${tab.id}`"
    class="min-h-0"
    :ui="{ root: 'min-h-0', body: 'p-0 sm:p-0' }"
  >
    <template #body>
      <UContainer class="flex flex-1 flex-col justify-center gap-6 py-8">
        <h1 class="text-3xl font-semibold text-highlighted">
          {{ greeting }}
        </h1>

        <div
          v-if="ws.workspaces.value.length"
          class="composer soft-edge start"
        >
          <UTextarea
            v-model="text"
            :rows="2"
            :maxrows="10"
            autoresize
            autofocus
            variant="none"
            :placeholder="project ? `Ask omp to do something in ${project.name}…` : 'Ask omp to do something…'"
            :ui="{ base: 'px-0 text-base' }"
            class="w-full"
            @keydown="onKeydown"
          />
          <div class="flex items-center gap-2">
            <USelectMenu
              v-model="projectId"
              :items="projectItems"
              value-key="value"
              :filter-fields="['label', 'description']"
              :search-input="{ placeholder: 'Search projects…' }"
              icon="i-lucide-folder"
              variant="ghost"
              size="sm"
              :ui="{ content: 'min-w-72' }"
              class="max-w-64"
              aria-label="Project"
            />
            <span class="flex-1" />
            <UButton
              icon="i-lucide-arrow-up"
              size="sm"
              color="neutral"
              class="size-7 justify-center rounded-lg p-0"
              :loading="sending"
              :disabled="!text.trim() || !project"
              aria-label="Start the session"
              @click="send"
            />
          </div>
        </div>
        <div
          v-else
          class="flex flex-col items-start gap-3"
        >
          <p class="text-muted">
            Open a project folder to start a session in it.
          </p>
          <UButton
            icon="i-lucide-folder-plus"
            label="Open a folder…"
            @click="background(() => addWorkspaceFolder(), report)"
          />
        </div>

        <div
          v-if="recent.length"
          class="flex flex-col gap-0.5"
        >
          <span class="mb-1 px-2 text-xs text-dimmed">Recent</span>
          <button
            v-for="n in recent"
            :key="n.meta.file"
            type="button"
            class="recent"
            @click="tabs.openSession({ cwd: n.meta.cwd, workspaceId: ws.byPath(n.meta.cwd)!.id, file: n.meta.file, extraDirs: ws.byPath(n.meta.cwd)!.prefs.extraDirs })"
          >
            <span class="min-w-0 flex-1 truncate">{{ n.label ?? 'Untitled' }}</span>
            <span class="shrink-0 text-xs text-dimmed">{{ ws.byPath(n.meta.cwd)?.name }}</span>
            <span class="num w-8 shrink-0 text-right text-xs text-dimmed">{{ shortAgo(n.meta.lastActivityMs, now.getTime()) }}</span>
          </button>
        </div>
      </UContainer>
    </template>
  </UDashboardPanel>
</template>

<style scoped>
.composer.start { display: flex; flex-direction: column; gap: 8px; padding: 12px 12px 8px; border: 1px solid transparent; border-radius: 12px; background: var(--ui-bg); }
.recent {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 6px 8px;
  font-size: 14px;
  text-align: left;
  color: var(--ui-text);
  border-radius: 7px;
  transition: background-color .15s ease-out;
}
.recent:hover { background: var(--ui-bg-elevated); }
.recent:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
</style>
