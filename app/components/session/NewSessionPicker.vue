<script setup lang="ts">
import type { CommandPaletteItem } from '@nuxt/ui'
import ConfirmModal from '~/components/ConfirmModal.vue'
import type { Session } from '~/composables/useSession'
import { NO_PROJECT } from '~/composables/useWorkspaces'
import type { Workspace } from '~/composables/useWorkspaces'
import { background } from '~/utils/background'

const props = defineProps<{ session?: Session }>()
const emit = defineEmits<{ close: [] }>()
const ws = useWorkspaces()
const overlay = useOverlay()
const folders = useProjectFolders()
const report = useReport()()

function choose(project?: Workspace) {
  const source = props.session
  emit('close')
  background(async () => {
    if (project && project.id === source?.target.workspaceId) return
    if (source?.drafting.value) {
      const ok = await overlay.create(ConfirmModal, { destroyOnClose: true }).open({
        title: 'Start in a new tab?',
        description: 'Your draft and attachments will stay in this tab. The new session will use its own access settings.',
        action: 'Start separately',
        safe: true,
      }).result
      if (!ok) return
    }
    const destination = project ?? await folders()
    if (destination) await newSessionIn(destination, source)
  }, report)
}

const groups = computed(() => {
  const projects = ws.workspaces.value
  return [{
    id: 'projects',
    postFilter: (term: string, found: CommandPaletteItem[]) => term ? found : found.slice(0, 6),
    items: projects.map(w => ({
      label: w.name,
      suffix: w.prefs.extraDirs.length ? `${w.prefs.extraDirs.length + 1} folders` : '1 folder',
      icon: 'i-lucide-layers',
      active: w.id === props.session?.target.workspaceId,
      onSelect: () => choose(w),
    })),
  }, {
    id: 'other',
    ignoreFilter: true,
    items: [{
      label: 'No project',
      suffix: 'One-off conversation',
      icon: 'i-lucide-message-square-dashed',
      active: props.session?.target.workspaceId === NO_PROJECT,
      disabled: !ws.noProject.value,
      onSelect: () => choose(ws.noProject.value),
    }, {
      label: 'New project…',
      icon: 'i-lucide-folder-plus',
      onSelect: () => choose(),
    }],
  }]
})
</script>

<template>
  <UCommandPalette
    :groups="groups"
    placeholder="Choose a project…"
    :close="false"
    class="max-h-[min(24rem,var(--reka-popover-content-available-height))] w-[min(23rem,calc(100vw-2rem))]"
  />
</template>
