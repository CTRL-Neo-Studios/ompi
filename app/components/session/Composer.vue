<script setup lang="ts">
// The composer (UI-OVERHAUL §7, Island): Enter sends (steers while streaming), ⌘Enter queues a
// follow-up, Esc aborts. `/` autocompletes slash commands, `@` files and folders (plans/W15);
// TUI-only commands map to ompi features or are refused. With a request waiting in the slot
// above (`requests`), Enter and Esc in an empty composer answer it instead. `fused` squares the
// top corners to join the slot's card. With
// Settings › Appearance › Composer › "Format Markdown as you type" on, the text box is
// `ComposerEditor` (its own chunk, never loaded otherwise); either way the arrows in the corner
// make the box tall for a long message, until it's sent.
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import { readImage } from '@tauri-apps/plugin-clipboard-manager'
import type { Session } from '~/composables/useSession'
import { bytesToBase64 } from '~/utils/base64'
import { errorText } from '~/utils/background'
import { isActive } from '~/utils/omp/agents'
import { recallStep } from '~/utils/omp/composer-side'
import { needsArgs, routeSlash, shellCommand, slashSuggestions, typedCommand } from '~/utils/omp/slash'
import { fitBefore, mentionAt, mentionTail, mentionText, rankFiles } from '~/utils/omp/mentions'
import type { FileHit } from '~/utils/omp/mentions'
import { baseName, inside, join, parentOf, sameFolder } from '~/utils/paths'
import { imageBlock } from '~/utils/omp/schema'
import { copyItem, revealItem, vMenu } from '~/utils/menus'
import type { ImageBlock } from '~/utils/omp/schema'

const ComposerEditor = defineAsyncComponent(() => import('./ComposerEditor.vue'))

const props = defineProps<{ session: Session, fused?: boolean, requests?: { primary: () => boolean, dismiss: () => boolean } }>()
const emit = defineEmits<{ tuiCommand: [name: string, args: string] }>()
const ui = useUi()
const drop = useDropRouter()
const toast = useToast()
const { settings } = useSettings()
const markdown = computed(() => settings.value.composer.markdown)
const tall = ref(false)
const text = ref('')
const files = ref<string[]>([])
const images = ref<ImageBlock[]>([])
const selected = ref(0)
const root = useTemplateRef<HTMLElement>('root')
const prompt = useTemplateRef<{ textareaRef?: HTMLTextAreaElement }>('prompt')
const editor = useTemplateRef<{ focus: () => void, replaceMention: (length: number, quoted: boolean, insert: string) => void }>('editor')
const focusInput = () => (markdown.value ? editor.value?.focus() : prompt.value?.textareaRef?.focus())

/** The text the `/` menu was dismissed at (Esc); editing the text brings the menu back. */
const dismissed = ref<string>()
const slash = computed(() => (props.session.openAgent.value || text.value === dismissed.value ? undefined : slashSuggestions(text.value, props.session.commands.value)))
watch(slash, () => (selected.value = 0))
/** The `/` or `@` list showing; ↑ and ↓ keep its selected entry in view. */
const menu = useTemplateRef<HTMLElement>('menu')

