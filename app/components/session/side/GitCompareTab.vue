<script setup lang="ts">
// What a branch and the working tree differ by, in a sidebar tab of its own (plans/W57-branch-
// dropdown.md §3.2, "Show what differs from the working tree"): the files, each opening its
// change under it, as a commit's do. Read each time the tab is shown.
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import { copyItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import type { GitDiff } from '~/utils/omp/git'
import { parseNumstat, shortRef } from '~/utils/omp/repo'
import type { CommitFile } from '~/utils/omp/repo'
import { baseName } from '~/utils/paths'

const props = defineProps<{ session: Session, gitRef: string, active: boolean }>()
const { repo } = sessionRepo(props.session)
const git = (args: string[]) => repo.run.git(args, repo.root.value)

const files = shallowRef<CommitFile[]>()
const error = ref('')
const chosen = ref<CommitFile>()
const diff = shallowRef<GitDiff>()
const diffError = ref('')

async function load(): Promise<void> {
  try {
    await repo.ready()
    files.value = parseNumstat(await git(['diff', '--numstat', '-z', '-M', props.gitRef]))
    error.value = ''
    const still = chosen.value && files.value.find(f => f.path === chosen.value!.path)
    if (still) await show(still)
    else chosen.value = diff.value = undefined
  }
  catch (e) {
    error.value = errorText(e)
  }
}
watch(() => props.active, on => on && void load(), { immediate: true })

/** Output the bridge cuts (about 900 KB) is too large to draw. */
const CUT = 900_000
async function show(f: CommitFile): Promise<void> {
  chosen.value = f
  diffError.value = ''
  try {
    const out = await git(['diff', '--no-ext-diff', '-M', props.gitRef, '--', f.path, ...(f.origPath ? [f.origPath] : [])])
    if (chosen.value?.path !== f.path) return
    diff.value = out.length >= CUT ? { kind: 'tooLarge', bytes: out.length } : /^Binary files /m.test(out) ? { kind: 'binary' } : { kind: 'text', diff: out }
  }
  catch (e) {
    if (chosen.value?.path === f.path) diffError.value = errorText(e)
  }
}
const toggle = (f: CommitFile) => (chosen.value?.path === f.path ? (chosen.value = diff.value = undefined) : void show(f))
const dir = (p: string) => /^.*[\\/]/.exec(p)?.[0].slice(0, -1) ?? ''
const fileMenu = (f: CommitFile): MenuItems => [copyItem('Copy path', f.path)]
</script>

<template>
  <div class="tab-pane">
    <div class="tab-top">
      <div class="flex flex-col gap-0.5">
        <p class="truncate text-base font-semibold text-highlighted">
          {{ shortRef(gitRef) }} and the working tree
        </p>
        <p class="text-xs text-muted">
          What the working tree has that {{ shortRef(gitRef) }} doesn't, and the other way. Untracked files aren't counted.
        </p>
      </div>
    </div>
    <div
      v-fade-edges
      class="tab-scroll"
    >
      <p
        v-if="error"
        class="text-xs text-error"
      >
        {{ error }}
      </p>
      <section v-else-if="files">
        <div class="side-sec">
          Files <span class="num">· {{ files.length }}</span>
        </div>
        <p
          v-if="!files.length"
          class="side-note"
        >
          They are the same.
        </p>
        <div
          v-else
          class="tab-card list"
        >
          <template
            v-for="f in files"
            :key="f.path"
          >
            <div
              v-menu="() => fileMenu(f)"
              class="row"
              :class="{ on: chosen?.path === f.path }"
            >
              <button
                type="button"
                class="pick"
                :title="f.origPath ? `${f.origPath} → ${f.path}` : f.path"
                :aria-expanded="chosen?.path === f.path"
                @click="toggle(f)"
              >
                <span class="min-w-0 flex-1 truncate">{{ baseName(f.path) }} <span class="text-dimmed">{{ dir(f.path) }}</span></span>
                <span
                  v-if="f.additions !== undefined"
                  class="num shrink-0 text-xs"
                ><span class="text-success">+{{ f.additions }}</span> <span class="text-error">−{{ f.deletions }}</span></span>
                <span
                  v-else
                  class="shrink-0 text-xs text-muted"
                >binary</span>
              </button>
            </div>
            <div
              v-if="chosen?.path === f.path"
              class="my-1"
            >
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
            </div>
          </template>
        </div>
      </section>
      <USkeleton
        v-else
        class="h-24 w-full"
      />
    </div>
  </div>
</template>

<style scoped>
.row { display: flex; align-items: center; margin: 0 -4px; border-radius: 6px; font-size: 13px; color: var(--ui-text); }
.row:hover, .row.on { background: var(--ui-bg-elevated); }
.pick { display: flex; flex: 1; min-width: 0; align-items: center; gap: 8px; padding: 3px 4px; text-align: left; }
</style>
