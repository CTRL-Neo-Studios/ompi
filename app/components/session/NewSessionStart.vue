<script setup lang="ts">
// A session before its first message (QoL1 §3.4, what ⌘N opens): the project's name resolving
// out of the dot grid, what is known about the project (path, sessions, last activity, twelve
// weeks of activity), its last three conversations to continue instead, and the keys to start.
// Everything enters once, staggered, within 700 ms; nothing loops. The model and access level
// are left to the composer's row just below, which already shows them.
import type { Session } from '~/composables/useSession'
import { baseName, tilde } from '~/utils/paths'
import { revealItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import { activityByDay, conversations, folds, shortAgo } from '~/utils/sessions'

const props = defineProps<{ session: Session }>()
const tabs = useTabs()
const ws = useWorkspaces()

const cwd = computed(() => props.session.target.cwd)
const project = computed(() => ws.byId(props.session.target.workspaceId))
const name = computed(() => project.value?.name ?? (baseName(cwd.value) || cwd.value))
const sessions = computed(() => project.value?.sessions ?? [])
// Read once: the page is a moment, and a strip redrawn every minute would be motion for nothing.
const now = Date.now()
const days = computed(() => activityByDay(sessions.value, now))
const count = computed(() => sessions.value.filter(s => !folds(s)).length)
const last = computed(() => sessions.value[0]?.lastActivityMs)
const recent = computed(() => conversations(sessions.value).slice(0, 3))

function open(file: string): void {
  const target = ws.sessionByFile(file)
  if (target && project.value) tabs.openSession({ cwd: target.cwd, workspaceId: project.value.id, file })
}
const menuOf = (file: string): MenuItems => [
  [{ label: 'Open', icon: 'i-lucide-arrow-up-right', onSelect: () => open(file) }],
  [revealItem(file)],
]

// The field wakes with the page (Default and Technical).
onMounted(() => useField().pulse())
</script>

<template>
  <div class="start flex flex-1 flex-col justify-center gap-5">
    <!-- One element, so the steps' nth-child delays below still count from it. -->
    <div class="flex items-center gap-4">
      <UIcon
        name="i-mg-orbit"
        class="deco step size-11 shrink-0 text-muted"
      />
      <h1
        class="reveal min-w-0 text-3xl font-bold text-highlighted sm:text-4xl"
        :title="cwd"
      >
        {{ name }}
      </h1>
    </div>

    <NoProjectNote
      v-if="ws.isNoProject(cwd)"
      :session="session"
      class="step max-w-xl"
    />
    <p
      v-else
      class="facts step num text-xs text-muted"
    >
      <span>{{ tilde(cwd, ws.home.value) }}</span>
      <span v-if="project?.prefs.extraDirs.length">{{ project.prefs.extraDirs.length + 1 }} folders</span>
      <template v-if="count">
        <span>{{ count }} {{ count === 1 ? 'session' : 'sessions' }}</span>
        <span v-if="last">last active {{ shortAgo(last, now) }} ago</span>
      </template>
      <span v-else>first session here</span>
    </p>

    <ActivityStrip
      v-if="count && !ws.isNoProject(cwd)"
      class="micro step"
      :days="days"
      :rows="7"
      animate
    />

    <div
      v-if="recent.length"
      class="step -mx-2 flex flex-col gap-0.5"
    >
      <span class="label mb-1">Continue</span>
      <button
        v-for="n in recent"
        :key="n.meta.file"
        v-menu="() => menuOf(n.meta.file)"
        type="button"
        class="cont"
        @click="open(n.meta.file)"
      >
        <span class="min-w-0 flex-1">
          <span class="block truncate text-default">{{ n.label ?? 'Untitled' }}</span>
          <span
            v-if="n.meta.lastPrompt && n.meta.lastPrompt !== n.label"
            class="block truncate text-xs text-dimmed"
          >{{ n.meta.lastPrompt }}</span>
        </span>
        <span class="num shrink-0 text-xs text-dimmed">{{ shortAgo(n.meta.lastActivityMs, now) }}</span>
      </button>
    </div>

    <p class="hints step num text-xs text-dimmed">
      <template v-if="session.planning.value">
        Plan mode is on. Describe what to plan.
      </template>
      <template v-else>
        <span><UKbd value="enter" /> send</span>
        <span><UKbd value="/" /> commands</span>
        <span v-if="session.caps.value.files"><UKbd value="@" /> files</span>
        <span v-if="session.caps.value.plan"><UKbd
          v-for="k in kbds('plan')"
          :key="k"
          :value="k"
        /> plan mode</span>
      </template>
    </p>
  </div>
</template>

<style scoped>
.facts, .hints { display: flex; flex-wrap: wrap; gap: 4px 14px; }
.hints > span { display: inline-flex; align-items: center; gap: 4px; }
.label { padding: 0 8px; font-size: 12px; color: var(--ui-text-dimmed); }
.cont { display: flex; align-items: center; gap: 12px; max-width: 34rem; padding: 6px 8px; font-size: 14px; text-align: left; border-radius: 7px; transition: background-color .15s ease-out; }
.cont:hover { background: var(--ui-bg-elevated); }
.cont:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }

/* The name resolves out of the dot grid: a mask of dots that grow until they close into solid. */
@property --dot { syntax: '<length>'; inherits: false; initial-value: 6px; }
.reveal {
  -webkit-mask-image: radial-gradient(circle, #000 var(--dot), transparent calc(var(--dot) + .5px));
  mask-image: radial-gradient(circle, #000 var(--dot), transparent calc(var(--dot) + .5px));
  -webkit-mask-size: 6px 6px;
  mask-size: 6px 6px;
  animation: dots-close .45s var(--ease-out) both;
}
@keyframes dots-close { from { --dot: .6px; opacity: .4; } }
/* Then the rest, one after another. */
.step { animation: step-in .26s var(--ease-out) backwards; }
.facts { animation-delay: .18s; }
.start > .step:nth-child(3) { animation-delay: .28s; }
.start > .step:nth-child(4) { animation-delay: .38s; }
.start > .step:nth-child(5) { animation-delay: .46s; }
@keyframes step-in { from { opacity: 0; transform: translateY(4px); } }
:root[data-preset="minimal"] .micro { display: none; }
:root[data-preset="minimal"] .reveal { -webkit-mask-image: none; mask-image: none; animation: none; }
:root[data-preset="technical"] .label { font-family: var(--font-mono); font-size: 11px; letter-spacing: .06em; text-transform: uppercase; }
@media (prefers-reduced-motion: reduce) {
  .reveal, .step { animation: none; }
}
</style>
