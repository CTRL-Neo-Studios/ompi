<script setup lang="ts">
import type { Session } from '~/composables/useSession'
import { byteLabel, documentPrompt, fileDecision, pathsOnly, type DocumentPanel, type Inspection } from '~/utils/omp/documents'
import { withAttachments } from '~/utils/omp/mentions'
import { errorText } from '~/utils/background'
import { baseName } from '~/utils/paths'

const props = defineProps<{ session: Session, paths: string[], text: string, images: number }>()
const emit = defineEmits<{ resumeEditing: [] }>()
const s = props.session
const { settings } = useSettings()
const policy = computed(() => settings.value.composer.attachments)
const tabs = useTabs()
const ui = useUi()
const revision = useState('omp-model-revision', () => 0)
const jump = useState('attachment-settings-request', () => false)
const active = computed(() => tabs.activeSession.value === s)
const model = computed(() => s.state.value?.model)
const scan = shallowRef<{ id: string, info: Inspection, compactAt?: number }>()
const progress = ref('')
const failure = ref('')
const request = shallowRef<{ title: string, reason: string, choices: string[], answer: (choice?: string) => void }>()
const labels: Record<string, string> = { full: 'Send full text', preview: 'Send preview', progressive: 'Read progressively', paths: 'Send paths only', inspect: 'Review files' }
const editing = shallowRef<{ text: string, images: number }>()
const reviewing = ref(false)
const panel = useTemplateRef<HTMLElement>('panel')
watch(request, async (r) => {
  if (!r) return
  await nextTick()
  if (request.value === r && active.value) panel.value?.querySelector<HTMLElement>('[data-choice]')?.focus({ preventScroll: true })
})
const information = computed(() => scan.value?.info)
const blocked = computed(() => information.value?.files.filter(f => f.kind === 'over' || f.kind === 'binary') ?? [])
const decision = computed(() => information.value && fileDecision(information.value, policy.value, editing.value?.text ?? props.text, editing.value?.images ?? props.images))
const destination = computed(() => information.value?.destination)
const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })
const total = computed(() => information.value?.files.reduce((sum, f) => sum + f.size, 0) ?? 0)
const fullCost = computed(() => {
  const rate = model.value?.cost?.input
  return rate && decision.value ? ` About $${(rate * decision.value.tokens / 1e6).toFixed(2)} at the listed input rate.` : ''
})
let pending: Promise<void> | undefined
let job = ''
let generation = 0
function cancel() {
  generation++
  request.value?.answer()
  request.value = undefined
  if (job) void s.cancelDocument(job)
  job = ''
  pending = undefined
  progress.value = ''
}
function keepEditing() {
  cancel()
  if (!editing.value) emit('resumeEditing')
}
function invalidate() {
  cancel()
  scan.value = undefined
  failure.value = ''
}
function ask(title: string, reason: string, choices: string[]) {
  return new Promise<string | undefined>((resolve) => {
    request.value = { title, reason, choices, answer: (value) => {
      request.value = undefined
      resolve(value)
    } }
  })
}
function changeLimit() {
  cancel()
  tabs.open({ kind: 'settings' })
  jump.value = true
}
function changeModel() {
  cancel()
  ui.modelPickerRequest.value++
}
function inspect(paths: string[]) {
  const id = crypto.randomUUID()
  const mine = generation
  job = id
  progress.value = 'Checking attachments…'
  pending = Promise.all([s.inspectDocuments(id, paths, policy.value.limit), s.contextBreakdown().catch(() => undefined)])
    .then(([info, usage]) => {
      if (mine !== generation) return
      const compactAt = usage?.contextWindow && usage.contextWindow === info.destination.window && usage.autoCompactBufferTokens ? usage.contextWindow - usage.autoCompactBufferTokens : undefined
      scan.value = { id, info, compactAt }
    })
    .catch((e: unknown) => {
      if (mine === generation) failure.value = errorText(e)
    })
    .finally(() => {
      if (mine === generation) {
        job = ''
        pending = undefined
        progress.value = ''
      }
    })
  return pending
}
function refresh() {
  invalidate()
  if (props.paths.length && active.value && model.value && !editing.value) void inspect(props.paths)
}
watch([() => props.paths, active, s.handle, () => s.state.value?.sessionId, () => model.value?.id, () => model.value?.provider, () => model.value?.contextWindow, () => s.state.value?.contextUsage?.tokens, revision, policy], refresh, { immediate: true, deep: true })
watch([() => props.text, () => props.images], () => {
  if (reviewing.value && !editing.value) cancel()
})

