<script setup lang="ts">
// The Git view's Pull requests part (plans/W33-git-window.md §3.1, plans/W47-pull-requests.md
// §3.1): Open, Mine, To review, All, then the requests, two lines each. A request chosen, or New
// pull request…, opens in a sidebar tab of its own; the list stays as it is.
import { z } from 'zod'
import { openUrl } from '@tauri-apps/plugin-opener'
import type { Repo } from '~/composables/useRepo'
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import { copyItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import { PULL_FILTERS, PullRow, checksOf, pullLine, pullListArgs } from '~/utils/omp/repo'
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
// The view's refresh reads GitHub again too, and so does an action ending (in a request's tab:
// merged, closed, renamed).
watch(() => props.repo.tick.value, () => void load())
watch(() => props.repo.busy.value, busy => !busy && void load())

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

// New pull request… (§3.3): from the current branch, when it has no open request.
const cur = computed(() => props.repo.cur.value)
const canCreate = computed(() => !!cur.value && !!info.value?.defaultBranchRef && cur.value.name !== info.value.defaultBranchRef.name && props.repo.branchPull.value?.state !== 'OPEN')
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
        @click="openPull('new')"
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
