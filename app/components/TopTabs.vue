<script setup lang="ts">
// The open views as tabs across the window's top (plans/W58-shell.md §3.2): Home, Settings and
// sessions, in the order opened, until closed. Quiet on purpose, on the ground and without boxes,
// so they don't take the eye from the conversation; the row's ends fade into the ground. A dot
// says a session waits on the user, or is working. The row's empty part drags the window. Kept
// in place at its ends (plans/W60 §3.1): Home, Search and New session at the left, the
// notifications' bell and Settings at the right.
import LabelModal from '~/components/LabelModal.vue'
import { clearNotes, markAllRead, notes, openNote } from '~/composables/useNotifier'
import type { Note } from '~/composables/useNotifier'
import { background } from '~/utils/background'
import type { Tab } from '~/composables/useTabs'
import { copyItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import { baseName } from '~/utils/paths'
import { conversationOf, shortAgo } from '~/utils/sessions'
import { kbds } from '~/utils/shortcuts'
import type { SessionMeta } from '~/utils/omp/types'

const tabs = useTabs()
const newSessionHere = useNewSessionHere()
const ws = useWorkspaces()
const overlay = useOverlay()
const tools = useSessionTools()
const ui = useUi()
const report = useReport()()

// The bell (W60 §3.2): a dot while a line is unread; the list opens from it.
const bellOpen = ref(false)
const unreadCount = computed(() => notes.filter(n => !n.read).length)
function pick(n: Note): void {
  n.read = true
  bellOpen.value = false
  openNote(n)
}

const fileOf = (t: Tab) => (t.kind === 'session' ? tabs.sessionOf(t.id)?.sessionFile.value ?? t.target.file : undefined)

/** `project / Title`, as the panel's header says it. */
function tip(t: Tab): string {
  const title = useTabTitle(t.id)
  if (t.kind !== 'session') return title
  const target = tabs.sessionOf(t.id)?.target ?? t.target
  return `${ws.byId(target.workspaceId)?.name ?? baseName(target.cwd)} / ${title}`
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
    <div class="ends">
      <UTooltip
        text="Home"
        :kbds="kbds('home')"
        :content="{ side: 'bottom' }"
      >
        <button
          type="button"
          class="icon"
          :class="{ on: tabs.active.value?.kind === 'empty' }"
          aria-label="Home"
          @click="tabs.open({ kind: 'empty' })"
        >
          <UIcon
            name="i-lucide-house"
            class="size-4"
          />
        </button>
      </UTooltip>
      <UTooltip
        text="Search"
        :kbds="kbds('palette')"
        :content="{ side: 'bottom' }"
      >
        <button
          type="button"
          class="icon"
          aria-label="Search"
          @click="ui.paletteOpen.value = true"
        >
          <UIcon
            name="i-lucide-search"
            class="size-4"
          />
        </button>
      </UTooltip>
      <UPopover
        :open="ui.destinationOpen.value"
        :content="{ align: 'start', sideOffset: 6 }"
        @update:open="open => open ? background(newSessionHere, report) : ui.destinationOpen.value = false"
      >
        <UTooltip
          text="New session"
          :kbds="kbds('newSession')"
          :content="{ side: 'bottom' }"
        >
          <button
            type="button"
            class="icon"
            aria-label="New session"
          >
            <UIcon
              name="i-lucide-plus"
              class="size-4"
            />
          </button>
        </UTooltip>
        <template #content>
          <NewSessionPicker @close="ui.destinationOpen.value = false" />
        </template>
      </UPopover>
    </div>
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
    </div>
    <div class="ends">
      <UPopover
        v-model:open="bellOpen"
        :content="{ align: 'end', side: 'bottom', sideOffset: 6 }"
      >
        <UTooltip
          text="Notifications"
          :content="{ side: 'bottom' }"
          :disabled="bellOpen"
        >
          <button
            type="button"
            class="icon bell"
            :class="{ on: bellOpen }"
            :aria-label="unreadCount ? `Notifications, ${unreadCount} unread` : 'Notifications'"
          >
            <UIcon
              name="i-lucide-bell"
              class="size-4"
            />
            <span
              v-if="unreadCount"
              class="unread"
            />
          </button>
        </UTooltip>
        <template #content>
          <div class="notes">
            <p
              v-if="!notes.length"
              class="side-note px-3 py-3"
            >
              Nothing yet.
            </p>
            <ul
              v-else
              class="list"
            >
              <li
                v-for="n in notes"
                :key="n.id"
              >
                <button
                  type="button"
                  class="note"
                  :class="{ unread: !n.read }"
                  @click="pick(n)"
                >
                  <UIcon
                    :name="n.kind === 'needs' ? 'i-lucide-message-circle-question' : 'i-lucide-circle-check'"
                    class="mt-0.5 size-3.5 shrink-0"
                    :class="n.kind === 'needs' ? 'text-warning' : 'text-dimmed'"
                  />
                  <span class="min-w-0 flex-1">
                    <span class="block truncate">{{ n.title }}</span>
                    <span class="block truncate text-xs text-muted">{{ n.kind === 'needs' ? 'Needs your answer' : 'Finished its turn' }}</span>
                  </span>
                  <span class="num shrink-0 text-xs text-dimmed">{{ shortAgo(n.at) }}</span>
                </button>
              </li>
            </ul>
            <div
              v-if="notes.length"
              class="foot"
            >
              <UButton
                label="Mark all read"
                size="xs"
                variant="ghost"
                color="neutral"
                :disabled="!unreadCount"
                @click="markAllRead"
              />
              <UButton
                label="Clear"
                size="xs"
                variant="ghost"
                color="neutral"
                @click="clearNotes(); bellOpen = false"
              />
            </div>
          </div>
        </template>
      </UPopover>
      <UTooltip
        text="Settings"
        :kbds="kbds('settings')"
        :content="{ side: 'bottom' }"
      >
        <button
          type="button"
          class="icon"
          :class="{ on: tabs.active.value?.kind === 'settings' }"
          aria-label="Settings"
          @click="tabs.open({ kind: 'settings' })"
        >
          <UIcon
            name="i-lucide-settings"
            class="size-4"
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
/* Gathered at the centre (plans/W62 §3.1): auto margins centre them while they fit and, unlike
   `justify-content: center`, leave the first one reachable once they scroll. */
.tab:first-child { margin-inline-start: auto; }
.tab:last-child { margin-inline-end: auto; }
.tab:hover { color: var(--ui-text-muted); }
.tab.on { color: var(--ui-text-highlighted); }
/* Capsules (plans/W62 §3.1): the one shown is lit, the others only on hover. */
.pick { display: flex; min-width: 0; align-items: center; gap: 6px; padding: 5px 26px 5px 12px; border-radius: 999px; transition: background-color .15s ease-out; }
.tab:hover .pick { background: color-mix(in srgb, var(--ui-bg-elevated) 55%, transparent); }
.tab.on .pick { background: var(--ui-bg-elevated); }
.pick:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
.x { position: absolute; right: 6px; display: grid; place-items: center; padding: 2px; border-radius: 999px; opacity: 0; transition: opacity .15s ease-out; }
.x:hover { background: var(--ui-bg-elevated); color: var(--ui-text-highlighted); }
.tab:is(:hover, :focus-within) .x { opacity: 1; }
.dot { flex: none; width: 6px; height: 6px; border-radius: 50%; }
.dot.wait { background: var(--ui-warning); }
.dot.live { background: var(--ui-primary); animation: tab-live 1.6s ease-in-out infinite; }
@keyframes tab-live { 50% { opacity: .3; } }
/* The ends stay put while the tabs scroll between them, with the same room on both sides: an 8 px
   inset from the row's edge, and the tabs' 14 px fade after them. */
.ends { display: flex; flex: none; align-items: center; gap: 2px; padding-inline: 8px; }
.icon { position: relative; display: grid; place-items: center; width: 26px; height: 26px; border-radius: 6px; color: var(--ui-text-dimmed); transition: color .15s ease-out; }
.icon:hover, .icon.on { background: var(--ui-bg-elevated); color: var(--ui-text-highlighted); }
.icon:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
.bell .unread { position: absolute; top: 5px; right: 5px; width: 6px; height: 6px; border-radius: 50%; background: var(--ui-primary); }
.notes { display: flex; width: 320px; flex-direction: column; }
.notes .list { max-height: min(60vh, 420px); overflow-y: auto; padding: 4px; }
.note { display: flex; width: 100%; align-items: flex-start; gap: 8px; padding: 6px 8px; border-radius: 6px; text-align: left; font-size: 13px; color: var(--ui-text-muted); }
.note:hover { background: var(--ui-bg-elevated); }
.note.unread { color: var(--ui-text-highlighted); font-weight: 500; }
.notes .foot { display: flex; justify-content: flex-end; gap: 4px; padding: 4px; border-top: 1px solid var(--ui-border); }
@media (prefers-reduced-motion: reduce) { .dot.live { animation: none; } }
</style>
