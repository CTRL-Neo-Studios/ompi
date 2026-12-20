<script setup lang="ts">
import { openUrl } from '@tauri-apps/plugin-opener'
import type { Repo } from '~/composables/useRepo'
import { copyItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import { PULL_FILTERS, checksOf, ghTrouble, pullLine } from '~/utils/omp/repo'
import type { PullFilter, PullRow } from '~/utils/omp/repo'
import { githubRef, pullPage, repoTarget } from '~/utils/omp/pulls'
import type { PullSearch } from '~/utils/omp/pulls'

const props = defineProps<{ repo: Repo }>()
const repo = props.repo
const info = computed(() => {
  const g = repo.github.value
  return g && 'info' in g ? g.info : undefined
})
const target = computed(() => info.value && repo.root.value ? repoTarget(repo.root.value, info.value) : undefined)
const filter = ref<PullFilter>('open')
const by = ref<PullSearch>('title')
const fields = [{ value: 'title', label: 'Title' }, { value: 'author', label: 'Author' }, { value: 'head', label: 'Branch' }]
const input = ref('')
const term = ref('')
const direct = computed(() => githubRef(input.value))
const invalid = computed(() => !direct.value && /^(?:#|\w+:\/\/)/.test(input.value.trim()))
const rows = shallowRef<PullRow[]>([])
const cursor = ref<string>()
const error = ref('')
const loading = ref(false)
let request = 0
async function load(more = false, refresh = false) {
  const id = ++request
  const to = target.value
  if (!refresh && !more) {
    rows.value = []
    cursor.value = undefined
  }
  error.value = ''
  loading.value = !!to
  if (!to) return
  try {
    // Keep the list mounted through a refresh, including pages the user scrolled to.
    const limit = refresh ? rows.value.length : 0
    const merged = new Map<number, PullRow>()
    if (more) for (const row of rows.value) merged.set(row.number, row)
    let after = more ? cursor.value : undefined
    do {
      const page = await pullPage(repo.run, to, filter.value, by.value, term.value, after)
      if (id !== request) return
      for (const row of page.rows) merged.set(row.number, row)
      after = page.cursor
    } while (after && merged.size < limit)
    rows.value = [...merged.values()]
    cursor.value = after
  }
  catch (e) {
    if (id === request) error.value = ghTrouble(e)
  }
  finally {
    if (id === request) loading.value = false
  }
}
watch([filter, by, term], () => void load())
watch(target, (next, old) => void load(false, !!old && next?.slug === old.slug), { immediate: true })
watch(() => repo.busy.value, busy => !busy && void load(false, true))
function submit() {
  if (direct.value) return openPull(input.value, target.value)
  if (invalid.value) return
  if (term.value === input.value.trim()) void load()
  else term.value = input.value.trim()
}
watch(input, (value) => {
  if (!value) term.value = ''
})
const DOT = { fail: 'bg-error', pending: 'bg-warning', pass: 'bg-success' }
function checksDot(p: PullRow): keyof typeof DOT | undefined {
  const first = checksOf(p.statusCheckRollup)[0]
  return first && first.state !== 'skip' ? first.state : undefined
}
function menuOf(p: PullRow): MenuItems {
  const url = `${info.value!.url}/pull/${p.number}`
  return [{ label: 'Open on GitHub', icon: 'i-lucide-external-link', onSelect: () => openUrl(url) }, copyItem('Copy link', url)]
}
</script>

<template>
  <div class="flex min-w-0 flex-col gap-2.5">
    <UButton
      label="New pull request…"
      icon="i-lucide-git-pull-request-create"
      size="xs"
      variant="soft"
      class="self-start"
      @click="openPull('new', target)"
    />
    <form
      class="flex flex-wrap items-center gap-1"
      @submit.prevent="submit"
    >
      <USelect
        v-model="by"
        :items="fields"
        aria-label="Search by"
        size="xs"
        color="neutral"
      />
      <UInput
        v-model="input"
        aria-label="Find a pull request"
        placeholder="Search, # or URL"
        size="xs"
        class="min-w-24 flex-1"
        type="search"
      />
      <UButton
        type="submit"
        size="xs"
        color="neutral"
        variant="ghost"
        :icon="direct ? 'i-lucide-arrow-right' : 'i-lucide-search'"
        :aria-label="direct ? 'Open pull request' : 'Search pull requests'"
        :disabled="invalid || (!direct && !target)"
      />
    </form>
    <p
      v-if="invalid"
      class="text-xs text-error"
    >
      Enter # followed by a number or a GitHub pull request URL.
    </p>
    <p
      v-else-if="direct"
      class="side-note truncate"
    >
      Open {{ direct.repo?.slug ?? target?.slug }} #{{ direct.number }}
    </p>
    <div
      v-if="repo.github.value && 'trouble' in repo.github.value"
      class="space-y-2"
    >
      <p class="side-note">
        {{ repo.github.value.trouble }}
      </p>
      <UButton
        label="Try again"
        size="xs"
        variant="outline"
        @click="repo.loadGithub()"
      />
    </div>
    <USkeleton
      v-else-if="!info"
      class="h-24 w-full"
    />
    <template v-else>
      <p
        class="side-note truncate"
        :title="info.url"
      >
        {{ info.nameWithOwner }}
      </p>
      <UTabs
        v-model="filter"
        :items="PULL_FILTERS"
        :content="false"
        variant="link"
        size="xs"
        class="min-w-0"
      />
      <p
        v-if="error"
        class="text-xs text-error"
      >
        {{ error }}
      </p>
      <USkeleton
        v-else-if="loading && !rows.length"
        class="h-24 w-full"
      />
      <p
        v-else-if="!rows.length"
        class="side-note"
      >
        {{ !term && filter === 'open' ? 'No open pull requests.' : 'Nothing matches.' }}
      </p>
      <div
        v-if="rows.length"
        class="flex flex-col"
      >
        <button
          v-for="p in rows"
          :key="p.number"
          v-menu="() => menuOf(p)"
          type="button"
          class="-mx-2 flex min-w-0 flex-col items-start rounded-md px-2 py-1 text-left text-sm hover:bg-elevated"
          @click="openPull(p.number, target)"
        >
          <span class="w-full truncate"><span class="num text-muted">#{{ p.number }}</span> {{ p.title }}</span>
          <span class="flex w-full items-center gap-1.5 text-xs text-dimmed">
            <span
              v-if="checksDot(p)"
              class="size-1.5 shrink-0 rounded-full"
              :class="DOT[checksDot(p)!]"
              aria-hidden="true"
            />
            <span class="truncate">{{ pullLine(p) }}</span>
          </span>
        </button>
      </div>
      <UButton
        v-if="cursor"
        label="Show more"
        variant="ghost"
        size="xs"
        :loading="loading"
        @click="load(true)"
      />
      <p
        v-if="term || filter === 'mine' || filter === 'review'"
        class="side-note"
      >
        GitHub search returns up to 1,000 matches.
      </p>
    </template>
  </div>
</template>
