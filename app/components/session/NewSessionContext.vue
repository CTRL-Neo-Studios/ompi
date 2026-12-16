<script setup lang="ts">
import type { Session } from '~/composables/useSession'
import { NO_PROJECT } from '~/composables/useWorkspaces'
import { projectPaths } from '~/utils/projects'
import { baseName, tilde } from '~/utils/paths'
import { copyItem, revealItem, vMenu } from '~/utils/menus'

const props = defineProps<{ session: Session }>()
const tabs = useTabs()
const ws = useWorkspaces()
const choose = ref(false)
const foldersOpen = ref(false)
const edit = useProjectFolders()
const project = computed(() => ws.byId(props.session.target.workspaceId))
const oneOff = computed(() => props.session.target.workspaceId === NO_PROJECT)
const name = computed(() => project.value?.name ?? baseName(props.session.target.cwd))
const paths = computed(() => project.value && !oneOff.value ? projectPaths(project.value) : [])
onMounted(() => useField().pulse())
</script>

<template>
  <div class="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-1">
    <UPopover
      v-model:open="choose"
      :content="{ align: 'start', sideOffset: 6 }"
    >
      <button
        type="button"
        class="flex min-w-0 items-center gap-2 rounded-lg px-1.5 py-1 text-base font-medium text-highlighted hover:bg-elevated aria-expanded:bg-elevated"
        :aria-label="`Choose a project, currently ${name}`"
        :title="session.target.cwd"
      >
        <UIcon
          :name="oneOff ? 'i-lucide-message-square-dashed' : 'i-lucide-layers'"
          class="size-5 shrink-0 text-primary"
        />
        <span class="truncate">{{ name }}</span>
        <UIcon
          name="i-lucide-chevron-down"
          class="size-3.5 shrink-0 text-muted"
        />
      </button>
      <template #content>
        <NewSessionPicker
          :session="session"
          @close="choose = false"
        />
      </template>
    </UPopover>
    <div
      v-if="paths.length"
      class="flex min-w-0 items-center gap-1"
    >
      <UPopover
        v-model:open="foldersOpen"
        :content="{ align: 'end' }"
      >
        <button
          type="button"
          class="rounded-md px-2 py-1 text-[13px] whitespace-nowrap text-muted hover:bg-elevated hover:text-highlighted aria-expanded:bg-elevated"
        >
          {{ paths.length }} {{ paths.length === 1 ? 'folder' : 'folders' }}
        </button>
        <template #content>
          <div class="w-[min(24rem,calc(100vw-2rem))] p-2">
            <ol class="max-h-48 overflow-y-auto">
              <li
                v-for="(path, i) in paths"
                :key="path"
                v-menu="() => [revealItem(path), copyItem('Copy path', path)]"
                class="flex items-center gap-2 px-2 py-1.5 text-sm"
              >
                <UIcon
                  name="i-lucide-folder"
                  class="size-4 shrink-0 text-muted"
                />
                <span class="min-w-0 flex-1 [overflow-wrap:anywhere] select-text">{{ tilde(path, ws.home.value) }}</span>
                <span
                  v-if="!i"
                  class="text-xs text-muted"
                >Main</span>
              </li>
            </ol>
            <UButton
              label="Edit project…"
              icon="i-lucide-settings-2"
              color="neutral"
              variant="ghost"
              class="mt-1 w-full"
              @click="foldersOpen = false; edit(project)"
            />
          </div>
        </template>
      </UPopover>
      <HeaderBranch
        v-if="tabs.activeSession.value === session"
        :session="session"
      />
    </div>
  </div>
</template>
