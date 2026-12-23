<script setup lang="ts">
// The open views as tabs across the window's top (plans/W58-shell.md §3.2): Home, Settings and
// sessions, in the order opened, until closed. Quiet on purpose, on the ground and without boxes,
// so they don't take the eye from the conversation. The row's empty part drags the window. Kept
// in place at its ends (plans/W60 §3.1): Home, Search and New session at the left, the
// notifications' bell and Settings at the right.
import LabelModal from '~/components/LabelModal.vue'
import { clearNotes, markAllRead, notes, openNote, unread } from '~/composables/useNotifier'
import { sessionSignal } from '~/utils/notify'
import { TAB_KINDS } from '~/composables/useTabs'
import type { Note } from '~/composables/useNotifier'
import { background } from '~/utils/background'
import type { Tab } from '~/composables/useTabs'
import { copyItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import { conversationOf, shortAgo } from '~/utils/sessions'
import { kbds } from '~/utils/shortcuts'
import type { SessionMeta } from '~/utils/omp/types'

const tabs = useTabs()
const { settings } = useSettings()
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

const entries = computed(() => tabs.tabs.value.map((t) => {
  const title = TAB_KINDS[t.kind].title(t, tabs.sessionOf(t.id))
  const file = fileOf(t)
  const signal = t.kind === 'session'
    ? sessionSignal(tabs.statusOf(t.id), file ? tabs.liveStatus(file) : undefined, !!file && unread.has(file))
    : undefined
  return { t, title, signal }
}))

// Only spend the empty status slot on project identity when titles collide across projects.
const ambiguous = computed(() => {
  const owners = new Map<string, string>()
  const titles = new Set<string>()
  for (const { t, title } of entries.value) {
    if (t.kind !== 'session') continue
    const id = t.target.workspaceId
    if (owners.has(title) && owners.get(title) !== id) titles.add(title)
    owners.set(title, id)
  }
  return titles
})

// Wait until keyboard focus has scrolled into view, or the tooltip would dismiss on that scroll.
const requested = ref<string>()
const preview = ref<string>()
watch(requested, (id, _, cleanup) => {
  preview.value = undefined
  if (!id) return
  const timer = setTimeout(() => (preview.value = id), 320)
  cleanup(() => clearTimeout(timer))
})
function showPreview(id: string, open: boolean) {
  if (open) requested.value = id
  else if (requested.value === id) requested.value = undefined
}
// Escape must not also stop the turn or dismiss a request in the focused composer.
useEventListener(window, 'keydown', (e) => {
  if (e.key !== 'Escape' || !requested.value) return
  requested.value = undefined
  if (!preview.value) return
  e.preventDefault()
  e.stopPropagation()
}, { capture: true })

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
      : t.kind === 'session' ? [[tools.duplicateItem()]] : []),
  ]
}

const row = useTemplateRef<HTMLElement>('row')
function reveal() {
  row.value?.querySelector('.tab.on')?.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'instant' })
}
useResizeObserver(row, reveal)

// A keyboard close removes the focused control. Keep the next keystroke in the strip.
watch(tabs.tabs, (list) => {
  const focused = row.value?.querySelector<HTMLElement>('.tab:focus-within')?.dataset.tab
  if (focused && document.activeElement?.matches(':focus-visible') && !list.some(t => t.id === focused)) {
    nextTick(() => row.value?.querySelector<HTMLElement>('.tab.on .pick')?.focus())
  }
})

// Animate the destination's fill only. Layout changes and closing a tab never move a title by script.
watch([tabs.activeId, () => tabs.tabs.value.length], ([id, count], [previous, before]) => {
  requested.value = undefined
  // Digitization resolves at the destination. No travelling fill or geometry reads.
  if (!previous || id === previous || before !== count || settings.value.appearance.layout === 'digitization' || matchMedia('(prefers-reduced-motion: reduce)').matches) return reveal()
  const strip = row.value
  const fill = strip?.querySelector<HTMLElement>('.fill')
  const old = strip?.querySelector(`[data-tab="${CSS.escape(previous)}"]`)
  if (!strip || !fill || !old) return reveal()
  const a = old.getBoundingClientRect()
  const b = fill.getBoundingClientRect()
  const bounds = strip.getBoundingClientRect()
  const visible = (r: DOMRect) => r.left >= bounds.left + 13 && r.right <= bounds.right - 13
  if (visible(a) && visible(b) && Math.abs(a.left - b.left) < 440) {
    fill.animate([{ transform: `translateX(${a.left - b.left}px) scaleX(${a.width / b.width})` }, { transform: 'none' }],
      { duration: 220, easing: 'cubic-bezier(.22, 1, .36, 1)' })
  }
  else {
    reveal()
    fill.animate({ opacity: [0, 1] }, 150)
  }
}, { flush: 'post' })

