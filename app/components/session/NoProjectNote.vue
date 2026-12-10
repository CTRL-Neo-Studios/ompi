<script setup lang="ts">
// What "no project" means for a conversation (plans/W23-no-project.md §3.3), and the two ways
// out: move it to a project (omp's `/move`), or give it a folder to work in (omp's `/add-dir`).
// Shown in the conversation's empty state and behind "No project" in the header.
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'

const props = defineProps<{ session: Session }>()
const emit = defineEmits<{ done: [] }>()
const ws = useWorkspaces()
const toast = useToast()

async function send(command: string, what: string): Promise<void> {
  try {
    await props.session.prompt(command)
    emit('done')
  }
  catch (e) {
    toast.add({ title: `Couldn't ${what}`, description: errorText(e), color: 'error' })
  }
}
const projects = computed(() => [ws.workspaces.value.map(w => ({ label: w.name, description: w.path, icon: 'i-lucide-folder', onSelect: () => void send(`/move ${w.path}`, 'move it') }))])
async function giveFolder(): Promise<void> {
  const picked = await openDialog({ directory: true, multiple: false, title: 'A folder omp may work in' })
  if (typeof picked === 'string') await send(`/add-dir ${picked}`, 'add the folder')
}
</script>

<template>
  <div class="flex flex-col gap-3 text-sm">
    <p class="text-muted">
      omp starts in an empty folder of its own. It doesn't know your projects' files or instructions unless you attach a file or give it a folder. It can still read, write and run commands on this computer, so it asks first. Nothing from here is remembered in other conversations. Delete it when you are done, or move it to a project to keep working on it.
    </p>
    <div class="flex flex-wrap gap-2">
      <UDropdownMenu
        :items="projects"
        :content="{ align: 'start' }"
        :disabled="!ws.workspaces.value.length || session.handle.value === undefined"
      >
        <UButton
          label="Move to a project…"
          icon="i-lucide-folder-input"
          size="sm"
          variant="soft"
          :disabled="!ws.workspaces.value.length || session.handle.value === undefined"
        />
      </UDropdownMenu>
      <UButton
        label="Give it a folder…"
        icon="i-lucide-folder-plus"
        size="sm"
        color="neutral"
        variant="ghost"
        :disabled="session.handle.value === undefined"
        @click="giveFolder"
      />
    </div>
  </div>
</template>
