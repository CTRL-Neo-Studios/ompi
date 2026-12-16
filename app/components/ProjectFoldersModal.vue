<script setup lang="ts">
// Project records (plans/W63-projects-as-records.md §3.2). Keep tags with their folder when
// reordering, and edit a local copy so cancelling never changes a running session.
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import type { Workspace } from '~/composables/useWorkspaces'
import { errorText } from '~/utils/background'
import { host } from '~/utils/omp/host'
import { baseName, sameFolder } from '~/utils/paths'
import { projectPaths } from '~/utils/projects'

const props = defineProps<{ project?: Workspace, initialFolders?: string[] }>()
const emit = defineEmits<{ close: [saved?: Workspace] }>()
const ws = useWorkspaces()
const toast = useToast()

const working = computed(() => props.project && ws.workingFolders(props.project.id))
const original = props.project ? projectPaths(props.project) : []
const folders = ref<{ path: string, tags: string[] }[]>([])
const paths = computed(() => folders.value.map(f => f.path))
const main = computed(() => paths.value[0])
const typedName = ref(props.project?.name)
const name = computed({
  get: () => typedName.value ?? (main.value ? baseName(main.value) || main.value : ''),
  set: (value: string) => { typedName.value = value },
})

function addFolders(selected: string[]): void {
  const seen = new Set(paths.value.map(sameFolder))
  let skipped = false
  for (const path of selected) {
    const key = sameFolder(path)
    if (seen.has(key)) {
      skipped = true
      continue
    }
    seen.add(key)
    folders.value.push({ path, tags: [...(props.project?.prefs.tags?.[path] ?? [])] })
  }
  if (skipped) toast.add({ title: 'Folders already in this project were skipped', color: 'neutral' })
}
addFolders(props.project ? original : props.initialFolders ?? [])

async function add(): Promise<void> {
  try {
    const title = main.value ? `Add a folder to ${name.value.trim() || 'this project'}` : 'Choose project folders'
    const picked = await openDialog({ directory: true, multiple: true, title })
    if (picked?.length) addFolders(picked)
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t choose folders', description: errorText(e), color: 'error' })
  }
}

const missing = shallowRef<Set<string>>()
const checkError = ref('')
async function checkFolders(): Promise<void> {
  const selected = paths.value
  missing.value = undefined
  checkError.value = ''
  if (!selected.length) return
  try {
    const absent = await host.missingFolders(selected)
    if (selected === paths.value) missing.value = new Set(absent)
  }
  catch (e) {
    if (selected === paths.value) checkError.value = errorText(e)
  }
}
watch(paths, checkFolders, { immediate: true })

const folderSection = useTemplateRef<HTMLElement>('folderSection')
function focusFolder(index: number) {
  nextTick(() => {
    const section = folderSection.value
    const row = section?.querySelector<HTMLElement>(`[data-folder-index="${index}"]`)
    ;(row ?? section)?.focus()
  })
}

function move(from: number, to: number): void {
  folders.value.splice(to, 0, ...folders.value.splice(from, 1))
  focusFolder(to)
}

function remove(index: number) {
  folders.value.splice(index, 1)
  focusFolder(Math.min(index, folders.value.length - 1))
}

// Tauri handles native file drops, so use pointer capture for reordering inside the dialog.
const drag = ref<{ from: number, to: number }>()
function startDrag(e: PointerEvent, from: number): void {
  const grip = e.currentTarget as HTMLElement
  grip.setPointerCapture(e.pointerId)
  drag.value = { from, to: from }
}
function trackDrag(e: PointerEvent): void {
  if (!drag.value) return
  const row = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-folder-index]')
  drag.value.to = row ? Number(row.dataset.folderIndex) : drag.value.from
}
function drop(): void {
  if (drag.value && drag.value.from !== drag.value.to) move(drag.value.from, drag.value.to)
  drag.value = undefined
}

