<script setup lang="ts">
// The composer (UI-OVERHAUL §7, Island): Enter sends (steers while streaming), ⌘Enter queues a
// follow-up, Esc aborts. `/` autocompletes slash commands; TUI-only commands map to ompi features
// or are refused. With a request waiting in the slot above (`requests`), Enter and Esc in an empty
// composer answer it instead. `fused` squares the top corners to join the slot's card. With
// Settings › Appearance › Composer › "Format Markdown as you type" on, the text box is
// `ComposerEditor` (its own chunk, never loaded otherwise); either way the arrows in the corner
// make the box tall for a long message, until it's sent.
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import { readImage } from '@tauri-apps/plugin-clipboard-manager'
import type { Session } from '~/composables/useSession'
import { bytesToBase64 } from '~/utils/base64'
import { errorText } from '~/utils/background'
import { isActive } from '~/utils/omp/agents'
import { needsArgs, routeSlash, slashSuggestions, typedCommand } from '~/utils/omp/slash'
import { imageBlock } from '~/utils/omp/schema'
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
const editor = useTemplateRef<{ focus: () => void }>('editor')
const focusInput = () => (markdown.value ? editor.value?.focus() : prompt.value?.textareaRef?.focus())

/** The text the `/` menu was dismissed at (Esc); editing the text brings the menu back. */
const dismissed = ref<string>()
const slash = computed(() => (props.session.openAgent.value || text.value === dismissed.value ? undefined : slashSuggestions(text.value, props.session.commands.value)))
watch(slash, () => (selected.value = 0))

const queued = computed(() => {
  const q = props.session.state.value?.queuedMessages
  return [...(q?.steering ?? []).map(m => ({ m, queue: 'steering' as const })), ...(q?.followUp ?? []).map(m => ({ m, queue: 'followUp' as const }))]
})

const mention = (p: string) => (/[\s"']/.test(p) ? `@"${p.replaceAll('"', '')}"` : `@${p}`)

function compose(): string {
  const cwd = props.session.target.cwd.replace(/\/$/, '')
  const paths = files.value.map(f => (f.startsWith(`${cwd}/`) ? f.slice(cwd.length + 1) : f))
  return [text.value.trim(), paths.map(mention).join(' ')].filter(Boolean).join('\n\n')
}

/** The agent whose conversation is open: the composer then writes to it, as its user. */
const agent = computed(() => {
  // `agents` changes as agents work; it is read only while one of them is open.
  const id = props.session.openAgent.value
  return id ? props.session.agents.value.find(a => a.id === id) : undefined
})
const agentBusy = computed(() => !!agent.value && isActive(agent.value))

async function send(mode: 'send' | 'followUp') {
  const s = props.session
  const raw = text.value.trim()
  tall.value = false
  if (agent.value) {
    const message = compose()
    if (!message || !agentBusy.value) return
    text.value = ''
    files.value = []
    try {
      await s.steerAgent(agent.value.id, message)
    }
    catch (e) {
      text.value = raw
      toast.add({ title: `Couldn't message ${agent.value.id}`, description: errorText(e), color: 'error' })
    }
    return
  }
  const route = routeSlash(raw, files.value.length > 0 || images.value.length > 0, s.commands.value)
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
    toast.add({ title: 'Couldn\'t send', description: e instanceof Error ? e.message : String(e), color: 'error' })
  }
}

function onKeydown(e: KeyboardEvent) {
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
    if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !e.metaKey)) {
      e.preventDefault()
      const c = list[selected.value]!
      const more = needsArgs(c)
      text.value = `/${c.name}${more || e.key === 'Tab' ? ' ' : ''}`
      if (!more && e.key === 'Enter') void send('send')
      return
    }
  }
  const empty = !text.value.trim() && !files.value.length && !images.value.length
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
  else if (e.key === 'Escape' && props.session.streaming.value) {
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

const status = computed(() => (props.session.streaming.value ? 'streaming' : 'ready'))
const placeholder = computed(() =>
  agent.value
    ? (agentBusy.value ? `Message ${agent.value.id}…` : `${agent.value.id} isn't running. Esc goes back to the session.`)
    : props.session.planning.value ? 'Describe what to plan…' : props.session.streaming.value ? 'Steer the current turn (⌘↵ queues a follow-up)…' : 'Ask omp to do something…',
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
    <div
      v-if="slash?.length"
      class="absolute inset-x-0 bottom-full z-10 mb-2 max-h-80 overflow-y-auto rounded-lg border border-default bg-default p-1 shadow-lg"
    >
      <button
        v-for="(c, i) in slash"
        :key="`${c.source}:${c.name}`"
        type="button"
        class="flex w-full items-baseline gap-2 rounded px-2 py-1.5 text-left text-sm"
        :class="i === selected ? 'bg-elevated' : ''"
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
      v-if="queued.length"
      class="mb-2 flex flex-col gap-1"
    >
      <div
        v-for="q in queued"
        :key="q.queue + q.m"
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
        :label="f.split('/').at(-1)"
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
</style>
