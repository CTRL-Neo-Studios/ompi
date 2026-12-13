<script setup lang="ts">
// A link a sent message carries, in its place in the bubble (plans/W42-composer.md §3.1): a pull
// request, an issue, a branch, a commit, a chat, an MCP resource, an SSH host, a model or a
// secret's name, as omp's mentions write them. A pull request opens in the Git view, a chat opens
// that conversation; the menu copies the link.
import type { LinkPiece } from '~/utils/omp/mention-kinds'
import { NO_PROJECT } from '~/composables/useWorkspaces'
import { copyItem, vMenu } from '~/utils/menus'

const props = defineProps<{ piece: LinkPiece }>()
const ws = useWorkspaces()
const tabs = useTabs()

const chat = computed(() => {
  const id = /^session:\/\/(.+)$/.exec(props.piece.link)?.[1]
  return id ? ws.sessions.value.find(s => s.id === id) : undefined
})
const label = computed(() => (chat.value ? chat.value.title || chat.value.lastPrompt || props.piece.label : props.piece.label))
const pull = computed(() => /^pr:\/\/(\d+)$/.exec(props.piece.link)?.[1])
const issue = computed(() => /^issue:\/\/(\d+)$/.exec(props.piece.link)?.[1])
const opens = computed(() => !!pull.value || !!issue.value || !!chat.value)

function go(): void {
  if (pull.value) return openPull(Number(pull.value))
  if (issue.value) return openIssue(Number(issue.value))
  const s = chat.value
  if (!s) return
  const w = ws.byPath(s.cwd)
  tabs.openSession({ cwd: s.cwd, workspaceId: w?.id ?? NO_PROJECT, file: s.file, extraDirs: w?.prefs.extraDirs })
}
</script>

<template>
  <component
    :is="opens ? 'button' : 'span'"
    v-menu="() => [[copyItem('Copy link', piece.link)]]"
    :type="opens ? 'button' : undefined"
    class="link"
    :class="{ opens }"
    :title="piece.link"
    @click="opens && go()"
  >
    <UIcon
      :name="piece.icon"
      class="icon"
    />{{ label }}
  </component>
</template>

<style scoped>
.link { display: inline-flex; align-items: baseline; gap: 4px; max-width: 100%; padding: 0 6px; border-radius: 6px; background: var(--ui-bg-accented); font-size: .88em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; vertical-align: baseline; }
.link.opens:hover { color: var(--ui-text-highlighted); text-decoration: underline; }
.icon { flex: none; align-self: center; width: 1em; height: 1em; color: var(--ui-text-dimmed); }
</style>
