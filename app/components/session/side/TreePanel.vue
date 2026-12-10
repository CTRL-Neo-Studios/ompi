<script setup lang="ts">
// Tree (UI-OVERHAUL §7, Right sidebar): the session's turns only, one connector per level. The
// branch the conversation is on is solid, other branches hollow, and the current turn carries the
// accent. Pick a turn, then Switch here, Summarize and switch, or Label. A turn on the current
// branch shows its place in the chat instead; rewinding is done from the message.
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import LabelModal from '~/components/LabelModal.vue'
import { searchTree } from '~/utils/omp/insights'
import type { TurnNode } from '~/utils/omp/sidebar'
import { turnOf, turnTree } from '~/utils/omp/sidebar'

const props = defineProps<{ session: Session, pick?: { entryId: string, seq: number } }>()
const emit = defineEmits<{ reveal: [entryId: string] }>()
const toast = useToast()
const report = useReport()
const overlay = useOverlay()

const query = ref('')
const turns = computed(() => turnTree(props.session.tree.value, props.session.leafId.value, props.session.entryLabels.value))
const byId = computed(() => {
  const out = new Map<string, TurnNode>()
  const walk = (list: TurnNode[]) => list.forEach((t) => {
    out.set(t.id, t)
    walk(t.children)
  })
  walk(turns.value)
  return out
})
const hits = computed(() => searchTree(props.session.tree.value, props.session.entryLabels.value, query.value))
const selectedId = ref<string>()
const selected = computed(() => (selectedId.value ? byId.value.get(selectedId.value) : undefined))

async function run(what: string, fn: () => Promise<void>) {
  try {
    await fn()
  }
  catch (e) {
    toast.add({ title: `Couldn't ${what}`, description: errorText(e), color: 'error' })
  }
}

function select(t: TurnNode) {
  selectedId.value = t.id
  if (t.onPath) emit('reveal', t.id)
}

function showTurn(id: string) {
  query.value = ''
  selectedId.value = id
  void nextTick(() => document.getElementById(`turn-${id}`)?.scrollIntoView({ block: 'nearest' }))
}
// "Show in tree" from a message picks out its turn.
watch(() => props.pick?.seq, () => {
  const id = props.pick && turnOf(props.session.tree.value, props.pick.entryId)
  if (id) showTurn(id)
}, { immediate: true })

const switchHere = (t: TurnNode) => run('switch branch', () => props.session.continueFrom(t.id))
/** Switch, carrying a summary of the branch being left (omp writes it with the session's model). */
async function summarizeAndSwitch(t: TurnNode) {
  const note = toast.add({ title: 'Summarising the current branch…', icon: 'i-mg-ring', color: 'neutral', duration: 0, actions: [{ label: 'Stop', onClick: () => void props.session.abortSummary().catch(report('stop the summary')) }] })
  try {
    await run('switch with a summary', () => props.session.continueFrom(t.id, {}))
  }
  finally {
    toast.remove(note.id)
  }
}
async function label(t: TurnNode) {
  if (t.label) return run('remove the label', () => props.session.setLabel(t.id))
  const name = await overlay.create(LabelModal, { destroyOnClose: true }).open({ title: 'Label this turn' })
  if (name) await run('add the label', () => props.session.setLabel(t.id, name))
}

const menu = computed(() => {
  const t = selected.value
  if (!t) return []
  return [
    [
      ...(t.onPath ? [{ label: 'Show in the chat', icon: 'i-lucide-message-square', onSelect: () => emit('reveal', t.id) }] : [{ label: 'Switch here', icon: 'i-lucide-corner-down-right', onSelect: () => void switchHere(t) }, { label: 'Summarize and switch', icon: 'i-lucide-scroll-text', onSelect: () => void summarizeAndSwitch(t) }]),
      { label: 'Fork from here', icon: 'i-lucide-git-fork', onSelect: () => void run('fork', () => props.session.fork(t.id)) },
    ],
    ...(props.session.caps.value.label ? [[{ label: t.label ? `Remove label “${t.label}”` : 'Label…', icon: 'i-lucide-bookmark', onSelect: () => void label(t) }]] : []),
  ]
})
</script>

<template>
  <div class="side-pane">
    <UInput
      v-model="query"
      icon="i-lucide-search"
      placeholder="Search this session"
      aria-label="Search this session"
      size="sm"
      :ui="{ trailing: 'pe-1' }"
    >
      <template
        v-if="query"
        #trailing
      >
        <UButton
          icon="i-lucide-x"
          size="xs"
          variant="link"
          aria-label="Clear search"
          @click="query = ''"
        />
      </template>
    </UInput>

    <div
      v-if="query"
      class="-mx-2 flex flex-col"
    >
      <button
        v-for="h in hits"
        :key="h.entryId"
        type="button"
        class="flex items-start gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-elevated"
        @click="() => { const id = turnOf(session.tree.value, h.entryId); if (id) showTurn(id) }"
      >
        <UIcon
          :name="h.role === 'user' ? 'i-lucide-user' : 'i-lucide-sparkles'"
          class="mt-0.5 size-3.5 shrink-0 text-dimmed"
        />
        <span class="min-w-0 flex-1 break-words text-muted">{{ h.snippet }}</span>
      </button>
      <p
        v-if="!hits.length"
        class="side-note px-2"
      >
        Nothing matches.
      </p>
    </div>

    <UContextMenu
      v-else
      :items="menu"
    >
      <div
        class="-mx-2 flex flex-col"
        role="tree"
        aria-label="Turns in this session"
      >
        <TurnBranch
          :turns="turns"
          :selected="selectedId"
          @select="select"
          @menu="t => (selectedId = t.id)"
        />
        <p
          v-if="!turns.length"
          class="side-note px-2"
        >
          No turns yet.
        </p>
      </div>
    </UContextMenu>

    <div
      v-if="selected && !query"
      class="flex flex-wrap gap-1.5"
    >
      <template v-if="!selected.onPath">
        <UButton
          label="Switch here"
          size="sm"
          :disabled="session.streaming.value"
          @click="switchHere(selected)"
        />
        <UButton
          label="Summarize and switch"
          size="sm"
          variant="outline"
          :disabled="session.streaming.value"
          @click="summarizeAndSwitch(selected)"
        />
      </template>
      <UButton
        v-else
        label="Show in the chat"
        size="sm"
        variant="outline"
        @click="emit('reveal', selected.id)"
      />
      <UButton
        v-if="session.caps.value.label"
        :label="selected.label ? 'Remove label' : 'Label'"
        size="sm"
        variant="outline"
        @click="label(selected)"
      />
    </div>
    <p class="side-note">
      Each row is one of your turns. Rewinding or editing a turn starts a new branch; the old one stays here.
    </p>
  </div>
</template>
