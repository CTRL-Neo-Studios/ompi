<script setup lang="ts">
import { save } from '@tauri-apps/plugin-dialog'
import { errorText, logError } from '~/utils/background'
import { copyItem, vMenu } from '~/utils/menus'
import { invoke } from '@tauri-apps/api/core'
import { host } from '~/utils/omp/host'
import type { PlanNote } from '~/utils/omp/plan-notes'
import { planFeedback } from '~/utils/omp/plan-notes'
import { planSlug } from '~/utils/omp/transcript'
import type { ApproveMode, Session } from '~/composables/useSession'

const props = defineProps<{ session: Session }>()
const toast = useToast()

const plan = ref<string>()
const error = ref<string>()
const comments = ref('')
const working = ref(false)

watch(
  () => props.session.pendingPlan.value?.planFilePath,
  async (p) => {
    plan.value = undefined
    error.value = undefined
    if (!p) return
    try {
      plan.value = await props.session.readPendingPlan()
    }
    catch (e) {
      error.value = errorText(e)
    }
  },
  { immediate: true },
)

async function run(what: string, fn: () => Promise<void>) {
  working.value = true
  try {
    await fn()
  }
  catch (e) {
    toast.add({ title: `Couldn't ${what}`, description: errorText(e), color: 'error' })
  }
  finally {
    working.value = false
  }
}

// --- notes on selected text, sent with Revise in omp's feedback format

const box = useTemplateRef<HTMLElement>('box')
const notes = ref<PlanNote[]>([])
/** The selection a note is being written for. */
const draft = ref<Omit<PlanNote, 'note'>>()
const draftNote = ref('')

function pick() {
  const sel = getSelection()
  const quote = sel?.toString().replace(/\s+/g, ' ').trim()
  if (!sel?.rangeCount || !quote || !box.value?.contains(sel.anchorNode)) return
  const at = sel.getRangeAt(0).startContainer
  const heads = [...box.value.querySelectorAll('h1, h2, h3, h4, h5, h6')]
  // The text's section is the last heading at or before where the selection starts.
  const section = heads.findLastIndex(h => h.contains(at) || !!(h.compareDocumentPosition(at) & Node.DOCUMENT_POSITION_FOLLOWING)) + 1
  draft.value = { section, title: heads[section - 1]?.textContent.trim() ?? '', quote }
  draftNote.value = ''
}

function addNote() {
  const note = draftNote.value.trim()
  if (draft.value && note) notes.value.push({ ...draft.value, note })
  draft.value = undefined
}

function refine() {
  const note = planFeedback(notes.value, comments.value) || 'Refine the plan.'
  comments.value = ''
  notes.value = []
  void run('send your comments', () => props.session.refinePlan(note))
}

// --- editing: saved to the plan file, which Approve reads

/** The text being edited, while editing. */
const editing = ref<string>()

async function saveEdit() {
  const file = props.session.sessionFile.value
  const slug = planSlug(props.session.pendingPlan.value?.planFilePath ?? '')
  const text = editing.value
  if (!file || !slug || text === undefined) return
  await run('save your edit', async () => {
    await host.writePlan(file, slug, text)
    plan.value = text
    editing.value = undefined
  })
}

// --- the model that carries the plan out

type Tier = Awaited<ReturnType<Session['planTiers']>>[number]
const tiers = ref<Tier[]>([])
const tier = ref('')
props.session.planTiers().then((t) => {
  tiers.value = t
  tier.value = (t.find(x => x.role === 'default') ?? t[0])?.role ?? ''
}, (e: unknown) => logError(`Couldn't read omp's model tiers: ${errorText(e)}`))
const tierItems = computed(() => tiers.value.map(t => ({ label: `${t.role} · ${t.name}`, value: t.role })))

const approve = (mode: ApproveMode) => run('approve the plan', () => props.session.approvePlan(mode, tiers.value.length > 1 ? tiers.value.find(x => x.role === tier.value) : undefined))

async function saveAs() {
  const title = props.session.pendingPlan.value?.title ?? 'plan'
  const path = await save({ title: 'Save plan', defaultPath: `${title.replace(/[^\w-]+/g, '-')}.md`, filters: [{ name: 'Markdown', extensions: ['md'] }] })
  if (!path || !plan.value) return
  await run('save the plan', async () => {
    await invoke('plan_save', { path, content: plan.value })
    await props.session.setPlanning(false)
    toast.add({ title: 'Plan saved', description: path, icon: 'i-lucide-check' })
  })
}
</script>

