<script setup lang="ts">
// A pull request, issue or merge request omp read, and the worktree a `pr_checkout` made, as a
// card (plans/W44-watching.md §3.8): its title, state, author and link, Show for a pull request
// (its tab, plans/W47); for a checkout, the worktree's path and "Open a session there".
import { openUrl } from '@tauri-apps/plugin-opener'
import { copyItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import { checkoutOf, refOf } from '~/utils/omp/refs'
import type { ToolView } from '~/utils/omp/transcript'

const props = defineProps<{ call: ToolView }>()
const report = useReport()
const session = useSessionHere()
const ws = useWorkspaces()
const tabs = useTabs()

const item = computed(() => refOf(props.call))
const destination = computed(() => item.value?.url ?? String(props.call.args.path))
const checkout = computed(() => checkoutOf(props.call))

const ICON = { pr: 'i-lucide-git-pull-request', issue: 'i-lucide-circle-dot', mr: 'i-lucide-git-merge' }
const NOUN = { pr: 'Pull request', issue: 'Issue', mr: 'Merge request' }
const STATE_COLOR: Record<string, 'success' | 'error' | 'neutral' | 'info'> = { open: 'success', opened: 'success', closed: 'error', merged: 'info' }
/** A pull request or an issue opens in its sidebar tab (plans/W47, W49 §3.3). */
const showTab = computed(() => (item.value?.kind === 'pr' || item.value?.kind === 'issue') && !!session?.caps.value.git)

function openThere(path: string): void {
  const w = session && ws.byId(session.target.workspaceId)
  if (w) tabs.openSession({ cwd: path, workspaceId: w.id, model: w.prefs.model })
}

function menu(): MenuItems {
  const url = item.value?.url
  const path = checkout.value?.worktreePath
  return [
    ...(url ? [copyItem('Copy link', url)] : []),
    ...(path ? [copyItem('Copy path', path)] : []),
  ]
}
</script>

<template>
  <div
    v-if="item"
    v-menu="menu"
    class="ref-card"
  >
    <UIcon
      :name="ICON[item.kind]"
      class="ico"
    />
    <div class="flex min-w-0 flex-1 flex-col gap-0.5">
      <span class="truncate font-medium text-highlighted">
        <span class="num text-muted">{{ item.kind === 'mr' ? '!' : '#' }}{{ item.number }}</span> {{ item.title ?? NOUN[item.kind] }}
      </span>
      <span class="flex min-w-0 items-center gap-2 text-xs text-muted">
        <UBadge
          v-if="item.state"
          :color="STATE_COLOR[item.state] ?? 'neutral'"
          variant="subtle"
          size="sm"
        >{{ item.state }}</UBadge>
        <span
          v-if="item.author"
          class="truncate"
        >{{ item.author }}</span>
        <span
          v-if="item.branch"
          class="truncate font-mono"
        >{{ item.branch }}</span>
      </span>
    </div>
    <div class="acts">
      <button
        v-if="showTab"
        type="button"
        @click="item.kind === 'issue' ? openIssue(destination) : openPull(destination)"
      >
        Show
      </button>
      <button
        v-if="item.url"
        type="button"
        :title="item.url"
        @click="openUrl(item.url).catch(report('open the page'))"
      >
        {{ showTab ? 'On GitHub' : 'Open' }}
      </button>
    </div>
  </div>
  <div
    v-else-if="checkout"
    v-menu="menu"
    class="ref-card"
  >
    <UIcon
      name="i-lucide-folder-git-2"
      class="ico"
    />
    <div class="flex min-w-0 flex-1 flex-col gap-0.5">
      <span class="truncate font-medium text-highlighted">
        {{ checkout.number ? `Pull request #${checkout.number}` : 'Pull request' }} checked out<template v-if="checkout.branch"> as <span class="font-mono">{{ checkout.branch }}</span></template>
      </span>
      <span
        class="truncate font-mono text-xs text-muted"
        :title="checkout.worktreePath"
      >{{ checkout.worktreePath }}</span>
    </div>
    <div class="acts">
      <button
        type="button"
        @click="openThere(checkout.worktreePath)"
      >
        Open a session there
      </button>
    </div>
  </div>
</template>

<style scoped>
.ref-card { display: flex; align-items: center; gap: 10px; min-width: 0; max-width: 480px; margin: 4px 0 6px; padding: 8px 12px; border: 1px solid var(--ui-border); border-radius: 10px; background: var(--ui-bg-elevated); font-size: 13px; }
.ico { flex: none; width: 18px; height: 18px; color: var(--ui-text-muted); }
.acts { display: flex; flex: none; gap: 4px; }
.acts button { padding: 2px 8px; font-size: 12px; color: var(--ui-text-muted); border-radius: 6px; background: var(--ui-bg-accented); transition: background-color .15s ease-out, color .15s ease-out; }
.acts button:hover { color: var(--ui-text-highlighted); }
.acts button:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: 2px; }
</style>