const saving = ref(false)
const canSave = computed(() => !!name.value.trim() && !!main.value && !!missing.value && !missing.value.has(main.value))
async function save(): Promise<void> {
  const first = main.value
  if (!first || !canSave.value || saving.value) return
  saving.value = true
  try {
    const prefs = {
      name: name.value.trim(),
      extraDirs: paths.value.slice(1),
      tags: Object.fromEntries(folders.value.filter(f => f.tags.length).map(f => [f.path, f.tags])),
    }
    if (!props.project) {
      emit('close', await ws.createProject(first, prefs))
      return
    }
    // Sessions still holding a removed folder lose it; re-adding it undoes the drop.
    const kept = new Set(paths.value.map(sameFolder))
    const dropped = [...(props.project.prefs.dropped ?? []), ...original].filter(p => !kept.has(sameFolder(p)))
    emit('close', await ws.updateProject(props.project.id, first, { ...prefs, dropped }))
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
    :title="project ? 'Project settings' : 'New project'"
    description="New sessions start in the main folder and can use the other available folders."
    :close="false"
    :dismissible="!saving"
    :ui="{ content: 'max-w-xl motion-reduce:animate-none!', overlay: 'motion-reduce:animate-none!', footer: 'flex-wrap justify-end' }"
  >
    <template #body>
      <!-- Enter ends a tag, so it doesn't save: Save does. -->
      <form
        class="flex flex-col gap-5"
        :inert="saving"
        @submit.prevent
      >
        <UFormField
          label="Name"
          required
          :error="typedName !== undefined && !name.trim() && 'Enter a project name.'"
        >
          <UInput
            v-model="name"
            required
            :placeholder="main ? 'Project name' : 'Defaults to the first folder’s name'"
            class="w-full"
          />
        </UFormField>
        <section
          ref="folderSection"
          aria-label="Folders"
          tabindex="-1"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 class="text-sm font-medium text-highlighted">
              Folders
            </h3>
            <UButton
              icon="i-lucide-folder-plus"
              :label="folders.length ? 'Add folders…' : 'Choose folders…'"
              color="neutral"
              variant="outline"
              size="sm"
              @click="add"
            />
          </div>
          <p class="mt-1 text-xs text-muted">
            {{ folders.length ? 'Tags tell omp what each folder is for. Press Enter or comma after each tag.' : 'Choose at least one folder to start.' }}
          </p>
          <ol
            v-if="folders.length"
            class="mt-1 divide-y divide-muted"
          >
            <li
              v-for="(f, i) in folders"
              :key="f.path"
              :data-folder-index="i"
              tabindex="-1"
              :aria-label="`${i === 0 ? 'Main' : 'Additional'} folder: ${f.path}`"
              class="relative flex items-start gap-2 py-3 last:pb-0"
              :class="{ 'opacity-50': drag?.from === i }"
            >
              <div
                v-if="drag?.to === i && drag.from !== i"
                class="pointer-events-none absolute inset-x-0 h-0.5 bg-primary"
                :class="drag.from < i ? 'bottom-0' : 'top-0'"
              />
              <span
                v-if="folders.length > 1"
                class="mt-1 flex h-8 cursor-grab touch-none items-center text-dimmed hover:text-default active:cursor-grabbing"
                title="Drag to reorder"
                aria-hidden="true"
                @pointerdown.left.prevent="startDrag($event, i)"
                @pointermove="trackDrag"
                @pointerup="drop"
                @lostpointercapture="drag = undefined"
              >
                <UIcon
                  name="i-lucide-grip-vertical"
                  class="size-4"
                />
              </span>
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center justify-between gap-1">
                  <UBadge
                    v-if="i === 0"
                    label="Main folder"
                    variant="subtle"
                    size="sm"
                  />
                  <UButton
                    v-else
                    label="Make main"
                    :aria-label="`Make ${f.path} the main folder`"
                    color="neutral"
                    variant="subtle"
                    size="xs"
                    @click="move(i, 0)"
                  />
                  <div class="flex items-center gap-1">
                    <UButton
                      v-if="folders.length > 1"
                      icon="i-lucide-chevron-up"
                      size="xs"
                      color="neutral"
                      variant="ghost"
                      :disabled="i === 0"
                      :aria-label="`Move ${f.path} up`"
                      @click="move(i, i - 1)"
                    />
                    <UButton
                      v-if="folders.length > 1"
                      icon="i-lucide-chevron-down"
                      size="xs"
                      color="neutral"
                      variant="ghost"
                      :disabled="i === folders.length - 1"
                      :aria-label="`Move ${f.path} down`"
                      @click="move(i, i + 1)"
                    />
                    <UButton
                      icon="i-lucide-x"
                      size="xs"
                      color="neutral"
                      variant="ghost"
                      :aria-label="`Remove ${f.path} from the project`"
                      :disabled="working?.has(sameFolder(f.path))"
                      @click="remove(i)"
                    />
                  </div>
                </div>
                <ProjectPath
                  :path="f.path"
                  class="my-1.5"
                />
                <p
                  v-if="missing?.has(f.path)"
                  class="mb-1.5 text-xs text-warning"
                >
                  {{ i ? 'Not found. Sessions will skip this folder.' : 'Not found.' }}
                </p>
                <p
                  v-if="working?.has(sameFolder(f.path))"
                  class="mb-1.5 text-xs text-muted"
                >
                  Close sessions working here before removing this folder.
                </p>
                <UInputTags
                  v-model="f.tags"
                  delimiter=","
                  add-on-blur
                  size="sm"
                  placeholder="Add tags…"
                  :ui="{ input: 'min-w-20 max-w-full', item: 'max-w-full' }"
                  :aria-label="`Tags for ${f.path}`"
                  class="w-full"
                />
              </div>
            </li>
          </ol>
          <div
            v-if="checkError || (main && missing?.has(main))"
            role="alert"
            class="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm wrap-anywhere text-error"
          >
            {{ checkError ? `Couldn’t check folders: ${checkError}` : 'Choose an available folder as the main folder.' }}
            <UButton
              label="Check again"
              color="neutral"
              variant="ghost"
              size="sm"
              class="shrink-0"
              @click="checkFolders"
            />
          </div>
        </section>
      </form>
    </template>
    <template #footer>
      <p
        v-if="project"
        class="me-auto basis-72 text-xs text-muted"
      >
        <template v-if="working?.size">
          Open sessions keep their working folder. Saving updates the project name, tags and available folders for them too.
        </template>
        <template v-else>
          No sessions are open in this project.
        </template>
        Removing a folder doesn’t delete files or sessions.
      </p>
      <UButton
        color="neutral"
        variant="ghost"
        label="Cancel"
        :disabled="saving"
        @click="emit('close')"
      />
      <UButton
        :label="project ? 'Save' : 'Create project'"
        :disabled="!canSave"
        :loading="saving"
        @click="save"
      />
    </template>
  </UModal>
</template>
