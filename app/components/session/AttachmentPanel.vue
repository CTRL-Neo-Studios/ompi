<script setup lang="ts">
// The composer's tray (plans/W77-composer-drafts-and-tray.md §4): what goes with this message,
// each file with its size and how it goes, and the room left in the model. What a send still has
// to ask about its files (plans/W76) is asked here, under them.
import type { Session } from '~/composables/useSession'
import { byteLabel, documentPrompt, fileDecision, pathsOnly, type DocumentPanel, type Inspection } from '~/utils/omp/documents'
import { withAttachments } from '~/utils/omp/mentions'
import { errorText } from '~/utils/background'
import { copyItem, revealItem, vMenu } from '~/utils/menus'
import { baseName } from '~/utils/paths'

/** `files` are the paths picked, `paths` the same ones as omp is told them. */
const props = defineProps<{ session: Session, files: string[], paths: string[], text: string, images: number, pictures: string[] }>()
const emit = defineEmits<{ resumeEditing: [], open: [path: string], remove: [path: string], openPicture: [index: number], removePicture: [index: number] }>()
const s = props.session
const { settings } = useSettings()
const policy = computed(() => settings.value.composer.attachments)
const tabs = useTabs()
const ui = useUi()
const revision = useState('omp-model-revision', () => 0)
const jump = useState('attachment-settings-request', () => false)
const active = computed(() => tabs.activeSession.value === s)
const model = computed(() => s.state.value?.model)
const scan = shallowRef<{ id: string, info: Inspection }>()
const progress = ref('')
const failure = ref('')
const request = shallowRef<{ title: string, reason: string, choices: string[], plain?: boolean, answer: (choice?: string) => void }>()
const labels: Record<string, string> = { full: 'Send full text', preview: 'Send preview', progressive: 'Read progressively', paths: 'Send paths only', inspect: 'Review files', lines: 'Send the lines I chose' }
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
const threshold = computed(() => {
  const d = destination.value
  const f = s.figures.value
  if (d && f && d.window === f.capacity && d.sessionId === s.state.value?.sessionId && d.provider === model.value?.provider && d.modelId === model.value.id) return f.threshold.value
  return undefined
})
watchEffect(() => {
  const f = s.figures.value
  if (f?.legacy && f.available && active.value && destination.value) void f.breakdown().catch(() => undefined)
})
const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })
const total = computed(() => information.value?.files.reduce((sum, f) => sum + f.size, 0) ?? 0)
/** Input left once this message is in, by the estimate; below zero, it doesn't fit. */
const left = computed(() => decision.value?.available === undefined ? undefined : decision.value.available - decision.value.tokens)
const SENT: Record<string, string> = { full: 'full', preview: 'preview', progressive: 'in parts' }
/** What a file's chip says after its name: its size in the model, and how it goes. */
function how(i: number): { text: string, warn?: boolean } | undefined {
  const file = information.value?.files[i]
  if (!file) return progress.value && !request.value ? { text: 'checking…' } : undefined
  if (file.kind === 'binary') return { text: 'not text', warn: true }
  if (file.kind === 'over') return { text: `${byteLabel(file.size)} · over the limit`, warn: true }
  if (file.kind === 'native') return { text: byteLabel(file.size) }
  const action = decision.value?.action
  return { text: [`≈${compact.format(file.tokens)}`, action && SENT[action]].filter(Boolean).join(' · ') }
}
/** Two rows of chips, by their widest (the styles below); the rest wait behind a count, so the
 *  tray never pushes the text away. */
