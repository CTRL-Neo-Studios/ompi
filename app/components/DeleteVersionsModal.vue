<script setup lang="ts">
// Opened through useOverlay() from a conversation's "Delete earlier versions…" (plans/W29 §3.5):
// the files it went back from, what each holds that it no longer has, and a choice of which to
// delete, opening with the ones that hold no answer of their own. Resolves with how many went.
import type { DropdownMenuItem } from '@nuxt/ui'
import { NO_PROJECT } from '~/composables/useWorkspaces'
import { errorText } from '~/utils/background'
import { copyItem, revealItem, vMenu } from '~/utils/menus'
import { host } from '~/utils/omp/host'
import type { SessionMeta, Version } from '~/utils/omp/types'
import { baseName } from '~/utils/paths'
import { shortAgo, sizeText } from '~/utils/sessions'

const props = defineProps<{ file: string, versions: SessionMeta[] }>()
const emit = defineEmits<{ close: [deleted: number] }>()
const tabs = useTabs()
const ws = useWorkspaces()
const toast = useToast()

/** What each file holds that `file` lacks; a file absent holds nothing of its own. Undefined
 *  until the host answers. */
const own = shallowRef<Map<string, Version>>()
const failed = ref<string>()
const chosen = reactive(new Set<string>())
host.sessionVersions(props.file, props.versions.map(v => v.file)).then((list) => {
  own.value = new Map(list.map(v => [v.file, v]))
  for (const s of props.versions) if (!own.value.get(s.file)?.answered) chosen.add(s.file)
}, e => (failed.value = errorText(e)))

const openFiles = computed(() => new Set(tabs.tabs.value.flatMap(t => (t.kind === 'session' ? [tabs.sessionOf(t.id)?.sessionFile.value ?? t.target.file] : []))))
const rows = computed(() => props.versions.map(s => ({ s, v: own.value?.get(s.file), open: openFiles.value.has(s.file) })))
type Row = (typeof rows.value)[number]
// A file open in a tab stays: deleting it would pull it from under the running omp.
const picked = computed(() => rows.value.filter(r => chosen.has(r.s.file) && !r.open))

const title = computed(() => {
  const n = picked.value.length
  return `${n} of ${props.versions.length} earlier ${props.versions.length === 1 ? 'version' : 'versions'}, ${sizeText(picked.value.reduce((t, r) => t + (r.v?.bytes ?? r.s.bytes ?? 0), 0))}`
})
const text = (r: Row) => (r.v ? r.v.prompt ?? 'No prompt of its own' : own.value ? 'Nothing the conversation doesn\'t still have' : baseName(r.s.file))
const facts = (r: Row) => [
  shortAgo(r.s.lastActivityMs),
  sizeText(r.v?.bytes ?? r.s.bytes ?? 0),
  ...(r.open ? ['open in a tab, close it to delete'] : []),
  ...(!r.v ? [] : !r.v.answered ? ['stopped before answering'] : r.v.turns > 1 ? [`has ${r.v.turns} turns the conversation no longer has`] : ['has an answer the conversation no longer has']),
].join(' · ')

function openVersion(s: SessionMeta) {
  const w = ws.byPath(s.cwd)
  emit('close', 0)
  tabs.openSession({ cwd: s.cwd, workspaceId: w?.id ?? NO_PROJECT, file: s.file, extraDirs: w?.prefs.extraDirs })
}
const rowMenu = (r: Row): DropdownMenuItem[][] => [
  [{ label: 'Open this version', icon: 'i-lucide-square-arrow-out-up-right', onSelect: () => openVersion(r.s) }],
  [...(r.v?.prompt ? [copyItem('Copy its first prompt', r.v.prompt)] : []), revealItem(r.s.file)],
]

const busy = ref(false)
async function remove() {
  busy.value = true
  let n = 0
  try {
    for (const r of picked.value.slice()) {
      await ws.deleteSession(r.s.file)
      n++
    }
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t delete every version', description: errorText(e), color: 'error' })
  }
  emit('close', n)
}
</script>

<template>
  <UModal
    :title="title"
    description="Files this conversation went back from. It keeps everything it still has; what only a deleted file holds is gone. This can't be undone."
    :close="false"
    :ui="{ footer: 'flex-row-reverse justify-start' }"
  >
    <template #body>
      <UAlert
        v-if="failed"
        color="error"
        variant="subtle"
        icon="i-lucide-circle-alert"
        title="Couldn't read what these versions hold"
        :description="failed"
        class="mb-3"
      />
      <div
        v-if="!own && !failed"
        class="flex flex-col gap-2"
      >
        <USkeleton
          v-for="s in versions"
          :key="s.file"
          class="h-9 w-full"
        />
      </div>
      <ul
        v-else
        class="-mx-2 max-h-80 overflow-y-auto"
      >
        <li
          v-for="r in rows"
          :key="r.s.file"
          v-menu="() => rowMenu(r)"
          class="flex items-start gap-1 rounded-md px-2 py-1.5 hover:bg-elevated"
        >
          <UCheckbox
            :model-value="chosen.has(r.s.file) && !r.open"
            :disabled="r.open"
            :label="text(r)"
            :description="facts(r)"
            :ui="{ root: 'min-w-0 flex-1', wrapper: 'min-w-0', label: 'block truncate', description: 'text-xs text-dimmed' }"
            @update:model-value="v => (v ? chosen.add(r.s.file) : chosen.delete(r.s.file))"
          />
          <UDropdownMenu
            :items="rowMenu(r)"
            :content="{ align: 'end' }"
          >
            <UButton
              icon="i-lucide-ellipsis"
              color="neutral"
              variant="ghost"
              size="xs"
              class="text-muted"
              aria-label="Version actions"
            />
          </UDropdownMenu>
        </li>
      </ul>
    </template>
    <template #footer>
      <UButton
        color="error"
        :label="`Delete ${picked.length}`"
        :disabled="!picked.length"
        :loading="busy"
        @click="remove"
      />
      <UButton
        color="neutral"
        variant="ghost"
        label="Cancel"
        :disabled="busy"
        @click="emit('close', 0)"
      />
    </template>
  </UModal>
</template>