// The `@` list (plans/W15-mentions.md §3.1). The text before the caret in its line, which either
// text box reports, says whether a mention is being typed; omp's own search fills the list.
const caret = ref('')
/** The caret text the `@` list was dismissed at (Esc); typing on brings it back. */
const atDismissed = ref<string>()
const at = computed(() => (props.session.caps.value.files && !slash.value?.length && caret.value !== atDismissed.value ? mentionAt(caret.value) : undefined))
function readCaret(): void {
  if (markdown.value) return
  const box = prompt.value?.textareaRef
  caret.value = box ? box.value.slice(0, box.selectionStart).split('\n').at(-1)! : ''
}
watch(text, () => void nextTick(readCaret))
const found = ref<FileHit[]>([])
/** Each search's number: an answer to an older one is dropped. */
let asked = 0
watch(() => at.value?.query, async (query) => {
  const n = ++asked
  if (query === undefined) return void (found.value = [])
  const hits = await props.session.findFiles(query).catch(() => [])
  if (n === asked) found.value = hits
})
/** A path relative to the session's folder, as the list and omp use; undefined outside it. */
const inFolder = (path: string): string | undefined => inside(props.session.target.cwd, path) || undefined
// Files with uncommitted changes get a dot; read once each time the list opens.
const dirty = ref<ReadonlySet<string>>(new Set())
watch(() => !!at.value, async (open) => {
  if (!open || !props.session.caps.value.git) return
  const s = await props.session.gitStatus().catch(() => undefined)
  if (s?.repo) dirty.value = new Set([...s.staged, ...s.unstaged].flatMap(f => inFolder(join(s.root, f.path)) ?? []).map(sameFolder))
})
const changedHere = computed(() => props.session.changes.value.filter(c => c.kind !== 'deleted').flatMap(c => inFolder(c.path) ?? []))
const fileList = computed(() => (at.value ? rankFiles(at.value.query, found.value, dirty.value, changedHere.value) : []))
watch(fileList, () => (selected.value = 0))
// A list taller than its box scrolls: ↑ and ↓ bring the selected entry into view, at the nearest
// edge, and a new list starts at its top.
watch([selected, slash, fileList], () => void nextTick(() => menu.value?.querySelector('[data-on]')?.scrollIntoView({ block: 'nearest' })), { flush: 'post' })

/** Put the picked file in place of the mention at the caret, all of it: the caret can be back
 *  inside one. */
function pickFile(hit: FileHit): void {
  const a = at.value
  if (!a) return
  const insert = mentionText(hit)
  if (markdown.value) return editor.value?.replaceMention(a.length, a.quoted, insert)
  const box = prompt.value?.textareaRef
  if (!box) return
  const caretAt = box.selectionStart
  const start = caretAt - a.length
  const rest = text.value.slice(caretAt + mentionTail(text.value.slice(caretAt), a.quoted))
  const put = fitBefore(insert, rest)
  text.value = text.value.slice(0, start) + put + rest
  void nextTick(() => {
    box.focus()
    box.setSelectionRange(start + put.length, start + put.length)
    readCaret()
  })
}

const queued = computed(() => {
  const q = props.session.state.value?.queuedMessages
  return [...(q?.steering ?? []).map(m => ({ m, queue: 'steering' as const })), ...(q?.followUp ?? []).map(m => ({ m, queue: 'followUp' as const }))]
})