const { width } = useElementSize(panel)
const room = computed(() => (width.value && width.value < 480 ? 4 : 6))
const all = ref(false)
const shownFiles = computed(() => (all.value ? props.files : props.files.slice(0, room.value)))
const shownPictures = computed(() => (all.value ? props.pictures : props.pictures.slice(0, Math.max(0, room.value - props.files.length))))
const more = computed(() => props.files.length + props.pictures.length - shownFiles.value.length - shownPictures.value.length)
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
function ask(title: string, reason: string, choices: string[], plain = false) {
  return new Promise<string | undefined>((resolve) => {
    request.value = { title, reason, choices, plain, answer: (value) => {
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
  pending = s.inspectDocuments(id, paths, policy.value.limit)
    .then((info) => {
      if (mine === generation) scan.value = { id, info }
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
  if (props.paths.length && active.value && model.value && s.figures.value && !editing.value) void inspect(props.paths)
}
watch([() => props.paths, active, s.handle, () => s.state.value?.sessionId, () => model.value?.id, () => model.value?.provider, () => s.figures.value?.capacity, () => s.state.value?.contextUsage?.tokens, revision, policy], refresh, { immediate: true, deep: true })
watch([() => props.text, () => props.images], () => {
  if ((reviewing.value || request.value) && !editing.value) cancel()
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
const confirm: DocumentPanel['confirm'] = async (title, reason, choice) => !!await ask(title, reason, [choice], true)
onMounted(() => (s.documentPanel.value = { review, confirm }))
onBeforeUnmount(() => {
  invalidate()
  if (s.documentPanel.value?.review === review) s.documentPanel.value = undefined
})
</script>

<template>
  <div
    v-if="files.length || pictures.length || failure || request || progress"
    ref="panel"
    :data-attachment="progress ? 'busy' : request ? 'choose' : failure ? 'error' : decision?.action ?? 'none'"
    class="@container mb-2 flex flex-col gap-1.5 text-xs text-muted"
    @keydown.esc.stop="keepEditing"
  >
    <div class="flex flex-wrap items-center gap-1.5">
      <span
        v-for="(f, i) in shownFiles"
        :key="f"
        v-menu="() => [[{ label: 'Remove', icon: 'i-lucide-x', onSelect: () => emit('remove', f) }], [revealItem(f), copyItem('Copy path', f)]]"
        class="item"
        :class="{ warn: how(i)?.warn }"
      >
        <button
          type="button"
          class="open"
          :title="`${f}: open`"
          @click="emit('open', f)"
        >
          <UIcon
            name="i-lucide-file"
            class="size-3.5 shrink-0 text-dimmed"
          />
          <span class="truncate text-default">{{ baseName(f) }}</span>
          <span
            v-if="how(i)"
            class="how"
          >{{ how(i)!.text }}</span>
        </button>
        <button
          type="button"
          class="off"
          :aria-label="`Remove ${baseName(f)}`"
          @click="emit('remove', f)"
        >
          <UIcon
            name="i-lucide-x"
            class="size-3.5"
          />
        </button>
      </span>
      <span
        v-for="(url, i) in shownPictures"
        :key="url.length + url.slice(-24)"
        v-menu="() => [{ label: 'Remove image', icon: 'i-lucide-x', onSelect: () => emit('removePicture', i) }]"
        class="item"
      >
        <button
          type="button"
          class="open cursor-zoom-in"
          :aria-label="`View image #${i + 1}`"
          aria-haspopup="dialog"
          @click="emit('openPicture', i)"
        >
          <img
            :src="url"
            alt=""
            class="thumb"
          >
          <span class="text-default">Image #{{ i + 1 }}</span>
        </button>
        <button
          type="button"
          class="off"
          :aria-label="`Remove Image #${i + 1}`"
          @click="emit('removePicture', i)"
        >
          <UIcon
            name="i-lucide-x"
            class="size-3.5"
          />
        </button>
      </span>
      <button
        v-if="more || all"
        type="button"
        class="rounded px-1.5 py-1 hover:bg-elevated hover:text-highlighted"
        :aria-expanded="all"
        @click="all = !all"
      >
        {{ all ? 'Fewer' : `+${more}` }}
      </button>
      <UPopover v-if="decision && destination && !blocked.length && decision.action !== 'native'">
        <button
          type="button"
          class="num ms-auto rounded px-1.5 py-1 hover:bg-elevated hover:text-highlighted"
          :class="{ 'text-warning': left !== undefined && left < 0 }"
        >
          {{ left === undefined ? `≈${compact.format(decision.tokens)} · room unknown` : left < 0 ? `${compact.format(-left)} over the room left` : `${compact.format(left)} left after sending` }}
        </button>
        <template #content>
          <div class="max-h-72 w-76 max-w-[85vw] space-y-2 overflow-auto p-3 text-sm wrap-anywhere">
            <p class="font-medium">
              {{ destination.provider }}/{{ destination.modelId }}
            </p>
            <p>
              ≈{{ decision.tokens.toLocaleString() }} for this message · {{ decision.available?.toLocaleString() ?? 'unknown' }} free now
            </p>
            <p
              v-for="file in information?.files"
              :key="file.path"
              :title="file.path"
            >
              {{ baseName(file.path) }} · {{ byteLabel(file.size) }} · {{ file.kind === 'text' ? `≈${file.tokens.toLocaleString()} tokens` : 'cost unknown' }}
            </p>
            <p class="text-xs text-muted">
              Estimated, with your draft. Files and model formatting can change the actual count. Pictures and native media are not counted.
            </p>
            <p class="text-xs text-muted">
              {{ destination.used?.toLocaleString() ?? 'Unknown' }} used · {{ destination.window ? destination.window.toLocaleString() : 'unknown' }} input limit<span v-if="threshold"> · threshold {{ threshold.tokens.toLocaleString() }} ({{ threshold.percent }}%)</span>
            </p>
          </div>
        </template>
      </UPopover>
      <UButton
        v-if="progress && !files.length"
        label="Cancel"
        variant="link"
        color="neutral"
        size="xs"
        @click="keepEditing"
      />
    </div>
    <div
      v-if="progress && files.length"
      class="flex items-center gap-2 ps-1.5"
    >
      <span role="status">{{ progress }}</span>
      <UButton
        label="Cancel"
        variant="link"
        color="neutral"
        size="xs"
        @click="keepEditing"
      />
    </div>
    <p
      v-else-if="threshold && destination?.used !== undefined && decision && decision.action !== 'native' && decision.tokens + destination.used >= threshold.tokens"
      class="ps-1.5 text-warning"
    >
      This may reach the {{ threshold.percent }}% context threshold.
    </p>
    <div
      v-if="request"
      class="flex flex-wrap items-center gap-x-2 gap-y-1 ps-1.5"
    >
      <div
        class="w-full space-y-1 wrap-anywhere"
        role="alert"
      >
        <p class="font-medium text-highlighted">
          {{ request.title }}
        </p>
        <p>{{ request.reason }}</p>
        <template v-if="!request.plain">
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
        </template>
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
        v-if="destination && !request.plain"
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
    </div>
    <div
      v-else-if="!progress && (failure || decision?.action === 'hold')"
      class="flex flex-wrap items-center gap-x-2 gap-y-1 ps-1.5"
    >
      <span
        class="text-warning"
        role="alert"
      >{{ failure || decision?.reason }}</span>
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
    </div>
  </div>
</template>

<style scoped>
.item { display: inline-flex; align-items: center; min-width: 0; max-width: min(calc(33% - 4px), 20rem); border: 1px solid var(--ui-border); border-radius: 8px; background: var(--ui-bg); }
@container (width < 480px) { .item { max-width: calc(50% - 3px); } }
.item.warn { border-color: color-mix(in srgb, var(--ui-warning) 45%, transparent); }
.item.warn .how { color: var(--ui-warning); }
.open { display: flex; align-items: center; gap: 6px; min-width: 0; height: 28px; padding: 0 4px 0 8px; border-radius: 7px 0 0 7px; font-size: 12.5px; }
.open:hover { background: var(--ui-bg-elevated); }
.off { display: grid; place-items: center; flex: none; width: 24px; height: 28px; border-radius: 0 7px 7px 0; color: var(--ui-text-dimmed); }
.off:hover { background: var(--ui-bg-elevated); color: var(--ui-text-highlighted); }
.how { flex: none; font-variant-numeric: tabular-nums; color: var(--ui-text-muted); }
.thumb { width: 18px; height: 18px; margin-left: -3px; border-radius: 4px; object-fit: cover; }
:is(.open, .off):focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -1px; }
</style>
