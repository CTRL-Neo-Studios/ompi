<script setup lang="ts">
import type { Session } from '~/composables/useSession'
import ConfirmModal from '~/components/ConfirmModal.vue'
import { errorText } from '~/utils/background'
import { host } from '~/utils/omp/host'
import { continueInterrupted, interruptedTurn } from '~/utils/omp/recovery'
import type { RecoveryReview } from '~/utils/omp/recovery'

const props = defineProps<{ session: Session }>()
const s = props.session
const tabs = useTabs()
const overlay = useOverlay()
const ws = useWorkspaces()
const active = computed(() => tabs.activeSession.value === s)
const block = s.readOnly
const request = s.reviewRecovery
const title = computed(() => {
  switch (block.value?.reason) {
    case 'here': return 'Open here'
    case 'elsewhere': return 'In use elsewhere'
    case 'interrupted': return 'Cut off'
    default: return 'Couldn’t check ownership'
  }
})
const ownerTab = computed(() => {
  const b = block.value
  return b?.reason === 'here' && tabs.tabs.value.some(t => t.id === b.tab) ? b.tab : undefined
})
const turn = computed(() => {
  if (s.phase.value === 'starting' || s.streaming.value || s.openAgent.value) return
  return interruptedTurn(s.tree.value, s.leafId.value)
})
const busy = computed(() => s.controlBusy.value || s.phase.value === 'starting' || s.admitting.value)
const review = shallowRef<RecoveryReview>()
const failure = ref('')
const running = ref(false)
const limitation = 'omp can restore eligible tools and subagents only in its terminal. If another process takes the session first, omp can run them on a copy. ompi can’t safely transfer this exact session.'

function show() {
  const file = s.sessionFile.value
  const id = s.state.value?.sessionId ?? s.target.sessionId ?? (file && ws.sessionByFile(file)?.id)
  if (file && id) request.value = { file, id }
}
function dismiss() {
  if (running.value) return
  request.value = undefined
  review.value = undefined
  failure.value = ''
}
// A sidebar request may precede both mounting this pane and loading its saved entries.
watch([request, active, turn, s.phase], ([target, shown, current, phase]) => {
  if (!shown) return dismiss()
  if (!target || phase === 'starting' || review.value) return
  if (!current) {
    failure.value = 'This version no longer ends in an interrupted turn. Check its latest messages.'
    return
  }
  failure.value = ''
  review.value = { ...current, ...target, handle: s.handle.value }
}, { immediate: true })

const unavailable = computed(() => {
  const r = review.value
  if (!r) return ''
  if (r.file !== s.sessionFile.value || (s.state.value && r.id !== s.state.value.sessionId)) return 'The selected session moved or changed. Open the exact saved version again.'
  if (r.kind === 'tools') return 'This tool batch is unfinished. Continuing just the main turn would not repair it.'
  if (block.value) return block.value.reason === 'interrupted' ? 'Open for chat before continuing just the main turn.' : block.value.message
  if (r.handle === undefined) return s.exit.value ?? 'omp isn’t running.'
  const live = s.state.value?.model
  if (!r.model || !live || r.model !== `${live.provider}/${live.id}`) return 'The original model is missing or changed. No other model will be substituted.'
  if (r.leaf !== s.leafId.value || r.handle !== s.handle.value) return 'The session changed. Review the latest turn again.'
  return ''
})

async function resume() {
  if (busy.value || running.value || !review.value || unavailable.value || failure.value) return
  running.value = true
  try {
    await continueInterrupted(s, review.value, () => active.value, host)
    request.value = undefined
    review.value = undefined
  }
  catch (e) {
    failure.value = errorText(e)
  }
  finally {
    running.value = false
  }
}

async function chat() {
  const before = block.value
  if (busy.value || before?.reason !== 'interrupted') return
  const ok = await overlay.create(ConfirmModal, { destroyOnClose: true }).open({
    title: 'Open for chat?', description: `${before.message} No turn will run. History will stay in this session.`, action: 'Open for chat',
  }).result
  if (ok === true && active.value && block.value === before) await s.openForChat()
}
</script>

<template>
  <UAlert
    v-if="block"
    :title="`${title} · Read-only history`"
    :description="block.message"
    icon="i-lucide-lock-keyhole"
    :ui="{ actions: 'flex-wrap' }"
    color="warning"
    variant="subtle"
  >
    <template #actions>
      <UButton
        v-if="ownerTab"
        size="xs"
        label="Go to tab"
        @click="tabs.activate(ownerTab)"
      />
      <UButton
        v-if="block.reason === 'interrupted'"
        size="xs"
        label="Open for chat…"
        :disabled="busy"
        @click="chat"
      />
      <UButton
        size="xs"
        label="Check again"
        color="neutral"
        variant="outline"
        :loading="busy"
        @click="s.checkAgain()"
      />
      <UButton
        v-if="turn && block.reason === 'interrupted'"
        size="xs"
        label="Resume interrupted work…"
        color="neutral"
        variant="outline"
        :disabled="busy"
        @click="show"
      />
    </template>
  </UAlert>
  <div
    v-else-if="turn && !s.pendingPrompt.value && !s.submitting.value"
    class="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted"
  >
    <span>{{ turn.kind === 'pending' ? 'No reply' : 'Cut off' }}</span>
    <UButton
      size="xs"
      label="Resume interrupted work…"
      variant="outline"
      color="neutral"
      :disabled="busy"
      @click="show"
    />
  </div>
  <UModal
    :open="active && !!request && (!!review || !!failure)"
    title="Resume interrupted work?"
    description="Earlier tools may already have changed files. Continuing can use the model and run more tools."
    :dismissible="!running"
    :close="!running"
    :ui="{ footer: 'flex-wrap justify-end' }"
    @update:open="!$event && dismiss()"
  >
    <template #body>
      <div class="space-y-3 text-sm">
        <template v-if="review">
          <p class="break-all text-muted">
            {{ review.file }}
          </p>
          <blockquote class="max-h-36 overflow-auto border-l-2 border-default pl-3 whitespace-pre-wrap wrap-anywhere">
            {{ review.prompt || 'Attachment-only prompt' }}
          </blockquote>
          <p class="wrap-anywhere">
            Model: {{ review.model || 'Not recorded' }}
          </p>
          <p v-if="review.kind !== 'tools'">
            Continue main turn {{ review.kind === 'pending' ? 'runs the unanswered prompt' : 'asks the model to continue' }}. It does not restore interrupted tools or subagents.
          </p>
        </template>
        <p class="text-muted">
          {{ limitation }}
        </p>
        <UAlert
          v-if="failure || unavailable"
          color="warning"
          variant="subtle"
          :description="failure || unavailable"
        />
      </div>
    </template>
    <template #footer>
      <UButton
        label="Cancel"
        color="neutral"
        variant="ghost"
        :disabled="running"
        @click="dismiss"
      />
      <UButton
        v-if="review && !unavailable && !failure"
        label="Continue main turn"
        :loading="running"
        :disabled="busy"
        @click="resume"
      />
    </template>
  </UModal>
</template>