const mention = (p: string) => (/[\s"']/.test(p) ? `@"${p.replaceAll('"', '')}"` : `@${p}`)

function compose(): string {
  const paths = files.value.map(f => inside(props.session.target.cwd, f) || f)
  return [text.value.trim(), paths.map(mention).join(' ')].filter(Boolean).join('\n\n')
}

/** The agent whose conversation is open: the composer then writes to it, as its user. One only
 *  omp's registry knows (an agent's agent after a restart) is open too: nothing goes to the session. */
const agent = computed(() => {
  // `agents` changes as agents work; it is read only while one of them is open.
  const id = props.session.openAgent.value
  if (!id) return undefined
  const a = props.session.agents.value.find(a => a.id === id)
  return { id, busy: !!a && isActive(a), advisor: props.session.roster.value.agents.some(e => e.id === id && e.kind === 'advisor') }
})
const agentBusy = computed(() => !!agent.value?.busy)
/** One that finished, or that omp parked, works again on a message (W39.D3); an advisor only
 *  watches (W39.D5). */
const agentWakes = computed(() => !!agent.value && !agent.value.busy && !agent.value.advisor && props.session.caps.value.agents)

async function send(mode: 'send' | 'followUp') {
  const s = props.session
  const raw = text.value.trim()
  tall.value = false
  if (agent.value) {
    const { id } = agent.value
    const message = compose()
    if (!message || !(agentBusy.value || agentWakes.value)) return
    text.value = ''
    files.value = []
    try {
      await (agentBusy.value ? s.steerAgent(id, message) : s.messageAgent(id, message))
    }
    catch (e) {
      text.value = raw
      toast.add({ title: `Couldn't message ${id}`, description: errorText(e), color: 'error' })
    }
    return
  }
  const attached = files.value.length > 0 || images.value.length > 0
  const bang = shellCommand(raw, attached)
  if (bang) {
    text.value = ''
    try {
      await s.shell(bang.command, bang.exclude)
    }
    catch (e) {
      toast.add({ title: 'Couldn\'t run the command', description: errorText(e), color: 'error' })
    }
    return
  }
  const route = routeSlash(raw, attached, s.commands.value)
  if (route.kind === 'local') {
    emit('tuiCommand', route.name, route.args)
    text.value = ''
    return
  }
  const message = compose()
  if (!message && !images.value.length) return
  const imgs = images.value
  text.value = ''
  files.value = []
  images.value = []
  try {
    if (mode === 'followUp' && s.streaming.value) await s.followUp(message)
    else await s.prompt(message, imgs)
  }
  catch (e) {
    text.value = raw
    toast.add({ title: 'Couldn\'t send', description: errorText(e), color: 'error' })
  }
}

function onKeydown(e: KeyboardEvent) {
  const hits = fileList.value
  if (hits.length) {
    if (e.key === 'Escape') {
      e.preventDefault()
      atDismissed.value = caret.value
      return
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      selected.value = (selected.value + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length
      return
    }
    if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.isComposing)) {
      e.preventDefault()
      pickFile(hits[selected.value]!)
      return
    }
  }
  const list = slash.value
  if (list?.length) {
    if (e.key === 'Escape') {
      e.preventDefault()
      dismissed.value = text.value
      return
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      selected.value = (selected.value + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length
      return
    }
    if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey)) {
      e.preventDefault()
      const c = list[selected.value]!
      const more = needsArgs(c)
      text.value = `/${c.name}${more || e.key === 'Tab' ? ' ' : ''}`
      if (!more && e.key === 'Enter') void send('send')
      return
    }
  }
  const empty = !text.value.trim() && !files.value.length && !images.value.length
  // Earlier prompts (plans/W35 §3.2): while the composer is empty or holds one nobody changed.
  if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && !agent.value
    && !files.value.length && !images.value.length && (text.value === '' || (recalled.value >= 0 && text.value === prompts.value[recalled.value]))) {
    e.preventDefault()
    void recall(e.key)
    return
  }
  // omp's suggestion (W35 §3.1): Tab, or → in the empty composer, puts it in; nothing is sent.
  if (empty && suggestion.value && ((e.key === 'Tab' && !e.shiftKey) || e.key === 'ArrowRight')) {
    e.preventDefault()
    text.value = suggestion.value
    void nextTick(caretToEnd)
    return
  }
  if (agent.value && e.key === 'Escape' && empty) {
    e.preventDefault()
    props.session.viewAgent()
    return
  }
  if (empty && !e.shiftKey && (e.key === 'Enter' || e.key === 'Escape') && props.requests?.[e.key === 'Enter' ? 'primary' : 'dismiss']()) {
    e.preventDefault()
    return
  }
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    void send(e.metaKey || e.ctrlKey ? 'followUp' : 'send')
  }
  else if (e.key === 'Escape' && (props.session.streaming.value || props.session.shellRunning.value)) {
    e.preventDefault()
    props.session.abort().catch((err: unknown) => toast.add({ title: 'Couldn\'t stop the turn', description: errorText(err), color: 'error' }))
  }
}

async function attach() {
  const picked = await openDialog({ multiple: true, directory: false, title: 'Attach files' })
  if (Array.isArray(picked)) files.value = [...new Set([...files.value, ...picked])]
  else if (typeof picked === 'string') files.value = [...new Set([...files.value, picked])]
}

async function onPaste(e: ClipboardEvent) {
  const item = [...(e.clipboardData?.items ?? [])].find(i => i.type.startsWith('image/'))
  if (!item) return
  e.preventDefault()
  const file = item.getAsFile()
  if (file) {
    const data = bytesToBase64(new Uint8Array(await file.arrayBuffer()))
    images.value = [...images.value, imageBlock(data, file.type)]
    return
  }
  // WebKit sometimes exposes pasted screenshots only through the native clipboard.
  try {
    const img = await readImage()
    const { width, height } = await img.size()
    const rgba = await img.rgba()
    const canvas = new OffscreenCanvas(width, height)
    canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0)
    const blob = await canvas.convertToBlob({ type: 'image/png' })
    const data = bytesToBase64(new Uint8Array(await blob.arrayBuffer()))
    images.value = [...images.value, imageBlock(data, 'image/png')]
  }
  catch {
    /* not an image after all */
  }
}