<template>
  <!-- In the request slot: the plan, notes and comments for a revision, and what to do with it. -->
  <div class="flex flex-col gap-2.5">
    <div class="flex items-center gap-2 font-medium text-highlighted">
      <UIcon
        name="i-lucide-map"
        class="size-4 text-muted"
      />
      Review the plan: {{ session.pendingPlan.value?.title ?? "plan" }}
    </div>
    <UAlert
      v-if="error"
      color="error"
      variant="subtle"
      :description="error"
    />
    <UTextarea
      v-else-if="editing !== undefined"
      v-model="editing"
      aria-label="The plan"
      :rows="12"
      autoresize
      :maxrows="20"
      class="w-full"
      :ui="{ base: 'font-mono text-sm' }"
    />
    <div
      v-else-if="plan"
      ref="box"
      v-menu="() => working ? [copyItem('Copy plan', plan!)] : [[{ label: 'Approve', onSelect: () => approve('here') }, { label: 'Approve in a new session', icon: 'i-lucide-square-plus', onSelect: () => approve('new') }, { label: 'Approve and compact', icon: 'i-lucide-shrink', onSelect: () => approve('compact') }, { label: 'Revise', onSelect: refine }, { label: 'Save plan…', onSelect: saveAs }], [copyItem('Copy plan', plan!)]]"
      class="max-h-[40vh] overflow-y-auto rounded-lg border border-default px-3 py-2 text-sm"
      @mouseup="pick"
    >
      <OmpMarkdown :value="plan" />
    </div>
    <USkeleton
      v-else
      class="h-32 w-full"
    />
    <p
      v-if="plan && editing === undefined && !draft && !notes.length"
      class="-mt-1 text-xs text-dimmed"
    >
      Select text in the plan to add a note on it.
    </p>
    <ul
      v-if="notes.length"
      class="flex flex-col gap-1.5"
      aria-label="Your notes"
    >
      <li
        v-for="(n, i) in notes"
        :key="i"
        class="flex items-start gap-2 text-sm"
      >
        <div class="min-w-0 flex-1">
          <p class="truncate text-xs text-muted">
            {{ n.title || 'Plan preamble' }} · “{{ n.quote }}”
          </p>
          <p class="whitespace-pre-wrap">
            {{ n.note }}
          </p>
        </div>
        <UButton
          icon="i-lucide-x"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Remove the note"
          @click="notes.splice(i, 1)"
        />
      </li>
    </ul>
    <div
      v-if="draft"
      class="flex flex-col gap-1.5"
    >
      <p class="truncate text-xs text-muted">
        Note on “{{ draft.quote }}”
      </p>
      <UTextarea
        v-model="draftNote"
        placeholder="Your note (Shift+Enter for a new line)"
        :rows="1"
        autoresize
        autofocus
        class="w-full"
        @keydown.enter.exact.prevent="addNote"
        @keydown.esc.stop="draft = undefined"
      />
      <div class="flex gap-1.5">
        <UButton
          label="Add note"
          size="xs"
          :disabled="!draftNote.trim()"
          @click="addNote"
        />
        <UButton
          label="Cancel"
          size="xs"
          variant="ghost"
          @click="draft = undefined"
        />
      </div>
    </div>
    <UTextarea
      v-model="comments"
      placeholder="Comments for a revised plan (optional)"
      :rows="1"
      autoresize
      class="w-full"
    />
    <div
      v-if="editing !== undefined"
      class="flex flex-wrap items-center gap-1.5"
    >
      <UButton
        label="Save"
        size="sm"
        :loading="working"
        @click="saveEdit"
      />
      <UButton
        label="Cancel"
        size="sm"
        variant="ghost"
        :disabled="working"
        @click="editing = undefined"
      />
    </div>
    <div
      v-else
      class="flex flex-wrap items-center gap-1.5"
    >
      <UButton
        label="Approve"
        size="sm"
        :loading="working"
        :disabled="!plan"
        @click="approve('here')"
      />
      <UDropdownMenu
        :items="[
          { label: 'Approve in a new session', description: 'Fresh context with only the plan', icon: 'i-lucide-square-plus', onSelect: () => approve('new') },
          { label: 'Approve and compact', description: 'Summarise this discussion, then implement', icon: 'i-lucide-shrink', onSelect: () => approve('compact') },
        ]"
      >
        <UButton
          icon="i-lucide-chevron-down"
          size="sm"
          variant="outline"
          :disabled="!plan || working"
          aria-label="More ways to approve"
        />
      </UDropdownMenu>
      <UButton
        label="Revise"
        size="sm"
        variant="outline"
        :disabled="working"
        @click="refine"
      />
      <UButton
        label="Edit"
        size="sm"
        variant="ghost"
        :disabled="!plan || working"
        @click="editing = plan"
      />
      <UButton
        label="Save plan…"
        size="sm"
        variant="ghost"
        :disabled="!plan || working"
        @click="saveAs"
      />
      <label
        v-if="tiers.length > 1"
        class="ms-auto flex items-center gap-1 text-xs text-muted"
      >
        Carry it out with
        <USelect
          v-model="tier"
          :items="tierItems"
          size="sm"
          variant="ghost"
        />
      </label>
    </div>
  </div>
</template>
