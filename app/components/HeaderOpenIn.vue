<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import type { Session } from '~/composables/useSession'
import { host } from '~/utils/omp/host'
import { tilde } from '~/utils/paths'
import { fileManager } from '~/utils/platform'

const props = defineProps<{ session: Session }>()
const { home } = useWorkspaces()
const { names } = useFolders(props.session)
const report = useReport()
const editors = shallowRef<string[]>([])
const icons: Record<string, string> = {
  'VS Code': 'i-simple-icons-visualstudiocode',
  'Zed': 'i-simple-icons-zedindustries',
  'Cursor': 'i-simple-icons-cursor',
  'WebStorm': 'i-simple-icons-webstorm',
  'Rider': 'i-simple-icons-rider',
  'IntelliJ IDEA': 'i-simple-icons-intellijidea',
  'PyCharm': 'i-simple-icons-pycharm',
  'GoLand': 'i-simple-icons-goland',
  'Sublime Text': 'i-simple-icons-sublimetext',
  'Xcode': 'i-simple-icons-xcode',
}

// Discover only when asked, including editors installed since ompi started.
async function discover(open: boolean) {
  if (!open) return
  try {
    editors.value = await host.folderEditors()
  }
  catch (e) {
    report('find installed editors')(e)
  }
}
const items = computed<DropdownMenuItem[][]>(() => {
  const { cwd, project } = props.session.target
  const folders = project?.()?.folders ?? []
  function destination(editor?: string): DropdownMenuItem {
    const label = editor ?? fileManager
    const icon = editor ? icons[editor] : 'i-lucide-folder-open'
    const open = (path: string) => host.openFolder(path, editor).catch(report(`open the folder in ${label}`))
    if (folders.length < 2) return { label, icon, onSelect: () => open(cwd) }
    return {
      label,
      icon,
      children: folders.map(({ path }, i) => ({
        label: names.value[i],
        description: tilde(path, home.value),
        icon: path === cwd ? 'i-lucide-folder-open' : 'i-lucide-folder',
        onSelect: () => open(path),
      })),
    }
  }
  const groups = [[destination()]]
  if (editors.value.length) groups.push(editors.value.map(destination))
  return groups
})
</script>

<template>
  <UDropdownMenu
    :items="items"
    :content="{ align: 'end', sideOffset: 6 }"
    :ui="{ content: 'min-w-44 max-w-[min(22rem,90vw)]', itemDescription: 'whitespace-normal wrap-anywhere' }"
    @update:open="discover"
  >
    <UButton
      icon="i-lucide-external-link"
      color="neutral"
      variant="ghost"
      size="sm"
      class="shrink-0 text-muted"
      aria-label="Open in"
      title="Open in…"
    >
      <span class="hidden @2xl:inline">Open in</span>
      <UIcon
        name="i-lucide-chevron-down"
        class="hidden size-3 @2xl:inline-block"
      />
    </UButton>
  </UDropdownMenu>
</template>
