<script setup lang="ts">
// The Chat template's home page: a greeting, then quick starts (here: workspaces and recent sessions).
import type { Tab } from '~/composables/useTabs'
import { distinctSessions } from '~/utils/sessions'

defineProps<{ tab: Tab }>()
const tabs = useTabs()
const ws = useWorkspaces()

const greeting = computed(() => {
  const h = new Date().getHours()
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
})
const recent = computed(() => distinctSessions(ws.sessions.value).map(n => n.meta).filter(s => ws.byPath(s.cwd)).slice(0, 6))
</script>

<template>
  <UDashboardPanel
    :id="`home-${tab.id}`"
    class="min-h-0"
    :ui="{ root: 'min-h-0', body: 'p-0 sm:p-0' }"
  >
    <template #body>
      <UContainer class="flex flex-1 flex-col justify-center gap-4 py-8 sm:gap-6">
        <h1 class="text-3xl font-bold text-highlighted sm:text-4xl">
          {{ greeting }}
        </h1>
        <p class="text-muted">
          Start a session in a workspace, or pick up a recent one.
        </p>

        <div class="flex flex-wrap gap-2">
          <UButton
            v-for="w in ws.workspaces.value.slice(0, 8)"
            :key="w.id"
            icon="i-lucide-folder"
            :label="w.name"
            :title="w.path"
            size="sm"
            color="neutral"
            variant="outline"
            class="rounded-full"
            @click="newSessionIn(w)"
          />
          <UButton
            icon="i-lucide-folder-plus"
            label="Add folder…"
            size="sm"
            color="neutral"
            variant="ghost"
            class="rounded-full"
            @click="addWorkspaceFolder().then(w => w && newSessionIn(w))"
          />
        </div>

        <div
          v-if="recent.length"
          class="flex flex-col gap-1"
        >
          <span class="text-xs font-medium text-muted">Recent</span>
          <UButton
            v-for="s in recent"
            :key="s.file"
            icon="i-lucide-message-circle"
            :label="s.title ?? 'Untitled'"
            color="neutral"
            variant="ghost"
            class="justify-start"
            @click="tabs.openSession({ cwd: s.cwd, workspaceId: ws.byPath(s.cwd)!.id, file: s.file, extraDirs: ws.byPath(s.cwd)!.prefs.extraDirs })"
          >
            <template #trailing>
              <span class="ms-auto text-xs text-dimmed">{{ s.cwd.split("/").at(-1) }}</span>
            </template>
          </UButton>
        </div>
      </UContainer>
    </template>
  </UDashboardPanel>
</template>