// Every open session keeps its composer mounted: only the one in front takes the text.
const tabs = useTabs()
watch(
  () => ui.composerInsert.value,
  (v) => {
    if (!v || tabs.activeSession.value !== props.session) return
    text.value = v.append && text.value.trim() ? `${text.value.trimEnd()}\n\n${v.text}` : v.text
    focusInput()
  },
)

let unregister: (() => void) | undefined
onMounted(() => {
  unregister = drop.register({
    el: () => root.value,
    priority: 10,
    onDrop: paths => (files.value = [...new Set([...files.value, ...paths])]),
  })
  focusInput()
})
onBeforeUnmount(() => unregister?.())

defineExpose({ focus: focusInput })

/** The prompt shown from omp's history, newest first; -1 for none (plans/W35 §3.2). */
const recalled = ref(-1)
const prompts = ref<string[]>([])
async function recall(key: 'ArrowUp' | 'ArrowDown') {
  // Read afresh each time recalling starts, so the newest prompt is there.
  if (recalled.value < 0 && key === 'ArrowUp') prompts.value = await props.session.promptHistory().catch(() => [])
  const step = recallStep(prompts.value, recalled.value, key)
  if (!step) return
  recalled.value = step.at
  text.value = step.text
  void nextTick(caretToEnd)
}
// A recalled prompt someone edits is a draft: the arrows move the caret in it again.
watch(text, (t) => {
  if (recalled.value >= 0 && t !== prompts.value[recalled.value]) recalled.value = -1
})
function caretToEnd() {
  const box = prompt.value?.textareaRef
  if (!box) return focusInput()
  box.focus()
  box.selectionStart = box.selectionEnd = box.value.length
}

/** omp's suggestion of the next message, as the placeholder while the composer waits on the
 *  user (plans/W35 §3.1). */
const suggestion = computed(() => {
  const s = props.session
  return agent.value || props.fused || s.planning.value || s.streaming.value || recalled.value >= 0 ? undefined : s.side.value.suggestion
})
// Asked once for each of the model's answers, while this session is in front with an empty
// composer and nothing waiting on the user (W35.D7); the answer lands in the session file.
let askedFor: string | undefined
watchEffect(() => {
  const s = props.session
  const side = s.side.value
  if (!s.caps.value.predict || s.streaming.value || !side.waiting || side.asked || !side.anchor || side.anchor === askedFor) return
  if (tabs.activeSession.value !== s || text.value || props.fused || agent.value || s.planning.value) return
  askedFor = side.anchor
  void s.predict().catch(() => undefined)
})
// omp's recap after a pause waits while a draft is being written or a request waits (W35 §3.3).
const recapHeld = computed(() => !!text.value.trim() || !!props.fused)
watch([recapHeld, () => props.session.caps.value.recap, () => props.session.handle.value], ([held, on, h]) => {
  if (on && h !== undefined) void props.session.holdRecap(held).catch(() => undefined)
}, { immediate: true })

const status = computed(() => (props.session.streaming.value || props.session.shellRunning.value ? 'streaming' : 'ready'))
const { getKbdKey, macOS } = useKbd()
const placeholder = computed(() =>
  suggestion.value
  ?? (agent.value
    ? (agentBusy.value ? `Message ${agent.value.id}…` : agentWakes.value ? `Message ${agent.value.id}: it starts again…` : `${agent.value.id} isn't running. Esc goes back to the session.`)
    : props.session.planning.value
      ? 'Describe what to plan…'
      : props.session.streaming.value
        ? `Steer the current turn (${kbds('queue').map(getKbdKey).join(macOS.value ? '' : '+')} queues a follow-up)…`
        : 'Ask omp to do something…'),
)
</script>

