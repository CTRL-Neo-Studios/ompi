<script setup lang="ts">
// A project's name, folders and what the user says each is (plans/W56-projects.md §3.2). The
// project's own folder comes first and stays; others are added with the system's picker. Tags are
// free words, ended by Enter or a comma, told to omp. A folder that can't be found is marked: its
// sessions start without it. Opened through useOverlay(); saving writes the project's settings,
// and running sessions follow at once (useTabs).
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import type { Workspace } from '~/composables/useWorkspaces'
import { errorText } from '~/utils/background'
import { host } from '~/utils/omp/host'
import { baseName, sameFolder, tilde } from '~/utils/paths'

const props = defineProps<{ project: Workspace }>()
const emit = defineEmits<{ close: [saved?: boolean] }>()
const ws = useWorkspaces()
const toast = useToast()

const name = ref(props.project.prefs.name ?? '')
const folders = ref([props.project.path, ...props.project.prefs.extraDirs].map(path => ({ path, tags: [...(props.project.prefs.tags?.[path] ?? [])] })))
const missing = ref<string[]>([])
watch(() => folders.value.map(f => f.path), paths => void host.missingFolders(paths).then(m => (missing.value = m), () => {}), { immediate: true })

async function add(): Promise<void> {
  const picked = await openDialog({ directory: true, multiple: false, title: `Add a folder to ${props.project.name}` })
  if (typeof picked !== 'string') return
  if (folders.value.some(f => sameFolder(f.path) === sameFolder(picked))) {
    toast.add({ title: `${baseName(picked)} is in the project already`, color: 'neutral' })
    return
  }
  folders.value = [...folders.value, { path: picked, tags: [] }]
}

const saving = ref(false)
async function save(): Promise<void> {
  saving.value = true
  try {
    const kept = folders.value.map(f => f.path)
    const was = props.project.prefs.extraDirs
    await ws.setPrefs(props.project.path, {
      name: name.value.trim() || undefined,
      extraDirs: kept.slice(1),
      tags: Object.fromEntries(folders.value.filter(f => f.tags.length).map(f => [f.path, f.tags])),
      // Sessions that still have a removed folder lose it; one added back is no longer dropped.
      dropped: [...new Set([...(props.project.prefs.dropped ?? []), ...was.filter(p => !kept.includes(p))])].filter(p => !kept.includes(p)),
    })
    emit('close', true)
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t save the project', description: errorText(e), color: 'error' })
  }
  finally {
    saving.value = false
  }
}
</script>

<template>
  <UModal
    :title="`${project.name}: folders`"
    description="Every session of the project works in all its folders. Say what each is in a few words: omp is told."
    :close="false"
    :ui="{ content: 'max-w-xl' }"
  >
    <template #body>
      <!-- Enter ends a tag, so it doesn't save: Save does. -->
      <form
        class="flex flex-col gap-4"
        @submit.prevent
      >
        <UFormField label="Name">
          <UInput
            v-model="name"
            :placeholder="baseName(project.path)"
            class="w-full"
          />
        </UFormField>
        <ul class="flex flex-col gap-3">
          <li
            v-for="(f, i) in folders"
            :key="f.path"
            class="flex flex-col gap-1.5"
          >
            <div class="flex items-center gap-2 text-sm">
              <UIcon
                :name="missing.includes(f.path) ? 'i-lucide-folder-x' : 'i-lucide-folder'"
                class="size-4 shrink-0"
                :class="missing.includes(f.path) ? 'text-warning' : 'text-dimmed'"
              />
              <span
                class="min-w-0 flex-1 truncate"
                :title="f.path"
              >{{ tilde(f.path, ws.home.value) }}</span>
              <span
                v-if="missing.includes(f.path)"
                class="text-xs text-warning"
              >not found</span>
              <span
                v-if="i === 0"
                class="text-xs text-dimmed"
              >the project's own: sessions start here</span>
              <UButton
                v-else
                icon="i-lucide-x"
                size="xs"
                color="neutral"
                variant="ghost"
                :aria-label="`Remove ${baseName(f.path)} from the project`"
                @click="folders.splice(i, 1)"
              />
            </div>
            <UInputTags
              v-model="f.tags"
              :delimiter="','"
              add-on-blur
              size="sm"
              :placeholder="i === 0 ? 'What it is, e.g. main' : 'What it is, e.g. utils library'"
              :aria-label="`What ${baseName(f.path)} is`"
              class="w-full"
            />
          </li>
        </ul>
        <UButton
          icon="i-lucide-folder-plus"
          label="Add a folder…"
          color="neutral"
          variant="outline"
          class="self-start"
          @click="add"
        />
      </form>
    </template>
    <template #footer>
      <UButton
        color="neutral"
        variant="ghost"
        label="Cancel"
        @click="emit('close')"
      />
      <UButton
        label="Save"
        :loading="saving"
        @click="save"
      />
    </template>
  </UModal>
</template>
