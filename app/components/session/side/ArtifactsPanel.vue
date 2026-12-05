<script setup lang="ts">
// The session's artifact folder: full tool output omp saved, plans, subagent transcripts and
// images. Read-only; text and images open in place, anything can be revealed in Finder.
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import type { Session } from '~/composables/useSession'
import { background, errorText } from '~/utils/background'
import { host } from '~/utils/omp/host'
import type { Artifact, ArtifactContent } from '~/utils/omp/host'

const props = defineProps<{ session: Session }>()
const toast = useToast()
const report = (description: string) => toast.add({ title: 'Artifacts', description, color: 'error' })

const list = ref<Artifact[]>([])
const loading = ref(false)
const error = ref('')

async function load(): Promise<void> {
  const file = props.session.sessionFile.value
  if (!file) return
  loading.value = true
  try {
    list.value = await host.artifacts(file)
    error.value = ''
  }
  catch (e) {
    error.value = errorText(e)
  }
  finally {
    loading.value = false
  }
}
// New artifacts appear as tools run: reload when a turn settles.
watch([() => props.session.sessionFile.value, () => props.session.settled.value], () => void load(), { immediate: true })

const open = ref(false)
const shown = ref<{ artifact: Artifact, content: ArtifactContent }>()
async function show(a: Artifact): Promise<void> {
  const file = props.session.sessionFile.value
  if (!file) return
  shown.value = { artifact: a, content: await host.readArtifact(file, a.name) }
  open.value = true
}

function size(n: number): string {
  return n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} kB` : `${(n / 1024 ** 2).toFixed(1)} MB`
}
const when = (ms: number) => new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
/** What a file is, for the line under its name. */
function kind(name: string): string {
  if (/\.(png|jpe?g|gif|webp)$/i.test(name)) return 'Image'
  if (name.endsWith('.md')) return 'Document'
  if (name.endsWith('.jsonl') || name.endsWith('.json')) return 'Data'
  if (name.endsWith('.log')) return 'Tool output'
  return 'File'
}
</script>

<template>
  <div class="side-pane">
    <div>
      <UContextMenu
        v-for="a in list"
        :key="a.name"
        :items="[[{ label: 'Reveal in Finder', icon: 'i-lucide-folder-search', onSelect: () => background(() => revealItemInDir(a.path), report) }]]"
      >
        <button
          type="button"
          class="-mx-2 flex w-[calc(100%+1rem)] flex-col rounded-md px-2 py-1.5 text-left text-[13px] text-default hover:bg-elevated"
          :title="a.path"
          @click="background(() => show(a), report)"
        >
          <span class="truncate">{{ a.name }}</span>
          <small class="text-xs text-dimmed">{{ kind(a.name) }} · <span class="num">{{ size(a.size) }}</span> · {{ when(a.modified) }}</small>
        </button>
      </UContextMenu>
    </div>
    <p
      v-if="error"
      class="text-xs text-error"
    >
      {{ error }}
    </p>
    <p class="side-note flex items-center gap-1">
      <span class="flex-1">{{ list.length
        ? 'Files omp saved for this session. Open one to view it.'
        : session.sessionFile.value ? 'omp hasn\'t saved any files for this session yet.' : 'The session has no file yet.' }}</span>
      <UButton
        icon="i-lucide-refresh-cw"
        size="xs"
        variant="ghost"
        aria-label="Reload"
        :loading="loading"
        @click="load"
      />
    </p>

    <UModal
      v-model:open="open"
      :title="shown?.artifact.name"
      :ui="{ content: 'max-w-4xl' }"
    >
      <template #body>
        <template v-if="shown">
          <template v-if="shown.content.kind === 'text'">
            <pre class="max-h-[70vh] overflow-auto text-xs break-all whitespace-pre-wrap">{{ shown.content.text }}</pre>
            <p
              v-if="shown.content.truncated"
              class="mt-2 text-xs text-muted"
            >
              Showing the first 512 kB.
            </p>
          </template>
          <img
            v-else-if="shown.content.kind === 'image'"
            :src="`data:${shown.content.mime};base64,${shown.content.base64}`"
            :alt="shown.artifact.name"
            class="max-h-[70vh] w-full object-contain"
          >
          <p
            v-else-if="shown.content.kind === 'binary'"
            class="text-sm text-muted"
          >
            A binary file of {{ size(shown.content.size) }}. Reveal it in Finder to open it.
          </p>
        </template>
      </template>
    </UModal>
  </div>
</template>
