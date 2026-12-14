<script setup lang="ts">
// The Terminal view (plans/W41-terminal.md §3.1): the session's own terminals, a tab each, the
// user's login shell in the session's folder. Keys typed in it go to the shell, Esc too. Send to
// omp puts the selection, or the last command and what it printed, in the composer (W41.D6).
import '@xterm/xterm/css/xterm.css'
import type { Session } from '~/composables/useSession'
import type { Term } from '~/composables/useTerminals'
import { errorText } from '~/utils/background'
import { vMenu } from '~/utils/menus'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'

const props = defineProps<{ session: Session }>()
const T = useTerminals()
const ui = useUi()
const toast = useToast()

const terms = computed(() => T.of(props.session))
const shownId = ref<number>()
const shown = computed(() => terms.value.find(t => t.id === shownId.value) ?? terms.value.at(-1))

const screen = useTemplateRef<HTMLElement>('screen')
const visible = useElementVisibility(screen)

async function add(): Promise<void> {
  try {
    shownId.value = (await T.open(props.session)).id
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t start a terminal', description: errorText(e), color: 'error' })
  }
}
// Opening the view asks for a terminal: the first one starts with it.
watch(visible, v => v && !terms.value.length && void add(), { immediate: true })
// One opened from elsewhere (a project's folder, plans/W56 §3.5) is the one shown.
watch(() => terms.value.length, (n, was) => {
  if (n > was) shownId.value = terms.value.at(-1)?.id
})

// One xterm on screen at a time; the others keep their own element, off the page.
watch([shown, screen], ([t, el]) => {
  if (!t || !el) return
  el.replaceChildren()
  if (t.xterm.element) el.append(t.xterm.element)
  else t.xterm.open(el)
  void nextTick(() => fitAndFocus(t))
})
function fitAndFocus(t: Term | undefined): void {
  if (!t || !screen.value?.offsetWidth) return
  t.fit.fit()
  t.xterm.focus()
}
useResizeObserver(screen, () => shown.value?.fit.fit())
watch(visible, (v) => {
  if (v) T.onScreen.add(props.session)
  else T.onScreen.delete(props.session)
  if (v) void nextTick(() => fitAndFocus(shown.value))
})
onBeforeUnmount(() => T.onScreen.delete(props.session))

function closeTerm(t: Term): void {
  T.close(props.session, t)
}

const renaming = ref<number>()
const draft = ref('')
function rename(t: Term): void {
  renaming.value = t.id
  draft.value = t.title
}
function renamed(t: Term): void {
  if (draft.value.trim()) t.title = draft.value.trim()
  renaming.value = undefined
  t.xterm.focus()
}

function send(t: Term | undefined): void {
  const text = t && T.textFor(t)
  if (!text) {
    toast.add({ title: 'Nothing to send yet', description: 'Select some text, or run a command first.' })
    return
  }
  ui.composerInsert.value = { text, append: true, seq: (ui.composerInsert.value?.seq ?? 0) + 1 }
}
const menu = () => {
  const t = shown.value
  if (!t) return []
  const selection = t.xterm.getSelection()
  return [
    [
      { label: 'Copy', icon: 'i-lucide-copy', disabled: !selection, onSelect: () => void writeText(selection) },
      { label: 'Send to omp', icon: 'i-lucide-message-square-quote', onSelect: () => send(t) },
    ],
    [{ label: 'Clear', icon: 'i-lucide-eraser', onSelect: () => t.xterm.clear() }],
  ]
}
</script>

<template>
  <div class="flex h-full min-h-0 flex-col">
    <div class="thead">
      <div
        class="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto"
        role="tablist"
        aria-label="Terminals"
      >
        <div
          v-for="t in terms"
          :key="t.id"
          class="ttab"
          :class="{ on: t === shown }"
        >
          <input
            v-if="renaming === t.id"
            v-model="draft"
            class="w-24 bg-transparent text-[13px] outline-none"
            aria-label="Terminal name"
            @keydown.enter="renamed(t)"
            @keydown.esc="renaming = undefined"
            @blur="renamed(t)"
          >
          <button
            v-else
            type="button"
            role="tab"
            class="flex min-w-0 items-center gap-1.5 truncate"
            :aria-selected="t === shown"
            :title="t.busy ? `${t.title} · ${t.busy}` : t.title"
            @click="shownId = t.id"
            @dblclick="rename(t)"
          >
            <span
              v-if="t.busy"
              class="size-1.5 shrink-0 rounded-full bg-primary"
            />
            <span class="truncate">{{ t.title }}</span>
          </button>
          <button
            type="button"
            class="tclose"
            :aria-label="`Close ${t.title}`"
            @click="closeTerm(t)"
          >
            <UIcon name="i-lucide-x" />
          </button>
        </div>
        <UButton
          icon="i-lucide-plus"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="New terminal"
          title="New terminal"
          @click="add"
        />
      </div>
      <UButton
        icon="i-lucide-message-square-quote"
        label="Send to omp"
        size="xs"
        color="neutral"
        variant="ghost"
        :disabled="!shown"
        title="The selection, or the last command and what it printed, into the composer"
        @click="send(shown)"
      />
    </div>
    <div
      ref="screen"
      v-menu="menu"
      class="screen"
    />
  </div>
</template>

<style scoped>
.thead { display: flex; align-items: center; gap: 4px; padding: 0 0 6px; }
.ttab { display: flex; flex: none; align-items: center; gap: 2px; max-width: 160px; padding: 2px 4px 2px 8px; border-radius: 6px; font-size: 13px; color: var(--ui-text-muted); }
.ttab:hover { background: var(--ui-bg-elevated); color: var(--ui-text); }
.ttab.on { background: var(--ui-bg-elevated); color: var(--ui-text-highlighted); }
.tclose { display: inline-flex; padding: 2px; border-radius: 4px; opacity: 0; color: var(--ui-text-dimmed); }
.tclose :deep(svg) { width: 12px; height: 12px; }
.ttab:hover .tclose, .ttab.on .tclose, .tclose:focus-visible { opacity: 1; }
.tclose:hover { color: var(--ui-text-highlighted); }
.screen { flex: 1; min-height: 0; }
.screen :deep(.xterm) { height: 100%; }
.screen :deep(.xterm-viewport) { background: transparent !important; }
</style>
