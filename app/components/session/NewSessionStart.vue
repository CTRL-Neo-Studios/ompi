<script setup lang="ts">
import type { Session } from '~/composables/useSession'
import { NO_PROJECT } from '~/composables/useWorkspaces'
import { revealItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import { conversations, shortAgo } from '~/utils/sessions'
import type { SessionMeta } from '~/utils/omp/types'

const props = defineProps<{ session: Session }>()
const tabs = useTabs()
const ws = useWorkspaces()
const project = computed(() => ws.byId(props.session.target.workspaceId))
const recent = computed(() => {
  const w = project.value
  if (!w || w.id === NO_PROJECT) return []
  const threads = conversations(w.sessions)
  // The sidebar puts pins first; here only recency matters.
  if (threads[0]?.pinned) threads.sort((a, b) => b.latestMs - a.latestMs)
  const rows = threads.filter(n => n.meta.file !== props.session.sessionFile.value).slice(0, 3)
  return rows.map(({ meta, label }) => ({
    meta,
    title: label || meta.lastPrompt || 'Untitled',
    excerpt: label && label !== meta.lastPrompt && rows.some(n => n.meta !== meta && n.label === label) ? meta.lastPrompt : undefined,
  }))
})

function open({ cwd, file }: SessionMeta): void {
  tabs.openSession({ cwd, workspaceId: props.session.target.workspaceId, file })
}
const menuOf = (meta: SessionMeta): MenuItems => [
  [{ label: 'Open', icon: 'i-lucide-arrow-up-right', onSelect: () => open(meta) }],
  [revealItem(meta.file)],
]
</script>

<template>
  <div class="start-extra">
    <p
      v-if="session.target.workspaceId === NO_PROJECT"
      class="px-2 text-center text-[13px] leading-5 text-muted"
    >
      This conversation starts in its own empty folder, with Ask first access and memory off.
    </p>
    <Transition
      v-else
      name="recent"
    >
      <section v-if="!session.drafting.value && !session.submitting.value && recent.length">
        <h2 class="mb-1 truncate px-2.5 text-xs font-medium text-muted">
          Continue in {{ project?.name }}
        </h2>
        <button
          v-for="row in recent"
          :key="row.meta.file"
          v-menu="() => menuOf(row.meta)"
          type="button"
          class="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-elevated motion-safe:transition-colors"
          @click="open(row.meta)"
        >
          <span class="min-w-0 flex-1 truncate">{{ row.title }}<span
            v-if="row.excerpt"
            class="text-muted"
          > · {{ row.excerpt }}</span></span>
          <span class="num shrink-0 text-xs text-muted">{{ shortAgo(row.meta.lastActivityMs) }}</span>
        </button>
      </section>
    </Transition>
  </div>
</template>

<style scoped>
.recent-leave-active { pointer-events: none; }
@media (prefers-reduced-motion: no-preference) {
  .recent-enter-active, .recent-leave-active { transition: opacity .16s ease-out; }
  .recent-enter-from, .recent-leave-to { opacity: 0; }
}
</style>