<template>
  <div
    ref="root"
    class="composer soft-edge"
    :class="{ fused, tall, dropping: drop.hovered.value?.priority === 10 }"
  >
    <UButton
      :icon="tall ? 'i-lucide-minimize-2' : 'i-lucide-maximize-2'"
      color="neutral"
      variant="ghost"
      size="xs"
      class="absolute top-1.5 right-1.5 z-1 text-dimmed"
      :aria-label="tall ? 'Make the prompt box short' : 'Make the prompt box tall'"
      :aria-pressed="tall"
      @click="tall = !tall; focusInput()"
    />
    <!-- Where ↑ and ↓ are in the earlier prompts, or the key that takes the suggestion (W35). -->
    <span
      v-if="recalled >= 0"
      class="mark"
    ><span class="num">{{ recalled + 1 }}</span> of <span class="num">{{ prompts.length }}</span> ↑ ↓</span>
    <UKbd
      v-else-if="suggestion && !text"
      value="Tab"
      size="sm"
      class="mark"
      title="Tab puts the suggestion in"
    />
    <div
      v-if="slash?.length"
      ref="menu"
      class="absolute inset-x-0 bottom-full z-10 mb-2 max-h-80 overflow-y-auto rounded-lg border border-default bg-default p-1 shadow-lg"
    >
      <button
        v-for="(c, i) in slash"
        :key="`${c.source}:${c.name}`"
        type="button"
        class="flex w-full items-baseline gap-2 rounded px-2 py-1.5 text-left text-sm"
        :class="i === selected ? 'bg-elevated' : ''"
        :data-on="i === selected || undefined"
        @mouseenter="selected = i"
        @click="text = `/${c.name} `; prompt?.textareaRef?.focus()"
      >
        <span class="font-mono text-highlighted">/{{ c.name }}</span>
        <span
          v-if="c.input?.hint"
          class="font-mono text-xs text-dimmed"
        >{{ c.input.hint }}</span>
        <span class="min-w-0 flex-1 truncate text-muted">{{ c.description }}</span>
        <UBadge
          :label="c.source"
          size="sm"
          variant="subtle"
          color="neutral"
        />
      </button>
    </div>
    <div
      v-else-if="fileList.length"
      ref="menu"
      class="absolute inset-x-0 bottom-full z-10 mb-2 max-h-80 overflow-y-auto rounded-lg border border-default bg-default p-1 shadow-lg"
      role="listbox"
      aria-label="Files and folders"
    >
      <button
        v-for="(f, i) in fileList"
        :key="f.path"
        type="button"
        role="option"
        :aria-selected="i === selected"
        class="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-sm"
        :class="i === selected ? 'bg-elevated' : ''"
        :data-on="i === selected || undefined"
        @mouseenter="selected = i"
        @mousedown.prevent
        @click="pickFile(f)"
      >
        <UIcon
          :name="f.dir ? 'i-lucide-folder' : 'i-lucide-file'"
          class="size-4 shrink-0 text-dimmed"
        />
        <span class="shrink-0 font-mono text-highlighted">{{ baseName(f.path) }}{{ f.dir ? '/' : '' }}</span>
        <span class="min-w-0 flex-1 truncate font-mono text-xs text-dimmed">{{ parentOf(f.path) }}</span>
        <span
          v-if="f.dirty"
          class="size-1.5 shrink-0 rounded-full bg-warning"
          title="Uncommitted changes"
        />
      </button>
    </div>

    <div
      v-if="queued.length"
      class="mb-2 flex flex-col gap-1"
    >
      <div
        v-for="q in queued"
        :key="q.queue + q.m"
        v-menu="() => [[{ label: 'Remove', icon: 'i-lucide-x', onSelect: () => session.removeQueued(q.m, q.queue) }], [copyItem('Copy text', q.m)]]"
        class="flex items-center gap-2 rounded-md bg-elevated px-2.5 py-1 text-sm"
      >
        <UIcon
          :name="q.queue === 'steering' ? 'i-lucide-corner-down-right' : 'i-lucide-list-end'"
          class="size-4 text-muted"
        />
        <span class="min-w-0 flex-1 truncate">{{ typedCommand(q.m) ?? q.m }}</span>
        <span class="text-xs text-dimmed">{{ q.queue === "steering" ? "steering" : "after this turn" }}</span>
        <UButton
          icon="i-lucide-x"
          size="xs"
          variant="ghost"
          aria-label="Remove"
          @click="session.removeQueued(q.m, q.queue)"
        />
      </div>
    </div>

    <div
      v-if="files.length || images.length"
      class="mb-2 flex flex-wrap gap-1"
    >
      <UBadge
        v-for="f in files"
        :key="f"
        v-menu="() => [[{ label: 'Remove', icon: 'i-lucide-x', onSelect: () => (files = files.filter(x => x !== f)) }], [revealItem(f), copyItem('Copy path', f)]]"
        :label="baseName(f)"
        :title="f"
        icon="i-lucide-paperclip"
        color="neutral"
        variant="outline"
        class="font-mono"
      >
        <template #trailing>
          <UButton
            icon="i-lucide-x"
            size="xs"
            variant="link"
            class="-me-1 p-0"
            aria-label="Remove"
            @click="files = files.filter(x => x !== f)"
          />
        </template>
      </UBadge>
      <div
        v-for="(img, i) in images"
        :key="i"
        v-menu="() => [{ label: 'Remove image', icon: 'i-lucide-x', onSelect: () => (images = images.filter((_, j) => j !== i)) }]"
        class="relative"
      >
        <img
          :src="`data:${img.mimeType};base64,${img.data}`"
          class="h-12 rounded border border-default"
          alt="Pasted image"
        >
        <UButton
          icon="i-lucide-x"
          size="xs"
          class="absolute -top-1.5 -right-1.5 rounded-full p-0.5"
          aria-label="Remove image"
          @click="images = images.filter((_, j) => j !== i)"
        />
      </div>
    </div>

    <UChatPrompt
      ref="prompt"
      v-model="text"
      :placeholder="placeholder"
      :submit-on-enter="false"
      variant="naked"
      :ui="{ root: 'gap-1.5 rounded-none p-0 before:hidden', body: 'min-h-10 pe-6', base: 'px-0' }"
      @keydown="onKeydown"
      @keyup="readCaret"
      @mouseup="readCaret"
      @paste="onPaste"
    >
      <template
        v-if="markdown"
        #body
      >
        <ComposerEditor
          ref="editor"
          v-model="text"
          :placeholder="placeholder"
          :on-key="onKeydown"
          :on-paste="onPaste"
          @caret="caret = $event"
        />
      </template>
      <template #footer>
        <div class="flex w-full min-w-0 items-center gap-1">
          <SessionControls
            :session="session"
            class="min-w-0 flex-1"
            @attach="attach"
          />
          <UChatPromptSubmit
            :status="status"
            color="neutral"
            size="sm"
            class="ms-1 size-7 justify-center rounded-lg p-0"
            :disabled="!text.trim() && !files.length && !images.length && !session.streaming.value"
            @stop="session.abort()"
            @click.prevent="send('send')"
          />
        </div>
      </template>
    </UChatPrompt>
  </div>
