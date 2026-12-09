<script setup lang="ts">
// A plugin's view in the session's sidebar (plans/W24-creator-mode.md §3.4): its page in a frame
// that can't reach ompi (`sandbox="allow-scripts"`, no network), served with `window.ompi`
// (src-tauri/src/pages.rs). The page asks through messages, known by the frame's window: keep a
// state (here, per plugin), fill the composer, call its plugin's extension; the extension's
// messages come back. Errors the page throws show under it.
import { load } from '@tauri-apps/plugin-store'
import { openUrl } from '@tauri-apps/plugin-opener'
import { ask } from '@tauri-apps/plugin-dialog'
import type { OpenableView } from '~/composables/usePluginViews'
import type { Session } from '~/composables/useSession'
import { background, errorText } from '~/utils/background'
import { host } from '~/utils/omp/host'
import type { ViewTheme } from '~/utils/omp/plugins'

const props = defineProps<{ session: Session, view: OpenableView }>()
const ui = useUi()
const toast = useToast()
const report = (message: string) => toast.add({ title: 'That didn\'t work', description: message, color: 'error' })

const frame = useTemplateRef<HTMLIFrameElement>('frame')
const url = ref<string>()
const error = ref<string>()
const pageErrors = ref<string[]>([])

/** ompi's theme as the page's CSS variables (the guide names them). */
function theme(): ViewTheme {
  const css = getComputedStyle(document.documentElement)
  const v = (name: string) => css.getPropertyValue(name).trim()
  return {
    vars: {
      '--bg': v('--ui-bg'),
      '--fg': v('--ui-text'),
      '--muted': v('--ui-text-muted'),
      '--border': v('--ui-border'),
      '--surface': v('--ui-bg-elevated'),
      '--accent': v('--ui-primary'),
      '--success': v('--ui-success'),
      '--warning': v('--ui-warning'),
      '--error': v('--ui-error'),
      '--font': getComputedStyle(document.body).fontFamily,
    },
    scheme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
  }
}
const colorMode = useColorMode()
/** The frame has loaded its page: until then what the extension sends waits here. */
const loaded = ref(false)
const waiting: Record<string, unknown>[] = []
const post = (m: Record<string, unknown>) => {
  if (!loaded.value) return void waiting.push(m)
  frame.value?.contentWindow?.postMessage({ ompi: 'view', ...m }, '*')
}
function onLoad(): void {
  loaded.value = true
  for (const m of waiting.splice(0)) post(m)
}
watch(() => colorMode.value, () => nextTick(() => post({ kind: 'theme', theme: theme() })))

/** What each plugin's views saved, kept by ompi (`ompi.save`). */
const STATE = 'plugin-views.json'
const stateKey = () => props.view.plugin
watch(() => props.view.key, async () => {
  url.value = undefined
  loaded.value = false
  error.value = undefined
  pageErrors.value = []
  try {
    const store = await load(STATE, { autoSave: false, defaults: {} })
    url.value = await host.pluginViewPage(props.view.dir, props.view.id, (await store.get(stateKey())) ?? null, theme())
  }
  catch (e) {
    error.value = errorText(e)
  }
}, { immediate: true })

async function save(state: unknown): Promise<void> {
  const store = await load(STATE, { autoSave: false, defaults: {} })
  await store.set(stateKey(), state)
  await store.save()
}

// The extension's messages to its page.
const stop = props.session.onViewMessage(props.view.plugin, data => post({ kind: 'message', data }))
onBeforeUnmount(stop)

// The frame's origin is "null", so its messages are known by their window, nothing else.
useEventListener(window, 'message', (e: MessageEvent) => {
  if (!frame.value || e.source !== frame.value.contentWindow || !e.data || typeof e.data !== 'object') return
  const m = e.data as Record<string, unknown>
  if (m.ompi === 'artifact') {
    // The prelude shared with artifact pages: errors, and links the user confirms.
    if (m.kind === 'error' && typeof m.text === 'string') pageErrors.value = [...pageErrors.value, m.text].slice(-5)
    else if (m.kind === 'link' && typeof m.url === 'string') background(() => openLink(m.url as string), report)
    return
  }
  if (m.ompi !== 'view') return
  if (m.kind === 'save') background(() => save(m.state ?? null), report)
  else if (m.kind === 'compose' && typeof m.text === 'string') {
    // The composer is in the conversation, which a stage over the whole width hides.
    ui.stageWide.value = false
    ui.composerInsert.value = { text: m.text, append: false, seq: (ui.composerInsert.value?.seq ?? 0) + 1 }
  }
  else if (m.kind === 'call' && typeof m.id === 'number' && typeof m.name === 'string') {
    const id = m.id
    props.session.viewCall(props.view.plugin, m.name, m.data ?? null).then(
      data => post({ kind: 'reply', id, ok: true, data }),
      (err: unknown) => post({ kind: 'reply', id, ok: false, error: errorText(err) }),
    )
  }
})
async function openLink(href: string): Promise<void> {
  if (await ask(`Open ${href} in your browser?`, { title: `${props.view.title} wants to open a link`, kind: 'info', okLabel: 'Open', cancelLabel: 'Cancel' })) await openUrl(href)
}
</script>

<template>
  <div class="flex min-h-0 flex-col px-2 pb-2">
    <p
      v-if="error"
      class="p-3 text-sm text-error"
    >
      {{ error }}
    </p>
    <iframe
      v-else-if="url"
      ref="frame"
      :key="url"
      :src="url"
      sandbox="allow-scripts"
      referrerpolicy="no-referrer"
      :title="view.title"
      class="min-h-0 w-full flex-1 rounded-lg border-0"
      @load="onLoad"
    />
    <USkeleton
      v-else
      class="flex-1"
    />
    <p
      v-for="(e, i) in pageErrors"
      :key="i"
      class="mt-1 truncate font-mono text-xs text-error"
      :title="e"
    >
      {{ e }}
    </p>
  </div>
</template>
