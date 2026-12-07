<script setup lang="ts">
// The Artifacts tab: what omp made for the user in this session (Ompi Artifacts, plans/ARTIFACTS.md:
// files in `local://artifacts/`, with their versions), then, folded, every other file in the
// session's folder: full tool output, plans, subagent transcripts, images. Read-only; text and
// images open in place, anything can be revealed in Finder.
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import type { Session } from '~/composables/useSession'
import { background, errorText } from '~/utils/background'
import { vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import { KIND_LABEL, artifactOfListing, kindOf, titleOf } from '~/utils/omp/artifacts'
import { host } from '~/utils/omp/host'
import type { Artifact, ArtifactContent, ArtifactHistory } from '~/utils/omp/host'

const props = defineProps<{ session: Session }>()
/** Open an artifact on the stage (`ArtifactStage`). */
const emit = defineEmits<{ open: [artifact: { name: string, path: string }] }>()
const toast = useToast()
const report = (description: string) => toast.add({ title: 'Artifacts', description, color: 'error' })

const list = ref<Artifact[]>([])
const history = ref<ArtifactHistory[]>([])
const loading = ref(false)
const error = ref('')

async function load(): Promise<void> {
  const file = props.session.sessionFile.value
  if (!file) return
  loading.value = true
  try {
    const [files, made] = await Promise.all([host.artifacts(file), host.artifactHistory(file)])
    list.value = files
    history.value = made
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

const made = computed(() => history.value.flatMap((h) => {
  const a = list.value.find(f => f.name === `local/artifacts/${h.name}`)
  return a ? [{ a, name: h.name, title: titleOf(h.name), kind: KIND_LABEL[kindOf(h.name)], versions: h.versions.length, at: h.versions.at(-1)?.at ?? a.modified }] : []
}))
const others = computed(() => list.value.filter(f => !artifactOfListing(f.name)))
/** The other files are reference, and a long session has thousands (a subagent run's outputs):
 *  they render only while their list is open, and only the newest OTHERS_SHOWN (plans/W13 O8). */
const OTHERS_SHOWN = 200
const othersOpen = ref(false)
const reveal = (path: string): MenuItems => [[{ label: 'Reveal in Finder', icon: 'i-lucide-folder-search', onSelect: () => background(() => revealItemInDir(path), report) }]]
const folderOf = computed(() => (props.session.sessionFile.value ?? '').replace(/\.jsonl$/, ''))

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
    <div v-if="made.length">
      <button
        v-for="m in made"
        :key="m.a.name"
        v-menu="() => reveal(m.a.path)"
        type="button"
        class="-mx-2 flex w-[calc(100%+1rem)] flex-col rounded-md px-2 py-1.5 text-left text-[13px] text-default hover:bg-elevated"
        :title="m.a.path"
        @click="emit('open', { name: m.name, path: m.a.path })"
      >
        <span class="truncate">{{ m.title }}</span>
        <small class="text-xs text-dimmed">{{ m.kind }} · <span class="num">{{ m.versions }}</span> {{ m.versions === 1 ? 'version' : 'versions' }} · {{ when(m.at) }}</small>
      </button>
    </div>
    <details
      v-if="others.length"
      @toggle="othersOpen = ($event.target as HTMLDetailsElement).open"
    >
      <summary class="cursor-default pb-1 text-xs text-muted select-none">
        Session files <span class="num">{{ others.length }}</span>
      </summary>
      <template v-if="othersOpen">
        <button
          v-for="a in others.slice(0, OTHERS_SHOWN)"
          :key="a.name"
          v-menu="() => reveal(a.path)"
          type="button"
          class="-mx-2 flex w-[calc(100%+1rem)] flex-col rounded-md px-2 py-1.5 text-left text-[13px] text-default hover:bg-elevated"
          :title="a.path"
          @click="background(() => show(a), report)"
        >
          <span class="truncate">{{ a.name }}</span>
          <small class="text-xs text-dimmed">{{ kind(a.name) }} · <span class="num">{{ size(a.size) }}</span> · {{ when(a.modified) }}</small>
        </button>
        <button
          v-if="others.length > OTHERS_SHOWN"
          type="button"
          class="side-note mt-1 flex items-center gap-1 hover:text-highlighted"
          @click="background(() => revealItemInDir(folderOf), report)"
        >
          And {{ (others.length - OTHERS_SHOWN).toLocaleString() }} more: show the folder in Finder<UIcon
            name="i-lucide-chevron-right"
            class="size-3.5"
          />
        </button>
      </template>
    </details>
    <p
      v-if="error"
      class="text-xs text-error"
    >
      {{ error }}
    </p>
    <p class="side-note flex items-center gap-1">
      <UIcon
        v-if="!made.length"
        name="i-mg-sparkle"
        class="deco mr-1.5 size-7 shrink-0 text-dimmed"
      />
      <span class="flex-1">{{ made.length
        ? 'Pages, tables and files omp made in this session. Open one to view it.'
        : list.length ? 'omp hasn\'t made anything for you in this session yet.'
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
