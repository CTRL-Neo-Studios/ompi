<script setup lang="ts">
// The open views as tabs across the window's top (plans/W58-shell.md §3.2): Home, Settings and
// sessions, in the order opened, until closed. Quiet on purpose, on the ground and without boxes,
// so they don't take the eye from the conversation; the row's ends fade into the ground. A dot
// says a session waits on the user, or is working. The row's empty part drags the window.
import LabelModal from '~/components/LabelModal.vue'
import type { Tab } from '~/composables/useTabs'
import { copyItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import { baseName } from '~/utils/paths'
import { conversationOf } from '~/utils/sessions'
import { kbds } from '~/utils/shortcuts'
import type { SessionMeta } from '~/utils/omp/types'

const tabs = useTabs()
const ws = useWorkspaces()
const overlay = useOverlay()
const tools = useSessionTools()

const fileOf = (t: Tab) => (t.kind === 'session' ? tabs.sessionOf(t.id)?.sessionFile.value ?? t.target.file : undefined)

/** `project / Title`, as the panel's header says it. */
function tip(t: Tab): string {
  const title = useTabTitle(t.id)
  if (t.kind !== 'session') return title
  const cwd = tabs.sessionOf(t.id)?.target.cwd ?? t.target.cwd
  return `${ws.isNoProject(cwd) ? 'No project' : ws.byPath(cwd)?.name ?? baseName(cwd)} / ${title}`
}

function closeOthers(id: string): void {
  // Shown first, so closing the others doesn't step through them.
  tabs.activate(id)
  for (const t of [...tabs.tabs.value]) if (t.id !== id) void tabs.close(t.id)
}

async function rename(meta: SessionMeta): Promise<void> {
  const name = await overlay.create(LabelModal, { destroyOnClose: true }).open({ title: 'Rename session', initial: meta.title ?? '' })
  if (name && name !== meta.title) await tabs.renameSession(meta, name)
}

function menu(t: Tab): MenuItems {
  const file = fileOf(t)
  const meta = file ? ws.sessionByFile(file) : undefined
  return [
    [
      { label: 'Close', icon: 'i-lucide-x', onSelect: () => tabs.close(t.id) },
      { label: 'Close the others', icon: 'i-lucide-copy-x', disabled: tabs.tabs.value.length < 2, onSelect: () => closeOthers(t.id) },
    ],
    ...(meta
      ? [[
          { label: 'Rename…', icon: 'i-lucide-pencil', onSelect: () => rename(meta) },
          copyItem('Copy title', useTabTitle(t.id)),
          ...tools.items(meta, conversationOf(ws.sessions.value, meta.file)),
        ]]
      : []),
  ]
}

// The tab shown is brought into view when the row is wider than the window.
const row = useTemplateRef<HTMLElement>('row')
watch(() => [tabs.activeId.value, tabs.tabs.value.length], async () => {
  await nextTick()
  row.value?.querySelector(`[data-tab="${tabs.activeId.value}"]`)?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
})
// A mouse's wheel scrolls the row sideways.
function onWheel(e: WheelEvent): void {
  if (!row.value || e.deltaX || !e.deltaY) return
  row.value.scrollLeft += e.deltaY
}
</script>

<template>
  <nav
    class="top-tabs"
    aria-label="Open tabs"
    data-tauri-drag-region
  >
    <div
      ref="row"
      class="row"
      role="tablist"
      data-tauri-drag-region
      @wheel.passive="onWheel"
    >
      <div
        v-for="t in tabs.tabs.value"
        :key="t.id"
        v-menu="() => menu(t)"
        class="tab"
        :class="{ on: t.id === tabs.activeId.value }"
        :data-tab="t.id"
      >
        <UTooltip
          :text="tip(t)"
          :content="{ side: 'bottom' }"
        >
          <button
            type="button"
            role="tab"
            class="pick"
            :aria-selected="t.id === tabs.activeId.value"
            @click="tabs.activate(t.id)"
            @auxclick="e => e.button === 1 && tabs.close(t.id)"
          >
            <span
              v-if="tabs.statusOf(t.id).needsInput"
              class="dot wait"
            /><span
              v-else-if="tabs.statusOf(t.id).streaming"
              class="dot live"
            />
            <span class="min-w-0 truncate">{{ useTabTitle(t.id) }}</span>
            <span
              v-if="tabs.statusOf(t.id).needsInput"
              class="sr-only"
            >, waiting on you</span>
            <span
              v-else-if="tabs.statusOf(t.id).streaming"
              class="sr-only"
            >, working</span>
          </button>
        </UTooltip>
        <button
          type="button"
          class="x"
          :aria-label="`Close ${useTabTitle(t.id)}`"
          @click="tabs.close(t.id)"
        >
          <UIcon
            name="i-lucide-x"
            class="size-3"
          />
        </button>
      </div>
      <UTooltip
        text="Home"
        :kbds="kbds('home')"
        :content="{ side: 'bottom' }"
      >
        <button
          type="button"
          class="plus"
          aria-label="Open Home"
          @click="tabs.open({ kind: 'empty' })"
        >
          <UIcon
            name="i-lucide-plus"
            class="size-3.5"
          />
        </button>
      </UTooltip>
    </div>
  </nav>
</template>

<style scoped>
.top-tabs { display: flex; min-width: 0; align-items: center; user-select: none; transition: padding .22s var(--ease-out); }
/* The fades cover the row's padding, so a tab only fades while the row is scrolled under it. */
.row {
  display: flex;
  flex: 1;
  min-width: 0;
  height: 100%;
  align-items: center;
  gap: 2px;
  padding-inline: 14px;
  scroll-padding-inline: 14px;
  overflow-x: auto;
  scrollbar-width: none;
  mask-image: linear-gradient(90deg, transparent, #000 14px, #000 calc(100% - 14px), transparent);
}
.tab { position: relative; display: flex; flex: none; align-items: center; max-width: 220px; font-size: 13px; color: var(--ui-text-dimmed); transition: color .15s ease-out; }
.tab:hover { color: var(--ui-text-muted); }
.tab.on { color: var(--ui-text-highlighted); }
.pick { display: flex; min-width: 0; align-items: center; gap: 6px; padding: 3px 20px 3px 8px; border-radius: 6px; }
.pick:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
.x { position: absolute; right: 3px; display: grid; place-items: center; padding: 2px; border-radius: 4px; opacity: 0; transition: opacity .15s ease-out; }
.x:hover { background: var(--ui-bg-elevated); color: var(--ui-text-highlighted); }
.tab:is(:hover, :focus-within) .x { opacity: 1; }
.dot { flex: none; width: 6px; height: 6px; border-radius: 50%; }
.dot.wait { background: var(--ui-warning); }
.dot.live { background: var(--ui-primary); animation: tab-live 1.6s ease-in-out infinite; }
@keyframes tab-live { 50% { opacity: .3; } }
.plus { display: grid; flex: none; place-items: center; padding: 4px; border-radius: 6px; color: var(--ui-text-dimmed); }
.plus:hover { background: var(--ui-bg-elevated); color: var(--ui-text-highlighted); }
@media (prefers-reduced-motion: reduce) { .dot.live { animation: none; } }
</style>