</template>

<style scoped>
.composer {
  position: relative;
  padding: 12px 12px 8px;
  background: var(--ui-bg);
  /* The edge is drawn by `.soft-edge` (main.css). */
  border: 1px solid transparent;
  border-radius: 12px;
  transition: border-radius .22s var(--ease-out), box-shadow .22s var(--ease-out);
}
.composer.fused { border-radius: 0 0 12px 12px; }
/* About 60% of the panel: room to write a long message and see it whole. The textarea sizes
   itself inline as it grows, hence the !important. */
.composer.tall :deep(:is(textarea, .composer-editor)) { height: 55vh !important; max-height: none; }
.composer.dropping { box-shadow: 0 0 0 2px var(--ui-primary); }
/* Default: frosted, with a hairline of light along the top (the field shows through in Phase 7). */
:root[data-preset="default"] .composer {
  background: color-mix(in srgb, var(--ui-bg) 58%, transparent);
  -webkit-backdrop-filter: blur(24px) saturate(1.3);
  backdrop-filter: blur(24px) saturate(1.3);
  box-shadow: inset 0 1px 0 #ffffff;
}
:root[data-preset="default"].dark .composer { box-shadow: inset 0 1px 0 #ffffff26; }
:root[data-preset="default"] .composer.fused { box-shadow: none; }
.mark { position: absolute; top: 12px; right: 38px; z-index: 1; font-size: 12px; color: var(--ui-text-dimmed); pointer-events: none; }
</style>
