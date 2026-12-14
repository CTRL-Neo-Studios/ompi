<script setup lang="ts">
import { projectPaths } from '~/utils/projects'
import { conversations, projectFacts, shortAgo } from '~/utils/sessions'
import { copyItem, revealItem, vMenu } from '~/utils/menus'
import { tilde } from '~/utils/paths'
import { background } from '~/utils/background'

const props = defineProps<{ id: string }>()
const emit = defineEmits<{ close: [opened: boolean] }>()
const ws = useWorkspaces()
const tabs = useTabs()
const edit = useProjectFolders()
const report = useReport()()
const project = computed(() => ws.byId(props.id))
const threads = computed(() => conversations(project.value?.sessions ?? []))
const facts = computed(() => projectFacts(project.value?.sessions ?? []))
const limit = ref(30)
</script>

<template>
  <UModal
    v-if="project"
    :title="project.name"
    :ui="{ title: 'break-all pe-7', footer: 'justify-between flex-wrap' }"
  >
    <template #body>
      <div class="flex flex-col gap-5 text-sm">
        <section>
          <h3 class="mb-2 font-medium text-highlighted">
            Folders
          </h3>
          <ol class="space-y-1.5">
            <li
              v-for="(path, i) in projectPaths(project)"
              :key="path"
              v-menu="() => [revealItem(path), copyItem('Copy path', path)]"
              class="flex items-center gap-2"
            >
              <UIcon
                name="i-lucide-folder"
                class="size-4 shrink-0 text-muted"
              />
              <span class="min-w-0 [overflow-wrap:anywhere] select-text">{{ tilde(path, ws.home.value) }}</span>
              <span
                v-if="!i"
                class="text-xs text-muted"
              >Main</span>
            </li>
          </ol>
        </section>
        <section v-if="facts">
          <div class="mb-2 flex items-center justify-between gap-2">
            <h3 class="font-medium text-highlighted">
              Sessions · {{ threads.length }}
            </h3>
            <ActivityStrip
              :days="facts.days"
              :rows="1"
              title="Last 12 weeks"
            />
          </div>
          <button
            v-for="{ meta, label } in threads.slice(0, limit)"
            :key="meta.file"
            type="button"
            class="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-elevated"
            @click="emit('close', true); tabs.openSession({ cwd: meta.cwd, file: meta.file, workspaceId: id })"
          >
            <span class="min-w-0 flex-1 truncate">
              {{ label || meta.lastPrompt || 'Untitled' }}
              <span
                v-if="label && meta.lastPrompt && label !== meta.lastPrompt"
                class="block truncate text-xs text-muted"
              >{{ meta.lastPrompt }}</span>
            </span>
            <span class="num text-xs text-muted">{{ shortAgo(meta.lastActivityMs) }}</span>
          </button>
          <UButton
            v-if="threads.length > limit"
            variant="link"
            label="Show more"
            @click="limit += 30"
          />
        </section>
        <p
          v-else
          class="text-muted"
        >
          No sessions yet
        </p>
      </div>
    </template>
    <template #footer>
      <UButton
        label="Edit project…"
        icon="i-lucide-settings-2"
        variant="ghost"
        color="neutral"
        @click="edit(project)"
      />
      <UButton
        label="New session"
        icon="i-lucide-plus"
        @click="emit('close', true); background(() => newSessionIn(project!), report)"
      />
    </template>
  </UModal>
</template>