const review: DocumentPanel['review'] = async (paths, text, images, route) => {
  if (reviewing.value || !active.value) return
  reviewing.value = true
  const resend = route === 'resend'
  if (resend) {
    invalidate()
    editing.value = { text, images }
  }
  const mine = generation
  try {
    // History is not authority to reopen a local path, even on Retry.
    if (resend && !await ask('Use the current files?', paths.join(' · '), ['inspect'])) return
    if (!scan.value) await (pending ?? inspect(paths))
    if (mine !== generation || !active.value) return
    const checked = scan.value
    const d = decision.value
    if (!checked || !d) return
    const { info } = checked
    if (blocked.value.length || d.overLimit) {
      if (resend) failure.value = d.reason ?? 'Remove the unavailable file.'
      return
    }
    if (route === 'paths') {
      if (policy.value.include === 'always' && info.files.some(f => f.kind === 'text')) {
        failure.value = 'This destination accepts paths only. Wait for an idle conversation to attach full text.'
        return
      }
      if (!await ask('Only file paths can be sent here', 'The contents will not be attached. Keep editing to send the files in a new turn instead.', ['paths'])) return
      return { message: pathsOnly(text, paths) }
    }
    if (d.action === 'native') return { message: withAttachments(text, paths) }
    if (d.action === 'hold') {
      if (resend) failure.value = d.reason ?? 'The attachments cannot be sent.'
      return
    }
    const mode = d.action === 'ask' ? await ask('How should this document be sent?', d.reason ?? '', d.choices) : d.action
    if (!mode || mine !== generation || !active.value) return
    const id = crypto.randomUUID()
    const handle = s.handle.value
    if (handle === undefined) return
    job = id
    progress.value = 'Preparing attachments…'
    const message = documentPrompt(text, info, id)
    await s.prepareDocuments(id, checked.id, mode, mode === 'full' ? d.tokens : d.bounded, d.action === 'ask')
    if (mine !== generation || !active.value) {
      void s.cancelDocument(id)
      return
    }
    return { message, delivery: { id, handle, sessionId: info.destination.sessionId, message } }
  }
  catch (e) {
    if (mine === generation) {
      if (job) void s.cancelDocument(job)
      scan.value = undefined
      failure.value = errorText(e)
    }
  }
  finally {
    if (mine === generation) {
      job = ''
      progress.value = ''
    }
    reviewing.value = false
    if (resend) {
      editing.value = undefined
      scan.value = undefined
      if (props.paths.length && !failure.value) refresh()
    }
  }
}
onMounted(() => (s.documentPanel.value = { review }))
onBeforeUnmount(() => {
  invalidate()
  if (s.documentPanel.value?.review === review) s.documentPanel.value = undefined
})
</script>

