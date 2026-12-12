<script setup lang="ts">
// The Git view's Pull requests part (plans/W33-git-window.md §3.1 "Pull requests", §3.2): Open,
// Mine, To review, All, then the requests, two lines each. A request chosen, or New pull
// request…, opens in the list's place with a line leading back; the list keeps its state.
import { z } from 'zod'
import { openUrl } from '@tauri-apps/plugin-opener'
import type { Repo } from '~/composables/useRepo'
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import { copyItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import { PULL_FILTERS, PullRow, checksOf, draftPull, onRemote, pullLine, pullListArgs, remoteOf } from '~/utils/omp/repo'
import type { PullFilter } from '~/utils/omp/repo'

const props = defineProps<{ session: Session, repo: Repo }>()

const info = computed(() => {
  const g = props.repo.github.value
  return g && 'info' in g ? g.info : undefined
})
onMounted(() => {
  if (!props.repo.github.value) void props.repo.loadGithub()
})

const filter = ref<PullFilter>('open')
const rows = shallowRef<PullRow[]>()
const error = ref('')
const loading = ref(false)
async function load(): Promise<void> {
  if (!info.value) return
  loading.value = true
  try {
    rows.value = z.array(PullRow).parse(JSON.parse(await props.repo.run.gh(pullListArgs(filter.value))))
    error.value = ''
  }
  catch (e) {
    error.value = errorText(e)
  }
  finally {
    loading.value = false
  }
}
watch([filter, info], () => void load(), { immediate: true })
// What was done in a request (merged, closed) shows in the list on the way back.
watch(() => props.repo.pull.value, n => n === undefined && void load())
// The view's refresh reads GitHub again too.
watch(() => props.repo.tick.value, () => void load())

const DOT = { fail: 'bg-error', pending: 'bg-warning', pass: 'bg-success' }
function checksDot(p: PullRow): keyof typeof DOT | undefined {
  const c = checksOf(p.statusCheckRollup)
  if (!c.length) return undefined
  return c.some(x => x.state === 'fail') ? 'fail' : c.some(x => x.state === 'pending') ? 'pending' : 'pass'
}
const linkOf = (n: number) => `${info.value!.url}/pull/${n}`
const menuOf = (p: PullRow): MenuItems => [
  { label: 'Open on GitHub', icon: 'i-lucide-external-link', onSelect: () => openUrl(linkOf(p.number)) },
  copyItem('Copy link', linkOf(p.number)),
]

// New pull request… (§3.1): from the current branch, when it has no open request.
const cur = computed(() => props.repo.cur.value)
const canCreate = computed(() => !!cur.value && !!info.value?.defaultBranchRef && cur.value.name !== info.value.defaultBranchRef.name && props.repo.branchPull.value?.state !== 'OPEN')
const needsPush = computed(() => !!cur.value && (!cur.value.upstream || cur.value.gone || cur.value.ahead > 0))
const creating = ref(false)
const remote = ref('origin')
const form = reactive({ base: '', title: '', body: '', draft: false })
const bases = computed(() => props.repo.refs.value.branches.filter(b => b.kind === 'remote' && remoteOf(b) === remote.value).map(onRemote))
async function startNew(): Promise<void> {
  const branch = cur.value!.name
  remote.value = await props.repo.remote().catch(() => undefined) ?? 'origin'
  form.base = info.value!.defaultBranchRef!.name
  // `%x1e` ends each commit, `%x00` parts subject from body: bodies hold newlines.
  const out = await props.repo.run.git(['log', '--reverse', '--format=%s%x00%b%x1e', `${remote.value}/${form.base}..HEAD`]).catch(() => '')
  const commits = out.split('\x1e').map(s => s.replace(/^\n/, '')).filter(Boolean).map((s) => {
    const [subject = '', body = ''] = s.split('\0')
    return { subject, body: body.trim() }
  })
  Object.assign(form, draftPull(branch, commits), { draft: false })
  creating.value = true
}
async function create(): Promise<void> {
  const b = cur.value?.name
  if (!b || !form.title.trim()) return
  if (needsPush.value && !(await props.repo.act(`publish ${b}`, () => props.repo.run.git(['push', '-u', remote.value, b]), { live: `Publishing ${b}` }))) return
  let url = ''
  const args = ['pr', 'create', '--base', form.base, '--head', b, '--title', form.title.trim(), '--body', form.body.trim(), ...(form.draft ? ['--draft'] : [])]
  const ok = await props.repo.act(`open a pull request for ${b}`, async () => {
    url = (await props.repo.run.gh(args)).trim().split('\n').at(-1) ?? ''
  })
  if (!ok) return
  creating.value = false
  await Promise.all([load(), props.repo.loadBranchPull()])
  const n = Number(url.split('/').at(-1))
  if (n) props.repo.openPull(n)
}
</script>

<template>
  <div class="flex flex-col gap-3">
    <p
      v-if="repo.github.value && 'trouble' in repo.github.value"
      class="side-note"
    >
      {{ repo.github.value.trouble }}
    </p>
    <USkeleton
      v-else-if="!info"
      class="h-24 w-full"
    />
    <GitPull
      v-else-if="repo.pull.value !== undefined"
      :key="repo.pull.value"
      :session="session"
      :repo="repo"
      :number="repo.pull.value"
    />
    <form
      v-else-if="creating && cur"
      class="flex flex-col gap-2"
      @submit.prevent="create"
    >
      <UButton
        label="Pull requests"
        icon="i-lucide-chevron-left"
        size="xs"
        variant="link"
        color="neutral"
        class="-ms-1.5 self-start"
        @click="creating = false"
      />
      <p class="text-sm text-highlighted">
        New pull request from {{ cur.name }}
      </p>
      <label class="flex items-center gap-2 text-xs text-muted">
        Into
        <USelect
          v-model="form.base"
          :items="bases.includes(form.base) ? bases : [form.base, ...bases]"
          size="sm"
          class="min-w-0 flex-1"
          aria-label="The branch it merges into"
        />
      </label>
      <UInput
        v-model="form.title"
        placeholder="Title"
        aria-label="Title"
        size="sm"
        autofocus
      />
      <UTextarea
        v-model="form.body"
        placeholder="Description"
        aria-label="Description"
        size="sm"
        :rows="6"
        autoresize
        :maxrows="16"
      />
      <USwitch
        v-model="form.draft"
        label="Draft"
        size="xs"
      />
      <p
        v-if="needsPush"
        class="side-note"
      >
        {{ cur.upstream && !cur.gone ? `${cur.name} has commits GitHub doesn't: it is pushed first.` : `${cur.name} isn't on GitHub yet: it is pushed to ${remote} first.` }}
      </p>
      <UButton
        type="submit"
        :label="needsPush ? 'Push and create' : 'Create'"
        size="xs"
        class="self-end"
        :loading="repo.busy.value"
        :disabled="!form.title.trim() || repo.busy.value"
      />
    </form>
    <template v-else>
      <UTabs
        v-model="filter"
        :items="PULL_FILTERS"
        :content="false"
        variant="link"
        size="xs"
        class="min-w-0"
      />
      <UButton
        v-if="canCreate"
        label="New pull request…"
        icon="i-lucide-git-pull-request-create"
        size="xs"
        variant="ghost"
        color="neutral"
        class="-ms-2 self-start"
        @click="startNew"
      />
      <p
        v-if="error"
        class="text-xs text-error"
      >
        {{ error }}
      </p>
      <USkeleton
        v-else-if="!rows"
        class="h-24 w-full"
      />
      <p
        v-else-if="!rows.length"
        class="side-note"
      >
        {{ filter === 'open' ? 'No open pull requests.' : 'Nothing matches.' }}
      </p>
      <div
        v-else
        class="flex flex-col"
      >
        <div
          v-for="p in rows"
          :key="p.number"
          v-menu="() => menuOf(p)"
          class="row"
        >
          <button
            type="button"
            class="pick flex-col items-start! gap-0!"
            @click="repo.openPull(p.number)"
          >
            <span class="w-full truncate"><span class="num text-muted">#{{ p.number }}</span> {{ p.title }}</span>
            <span class="flex w-full items-center gap-1.5 text-xs text-dimmed">
              <span
                v-if="checksDot(p)"
                class="dot"
                :class="DOT[checksDot(p)!]"
                :title="`Checks ${checksDot(p) === 'fail' ? 'failing' : checksDot(p) === 'pending' ? 'running' : 'passing'}`"
              />
              <span class="truncate">{{ pullLine(p) }}</span>
            </span>
          </button>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.row { display: flex; align-items: center; margin: 0 -8px; border-radius: 6px; font-size: 13px; color: var(--ui-text); }
.row:hover { background: var(--ui-bg-elevated); }
.pick { display: flex; flex: 1; min-width: 0; align-items: center; gap: 8px; padding: 2px 8px; text-align: left; }
.dot { flex: none; width: 6px; height: 6px; border-radius: 50%; }
</style>
