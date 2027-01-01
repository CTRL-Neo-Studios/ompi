<script setup lang="ts">
import { errorText } from '~/utils/background'
import { artifactName } from '~/utils/omp/artifacts'
import { below, moveFolders } from '~/utils/omp/artifact-catalog'
import type { ArtifactAction, Organize } from '~/utils/omp/artifact-catalog'
import { host } from '~/utils/omp/host'
import { baseName, parentOf } from '~/utils/paths'

const props = defineProps<{ file: string, request: ArtifactAction, organize: Organize }>()
const emit = defineEmits<{ close: [], done: [destination: string], refresh: [] }>()
const { action, name } = props.request
const sourceFolder = action === 'create' ? name : parentOf(name)
const title = { create: 'New folder', rename: 'Rename folder', move: 'Move to…', remove: 'Remove empty folder?' }[action]
const saveLabel = { create: 'Create', rename: 'Rename', move: 'Move', remove: 'Remove empty folder' }[action]
const busy = ref(false)
const failure = ref('')
const loading = ref(false)
const listError = ref('')
const choices = shallowRef<{ path: string, label: string }[]>([])
const selected = shallowRef<{ path: string, label: string }>()
const newFolder = ref(false)
const input = ref(action === 'rename' ? baseName(name) : '')
const naming = computed(() => action === 'rename' || action === 'create' || newFolder.value)
const invalid = computed(() => naming.value && (!input.value.trim() || input.value.includes('/') || !artifactName(input.value)))
const parent = computed(() => selected.value?.path ?? sourceFolder)
const target = computed(() => naming.value ? below(parent.value, input.value) : parent.value)
const destination = computed(() => action === 'move' ? below(target.value, baseName(name)) : target.value)
const canSubmit = computed(() => !busy.value && !invalid.value && (action !== 'move' || !!selected.value) && destination.value !== name)

async function loadFolders() {
  loading.value = true
  listError.value = ''
  try {
    const { folders } = await host.artifactFolder(props.file, '', true)
    choices.value = moveFolders(folders, name)
    selected.value = choices.value.find(f => f.path === sourceFolder) ?? choices.value[0]
  }
  catch (e) {
    listError.value = errorText(e)
  }
  finally {
    loading.value = false
  }
}
if (action === 'move') void loadFolders()

let live = true
onBeforeUnmount(() => {
  live = false
})
async function submit() {
  if (!canSubmit.value) return
  busy.value = true
  failure.value = ''
  const to = destination.value
  let created = false
  try {
    if (action === 'remove') await props.organize('remove', name)
    else if (action === 'create') await props.organize('create', to)
    else {
      // Don't create anything until Move is confirmed. A retry reuses the created folder.
      if (newFolder.value) {
        const path = target.value
        await props.organize('create', path)
        if (!live) return
        selected.value = { path, label: `Artifacts/${path}` }
        choices.value = [...choices.value, selected.value]
        newFolder.value = false
        input.value = ''
        created = true
      }
      await props.organize('move', name, to)
    }
    if (live) emit('done', to)
  }
  catch (e) {
    failure.value = errorText(e)
    if (live && created) emit('refresh')
  }
  finally {
    busy.value = false
  }
}
</script>

<template>
  <UModal
    open
    :title="title"
    :dismissible="!busy"
    :close="!busy"
    @update:open="on => !on && emit('close')"
  >
    <template #body>
      <form
        class="flex flex-col gap-3 text-sm wrap-anywhere"
        @submit.prevent="submit"
      >
        <p class="text-muted">
          {{ action === 'create' ? 'Create in' : action === 'remove' ? 'Remove' : action === 'rename' ? 'Rename' : 'Move' }}
          <strong class="text-default">{{ name ? `Artifacts/${name}` : 'Artifacts' }}</strong>
        </p>
        <p v-if="action === 'remove'">
          Only an empty folder can be removed. No files will be deleted.
        </p>
        <template v-if="action === 'move'">
          <p
            v-if="listError"
            class="text-error"
            role="alert"
          >
            {{ listError }}
            <UButton
              variant="link"
              label="Retry"
              @click="loadFolders"
            />
          </p>
          <UFormField
            v-else
            label="Destination folder"
          >
            <USelectMenu
              v-model="selected"
              :items="choices"
              by="path"
              :loading="loading"
              :disabled="busy || loading"
              :virtualize="choices.length > 60"
              :search-input="{ placeholder: 'Find a folder' }"
              class="w-full"
            />
          </UFormField>
          <UButton
            v-if="selected"
            icon="i-lucide-folder-plus"
            class="self-start"
            color="neutral"
            variant="subtle"
            size="sm"
            :disabled="busy"
            :label="newFolder ? 'Use existing folder' : 'New folder…'"
            @click="newFolder = !newFolder"
          />
        </template>
        <UFormField
          v-if="naming"
          label="Folder name"
          :error="input && invalid ? 'Enter one folder name without slashes, colons, control characters or a leading dot.' : undefined"
        >
          <UInput
            v-model="input"
            autofocus
            :disabled="busy"
            class="w-full"
          />
        </UFormField>
        <p v-if="action === 'move' && selected && !invalid">
          Destination: <strong>Artifacts/{{ destination }}</strong>
          <span
            v-if="destination === name"
            class="block text-muted"
          >Choose a different folder.</span>
        </p>
        <p
          v-if="failure"
          role="alert"
          class="text-error"
        >
          {{ failure }}
        </p>
        <div class="flex flex-wrap justify-end gap-2">
          <UButton
            color="neutral"
            variant="ghost"
            label="Cancel"
            :disabled="busy"
            @click="emit('close')"
          />
          <UButton
            type="submit"
            :label="failure ? 'Retry' : saveLabel"
            :loading="busy"
            :disabled="!canSubmit"
            :color="action === 'remove' ? 'error' : 'primary'"
          />
        </div>
      </form>
    </template>
  </UModal>
</template>