<template>
  <div
    v-if="progress || failure || request || (decision && decision.action !== 'native')"
    ref="panel"
    :data-attachment="progress ? 'busy' : request ? 'choose' : failure ? 'error' : decision?.action"
    class="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 ps-1.5 pe-8 text-xs text-muted"
    @keydown.esc.stop="keepEditing"
  >
    <template v-if="progress">
      <span role="status">{{ progress }}</span>
      <UButton
        label="Cancel"
        variant="link"
        color="neutral"
        size="xs"
        @click="keepEditing"
      />
    </template>
    <template v-else>
      <template v-if="decision && destination && !blocked.length && decision.action !== 'native'">
        <UPopover>
          <UButton
            size="xs"
            variant="link"
            color="neutral"
            class="px-0 num text-muted"
            trailing-icon="i-lucide-chevron-down"
          >
            ≈{{ compact.format(decision.tokens) }} input · {{ decision.available === undefined ? 'available unknown' : `${compact.format(decision.available)} available` }}
          </UButton>
          <template #content>
            <div class="max-h-72 w-76 max-w-[85vw] space-y-2 overflow-auto p-3 text-sm wrap-anywhere">
              <p class="font-medium">
                {{ destination.provider }}/{{ destination.modelId }}
              </p>
              <p
                v-for="file in information?.files"
                :key="file.path"
                :title="file.path"
              >
                {{ baseName(file.path) }} · {{ byteLabel(file.size) }} · {{ file.kind === 'text' ? `≈${file.tokens.toLocaleString()} tokens` : 'cost unknown' }}
              </p>
              <p class="text-xs text-muted">
                Estimated input including your draft. Files and model formatting can change the actual count. Pictures and native media are not counted.
              </p>
              <p class="text-xs text-muted">
                {{ destination.used?.toLocaleString() ?? 'Unknown' }} used · {{ destination.window?.toLocaleString() || 'unknown' }} input limit<span v-if="scan?.compactAt"> · compacts near {{ scan.compactAt.toLocaleString() }}</span>
              </p>
            </div>
          </template>
        </UPopover>
        <span
          v-if="scan?.compactAt && destination.used !== undefined && decision.tokens + destination.used > scan.compactAt"
          class="text-warning"
        >May compact first</span>
        <span v-if="decision.action === 'preview'">Preview only</span>
        <span v-if="decision.action === 'progressive'">Progressive · not all at once</span>
      </template>
      <template v-if="request">
        <div
          class="w-full space-y-1 wrap-anywhere"
          role="alert"
        >
          <p class="font-medium text-highlighted">
            {{ request.title }}
          </p>
          <p>{{ request.reason }}</p>
          <p v-if="destination">
            {{ byteLabel(total) }} ({{ total.toLocaleString() }} bytes) → {{ destination.provider }}/{{ destination.modelId }}. Larger requests can cost more.{{ fullCost }}
          </p>
          <p v-if="request.choices.includes('progressive')">
            Progressive reading gives the model one range at a time, not all at once. Further reads can cost more.
          </p>
          <p v-if="request.choices.includes('preview')">
            Preview sends up to 8 KiB per file.
          </p>
          <p v-if="request.choices.includes('full')">
            omp may save the request locally for diagnostics if the provider rejects it.
          </p>
        </div>
        <UButton
          v-for="choice in request.choices"
          :key="choice"
          data-choice
          size="xs"
          variant="soft"
          color="neutral"
          :label="labels[choice]"
          @click="request.answer(choice)"
        />
        <UButton
          v-if="destination"
          label="Choose model…"
          size="xs"
          variant="ghost"
          color="neutral"
          @click="changeModel"
        />
        <UButton
          label="Keep editing"
          size="xs"
          variant="ghost"
          color="neutral"
          @click="keepEditing"
        />
      </template>
      <template v-else-if="failure || decision?.action === 'hold'">
        <span
          class="text-warning"
          role="alert"
        >{{ failure || decision?.reason }}</span>
        <span
          v-for="file in blocked"
          :key="file.path"
          class="max-w-full truncate"
          :title="file.path"
        >{{ baseName(file.path) }} · {{ byteLabel(file.size) }}</span>
        <UButton
          v-if="decision?.overLimit || (!decision && failure && policy.limit)"
          label="Change limit…"
          size="xs"
          variant="link"
          color="neutral"
          @click="changeLimit"
        />
        <UButton
          v-if="decision && !blocked.length && !failure"
          label="Choose model…"
          size="xs"
          variant="link"
          color="neutral"
          @click="changeModel"
        />
        <UButton
          v-if="failure"
          :label="paths.length ? 'Check again' : 'Dismiss'"
          size="xs"
          variant="link"
          color="neutral"
          @click="refresh"
        />
      </template>
    </template>
  </div>
</template>