// Arrow keys preview without switching or disturbing the current draft. Enter/Space activates.
function navigate(e: KeyboardEvent) {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
  const strip = row.value
  if (!strip || !(e.target instanceof HTMLElement) || e.target.role !== 'tab') return
  const current = e.target.parentElement!
  const next = e.key === 'ArrowRight'
    ? current.nextElementSibling ?? strip.firstElementChild
    : e.key === 'ArrowLeft'
      ? current.previousElementSibling ?? strip.lastElementChild
      : e.key === 'Home' ? strip.firstElementChild : e.key === 'End' ? strip.lastElementChild : undefined
  if (!next) return
  e.preventDefault()
  next.querySelector<HTMLElement>('.pick')?.focus()
}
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
      @keydown="navigate"
    >
      <div
        v-for="{ t, title, signal } in entries"
        :key="t.id"
        v-menu="() => menu(t)"
        class="tab"
        :class="{ on: t.id === tabs.activeId.value }"
        :data-tab="t.id"
      >
        <span
          v-if="t.id === tabs.activeId.value"
          aria-hidden="true"
          class="fill"
        />
        <UTooltip
          :open="preview === t.id"
          :delay-duration="0"
          disable-hoverable-content
          ignore-non-keyboard-focus
          :content="{ side: 'bottom', sideOffset: 7 }"
          :ui="t.kind === 'session' ? { content: 'h-auto w-72 max-w-[calc(100vw-1rem)] rounded-xl p-3 shadow-lg motion-reduce:animate-none!' } : undefined"
          @update:open="showPreview(t.id, $event)"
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
              v-if="t.kind === 'session'"
              class="slot"
            >
              <SessionMark
                v-if="signal"
                :signal="signal"
              />
              <ProjectMark
                v-else-if="ambiguous.has(title) && ws.byId(t.target.workspaceId)"
                :project="ws.byId(t.target.workspaceId)!"
                class="size-3.5! rounded-sm! text-[10px]! opacity-75"
              />
            </span>
            <span class="min-w-0 truncate">{{ title }}</span>
          </button>
          <template #content>
            <TabPreview
              v-if="t.kind === 'session'"
              :tab="t"
              :title="title"
              :signal="signal"
            />
            <template v-else>
              {{ title }}
            </template>
          </template>
        </UTooltip>
        <button
          type="button"
          class="x"
          :aria-label="`Close ${title}`"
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
      <UTooltip
        :text="ui.focus.value ? 'Leave focus mode' : 'Focus mode'"
        :kbds="kbds('focus')"
        :content="{ side: 'bottom' }"
      >
        <button
          type="button"
          class="icon"
          :class="{ on: focusing }"
          :disabled="tabs.active.value?.kind !== 'session'"
          aria-label="Focus mode"
          :aria-pressed="focusing"
          @click="ui.focus.value = !ui.focus.value"
        >
          <UIcon
            name="i-lucide-focus"
            class="size-4"
          />
        </button>
      </UTooltip>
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
.tab { position: relative; display: flex; flex: none; align-items: center; max-width: min(220px, 100%); font-size: 13px; color: var(--ui-text-muted); transition: color .15s ease-out; }
.tab:has(.slot) { flex-shrink: 1; min-width: min(clamp(138px, 15vw, 176px), 100%); }
/* Gathered at the centre (plans/W62 §3.1): auto margins centre them while they fit and, unlike
   `justify-content: center`, leave the first one reachable once they scroll. */
.tab:first-child { margin-inline-start: auto; }
.tab:last-child { margin-inline-end: auto; }
.tab:hover, .tab.on { color: var(--ui-text-highlighted); }
.fill {
  position: absolute;
  z-index: -1;
  inset: 0;
  border-radius: 999px;
  pointer-events: none;
  transform-origin: left center;
  background: radial-gradient(ellipse 70% 140% at 33% 115%, color-mix(in srgb, var(--ui-primary) 14%, transparent), transparent), var(--ui-bg-elevated);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ui-primary) 9%, transparent);
}
.pick { position: relative; display: flex; flex: 1; min-width: 0; justify-content: center; align-items: center; gap: 5px; padding: 5px 25px 5px 10px; border-radius: 999px; transition: background-color .15s ease-out; }
.slot { display: grid; width: 14px; flex: none; place-items: center; }
.tab:not(.on):hover .pick { background: color-mix(in srgb, var(--ui-bg-elevated) 55%, transparent); }
.pick:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
.x { position: absolute; right: 3px; display: grid; place-items: center; padding: 5px; border-radius: 999px; opacity: 0; transition: opacity .15s ease-out; }
.x:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; transition: none; }
.x:hover { background: var(--ui-bg-elevated); color: var(--ui-text-highlighted); }
.tab:is(:hover, :focus-within) .x { opacity: 1; }
/* The ends stay put while the tabs scroll between them, with the same room on both sides: an 8 px
   inset from the row's edge, and the tabs' 14 px fade after them. */
.ends { display: flex; flex: none; align-items: center; gap: 2px; padding-inline: 8px; }
.icon { position: relative; display: grid; place-items: center; width: 26px; height: 26px; border-radius: 6px; color: var(--ui-text-dimmed); transition: color .15s ease-out; }
.icon:disabled { opacity: .4; pointer-events: none; }
.icon:hover, .icon.on { background: var(--ui-bg-elevated); color: var(--ui-text-highlighted); }
.icon:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
.bell .unread { position: absolute; top: 5px; right: 5px; width: 6px; height: 6px; border-radius: 50%; background: var(--ui-primary); }
.notes { display: flex; width: 320px; flex-direction: column; }
.notes .list { max-height: min(60vh, 420px); overflow-y: auto; padding: 4px; }
.note { display: flex; width: 100%; align-items: flex-start; gap: 8px; padding: 6px 8px; border-radius: 6px; text-align: left; font-size: 13px; color: var(--ui-text-muted); }
.note:hover { background: var(--ui-bg-elevated); }
.note.unread { color: var(--ui-text-highlighted); font-weight: 500; }
.notes .foot { display: flex; justify-content: flex-end; gap: 4px; padding: 4px; border-top: 1px solid var(--ui-border); }
@media (prefers-reduced-motion: reduce) { .tab, .pick, .x { transition: none; } }
</style>
