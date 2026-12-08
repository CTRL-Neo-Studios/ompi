<script setup lang="ts">
// The Git view (plans/W10-git.md §3.1): the repository around this session's folder, read with
// omp's own git engine through the bridge. The branch and where it stands, the staged files and
// the rest, and the chosen file's diff under them. Reference: shown when asked for, and read
// again when it opens, after a turn, when the session's changes move, and when ompi comes back
// to the front.
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import { copyItem, revealItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import { fileNote, standing } from '~/utils/omp/git'
import type { GitDiff, GitFile, GitStatus } from '~/utils/omp/git'

const props = defineProps<{ session: Session }>()
const emit = defineEmits<{ reveal: [entryId: string] }>()

const status = ref<GitStatus>()
const error = ref('')
const loading = ref(false)
const repo = computed(() => (status.value?.repo ? status.value : undefined))

/** The file shown under the lists, and from which list. */
const chosen = ref<{ path: string, staged: boolean }>()
const diff = ref<GitDiff>()
const diffError = ref('')

async function load(): Promise<void> {
  if (!props.session.caps.value.git || props.session.handle.value === undefined || loading.value) return
  loading.value = true
  try {
    status.value = await props.session.gitStatus()
    error.value = ''
    const c = chosen.value
    const still = c && (c.staged ? repo.value?.staged : repo.value?.unstaged)?.find(f => f.path === c.path)
    if (still) await show(still, c.staged)
    else chosen.value = diff.value = undefined
  }
  catch (e) {
    error.value = errorText(e)
  }
  finally {
    loading.value = false
  }
}
watch([() => props.session.settled.value, () => props.session.caps.value.git, () => props.session.changes.value], () => void load(), { immediate: true })
useEventListener(window, 'focus', () => void load())

async function show(f: GitFile, staged: boolean): Promise<void> {
  chosen.value = { path: f.path, staged }
  try {
    diff.value = await props.session.gitDiff(f, staged)
    diffError.value = ''
  }
  catch (e) {
    diff.value = undefined
    diffError.value = errorText(e)
  }
}
const pick = (f: GitFile, staged: boolean) => (chosen.value?.path === f.path && chosen.value.staged === staged ? (chosen.value = diff.value = undefined) : void show(f, staged))

/** Files this session's tools changed, by path in the repository, with the message that did. */
const mine = computed(() => {
  const root = repo.value?.root
  const out = new Map<string, string>()
  if (root) for (const c of props.session.changes.value) if (c.path.startsWith(`${root}/`)) out.set(c.path.slice(root.length + 1), c.entryId)
  return out
})
const absolute = (f: GitFile) => `${repo.value!.root}/${f.path}`
const menuOf = (f: GitFile): MenuItems => [
  ...(mine.value.has(f.path) ? [[{ label: 'Show the change', icon: 'i-lucide-message-square', onSelect: () => emit('reveal', mine.value.get(f.path)!) }]] : []),
  [...(f.kind === 'deleted' ? [] : [revealItem(absolute(f))]), copyItem('Copy path', f.path)],
]
const name = (p: string) => p.slice(p.lastIndexOf('/') + 1)
const dir = (p: string) => p.slice(0, p.lastIndexOf('/') + 1)
const sections = computed(() => (repo.value
  ? [
      { title: 'Staged', staged: true, files: repo.value.staged },
      { title: 'Changes', staged: false, files: repo.value.unstaged },
    ].filter(s => s.files.length)
  : []))
</script>

<template>
  <div class="side-pane">
    <p
      v-if="!session.caps.value.git"
      class="side-note"
    >
      This omp version doesn't let ompi read the repository.
    </p>
    <p
      v-else-if="error"
      class="text-xs text-error"
    >
      {{ error }}
    </p>
    <p
      v-else-if="status && !status.repo"
      class="side-note"
    >
      This folder isn't in a git repository.
    </p>
    <template v-else-if="repo">
      <div class="flex flex-col gap-0.5">
        <div class="kv">
          <UIcon
            name="i-lucide-git-branch"
            class="size-3.5 shrink-0 text-dimmed"
          />
          <span class="truncate font-medium text-highlighted">{{ repo.branch ?? 'no branch' }}</span>
          <span class="num ms-auto shrink-0">{{ repo.unstaged.length }} changed · {{ repo.staged.length }} staged</span>
          <UButton
            icon="i-lucide-refresh-cw"
            size="xs"
            variant="ghost"
            class="-me-1"
            aria-label="Read the repository again"
            :loading="loading"
            @click="load"
          />
        </div>
        <p
          v-if="standing(repo)"
          class="side-note"
        >
          {{ standing(repo) }}
        </p>
        <p
          v-if="repo.worktreeOf"
          class="side-note truncate"
          :title="repo.worktreeOf"
        >
          A worktree of {{ name(repo.worktreeOf) }}
        </p>
      </div>

      <p
        v-if="!sections.length"
        class="side-note"
      >
        Nothing to commit: the working tree matches the last commit.
      </p>
      <section
        v-for="s in sections"
        :key="s.title"
      >
        <div class="side-sec">
          {{ s.title }} <span class="num">· {{ s.files.length }}</span>
        </div>
        <div class="flex flex-col">
          <button
            v-for="f in s.files"
            :key="f.path"
            v-menu="() => menuOf(f)"
            type="button"
            class="row"
            :class="{ on: chosen?.path === f.path && chosen.staged === s.staged }"
            :title="f.path"
            :aria-expanded="chosen?.path === f.path && chosen.staged === s.staged"
            @click="pick(f, s.staged)"
          >
            <span
              class="dot"
              :class="{ mine: mine.has(f.path) }"
              :title="mine.has(f.path) ? 'Changed in this session' : undefined"
            />
            <span
              class="min-w-0 flex-1 truncate"
              :class="{ 'line-through text-dimmed': f.kind === 'deleted' }"
            ><span class="text-dimmed">{{ dir(f.path) }}</span>{{ name(f.path) }}</span>
            <span
              v-if="fileNote(f)"
              class="shrink-0 text-xs"
              :class="f.kind === 'conflicted' ? 'text-warning' : 'text-muted'"
            >{{ fileNote(f) }}</span>
            <span
              v-if="f.additions || f.deletions"
              class="num shrink-0 text-xs"
            ><span class="text-success">+{{ f.additions ?? 0 }}</span> <span class="text-error">−{{ f.deletions ?? 0 }}</span></span>
          </button>
        </div>
      </section>

      <section v-if="chosen">
        <div class="side-sec flex items-center gap-1">
          <span class="truncate">{{ chosen.path }}</span>
          <span class="shrink-0">· {{ chosen.staged ? 'staged' : 'not staged' }}</span>
        </div>
        <p
          v-if="diffError"
          class="text-xs text-error"
        >
          {{ diffError }}
        </p>
        <GitDiff
          v-else-if="diff"
          :diff="diff"
        />
        <USkeleton
          v-else
          class="h-24 w-full"
        />
      </section>
    </template>
    <USkeleton
      v-else
      class="h-24 w-full"
    />
  </div>
</template>

<style scoped>
.kv { display: flex; align-items: center; gap: 6px; font-size: 13px; }
.row { display: flex; align-items: center; gap: 8px; margin: 0 -8px; padding: 2px 8px; border-radius: 6px; font-size: 13px; text-align: left; color: var(--ui-text); }
.row:hover, .row.on { background: var(--ui-bg-elevated); }
.dot { flex: none; width: 6px; height: 6px; border-radius: 50%; }
.dot.mine { background: var(--ui-primary); }
</style>
