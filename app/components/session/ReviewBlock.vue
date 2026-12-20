<script setup lang="ts">
// omp's review where its reviewers ran (plans/W17-review.md §3.1, §3.3): the verdict and how
// sure, the explanation, then the findings, most serious first, three shown and the rest on
// request. A finding opens to what the reviewer wrote, with Fix this, Show in Git (its lines
// picked out, when the working tree has a change there) and Copy; Reveal is in its menu. Fix
// these… sends several at once, P0 and P1 ticked. A reviewer that failed or was stopped says so;
// one that answered in text shows that text, folded.
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import type { Finding, Review } from '~/utils/omp/review'
import { findingPlace, fixPrompt, reviewHead } from '~/utils/omp/review'
import { errorText } from '~/utils/background'
import { copyItem, revealItem, vMenu } from '~/utils/menus'
import { inside, isAbsolute, join, sameFolder } from '~/utils/paths'
import type { MenuItems } from '~/utils/menus'

const props = defineProps<{ review: Review }>()
const session = useSessionHere()
const toast = useToast()
const SHOWN = 3
const head = computed(() => reviewHead(props.review))
const all = ref(false)
const shown = computed(() => (all.value ? props.review.findings : props.review.findings.slice(0, SHOWN)))
const opened = ref(new Set<Finding>())
function toggle(f: Finding): void {
  const next = new Set(opened.value)
  if (!next.delete(f)) next.add(f)
  opened.value = next
}
const explanations = computed(() => props.review.reviewers.map(r => r.explanation).filter(Boolean))
const STOPPED: Record<string, string> = { failed: 'failed', aborted: 'was stopped' }
const textOpen = ref(new Set<string>())
const TONE: Record<number, string> = { 0: 'text-error', 1: 'text-warning' }

// Findings name files relative to the repository reviewed: omp's `/review` runs in the session's
// folder, so its repository's root when Git last read that one, else the folder itself. A review
// of another repository names whole paths (`reviewIn`, plans/W66 §6).
const git = computed(() => {
  const s = session?.lastGit.value
  return s?.repo && session && inside(s.root, session.target.cwd) !== undefined ? s : undefined
})
const absolute = (f: Finding) => (isAbsolute(f.file!) ? f.file! : join(git.value?.root ?? session?.target.cwd ?? '', f.file!))
/** Show in Git only for a file the working tree has changed; offered when Git hasn't been read. */
const changed = (f: Finding) => !!f.file && !!session?.caps.value.git && (!git.value || [...git.value.staged, ...git.value.unstaged].some(c => sameFolder(absolute(f)) === sameFolder(join(git.value!.root, c.path))))
const showInGit = (f: Finding) => void showFileInGit(session, absolute(f), f.lineStart === undefined ? undefined : [f.lineStart, f.lineEnd ?? f.lineStart]).catch((e: unknown) => toast.add({ title: 'Couldn\'t show that repository', description: errorText(e), color: 'error' }))

async function fix(list: readonly Finding[]): Promise<void> {
  const s = session
  if (!s || !list.length) return
  try {
    const text = fixPrompt(list)
    if (s.streaming.value) await s.followUp(text)
    else await s.prompt(text)
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t ask omp to fix it', description: errorText(e), color: 'error' })
  }
}
const menuOf = (f: Finding): MenuItems => [
  [{ label: 'Fix this', icon: 'i-lucide-wrench', onSelect: () => void fix([f]) }],
  ...(f.file
    ? [[
        ...(changed(f) ? [{ label: 'Show in Git', icon: 'i-lucide-git-compare', onSelect: () => showInGit(f) }] : []),
        revealItem(absolute(f)),
        copyItem(`Copy ${findingPlace(f)}`, findingPlace(f)!),
      ]]
    : []),
]

// Fix these…: the serious ones ticked.
const fixOpen = ref(false)
const ticked = ref(new Set<Finding>())
watch(fixOpen, (on) => {
  if (on) ticked.value = new Set(props.review.findings.filter(f => f.priority <= 1))
})
function tick(f: Finding, on: boolean): void {
  const next = new Set(ticked.value)
  if (on) next.add(f)
  else next.delete(f)
  ticked.value = next
}
function fixTicked(): void {
  fixOpen.value = false
  void fix(props.review.findings.filter(f => ticked.value.has(f)))
}
</script>

<template>
  <section
    class="review"
    aria-label="Review"
  >
    <p class="head">
      <UIcon
        :name="review.verdict === 'incorrect' ? 'i-lucide-circle-alert' : review.verdict === 'correct' ? 'i-lucide-circle-check' : 'i-lucide-circle-help'"
        class="size-4 shrink-0"
        :class="review.verdict === 'incorrect' ? 'text-warning' : review.verdict === 'correct' ? 'text-success' : 'text-dimmed'"
      />
      <strong class="text-highlighted">{{ head.verdict }}</strong>
      <span
        v-if="head.rest"
        class="text-muted"
      >· {{ head.rest }}</span>
    </p>
    <p
      v-for="(e, i) in explanations"
      :key="i"
      class="explain"
    >
      {{ e }}
    </p>

    <ul
      v-if="review.findings.length"
      class="findings"
    >
      <li
        v-for="(f, i) in shown"
        :key="i"
        v-menu="() => menuOf(f)"
      >
        <button
          type="button"
          class="finding"
          :aria-expanded="opened.has(f)"
          @click="toggle(f)"
        >
          <span
            class="prio num"
            :class="TONE[f.priority] ?? 'text-muted'"
          >P{{ f.priority }}</span>
          <span class="min-w-0 flex-1 truncate text-default">{{ f.title }}</span>
          <span
            v-if="findingPlace(f)"
            class="num shrink-0 text-xs text-dimmed"
          >{{ findingPlace(f) }}</span>
        </button>
        <div
          v-if="opened.has(f)"
          class="detail"
        >
          <p class="whitespace-pre-wrap">
            {{ f.body }}
          </p>
          <p
            v-if="f.confidence !== undefined"
            class="text-xs text-dimmed"
          >
            {{ Math.round(f.confidence * 100) }}% sure it is a real bug
          </p>
          <div class="-ms-2 flex items-center gap-1">
            <UButton
              label="Fix this"
              icon="i-lucide-wrench"
              size="xs"
              variant="ghost"
              color="neutral"
              @click="fix([f])"
            />
            <UButton
              v-if="changed(f)"
              label="Show in Git"
              icon="i-lucide-git-compare"
              size="xs"
              variant="ghost"
              color="neutral"
              @click="showInGit(f)"
            />
            <UButton
              v-if="findingPlace(f)"
              :label="`Copy ${findingPlace(f)}`"
              icon="i-lucide-copy"
              size="xs"
              variant="ghost"
              color="neutral"
              @click="writeText(findingPlace(f)!)"
            />
          </div>
        </div>
      </li>
    </ul>
    <div
      v-if="review.findings.length > SHOWN || review.findings.length > 1"
      class="flex items-center gap-3"
    >
      <button
        v-if="review.findings.length > SHOWN"
        type="button"
        class="more"
        @click="all = !all"
      >
        {{ all ? 'Fewer' : `${review.findings.length - SHOWN} more` }}
      </button>
      <UPopover
        v-if="review.findings.length > 1"
        v-model:open="fixOpen"
        :content="{ align: 'start' }"
      >
        <button
          type="button"
          class="more"
        >
          Fix these…
        </button>
        <template #content>
          <form
            class="flex w-80 flex-col gap-2 p-3"
            @submit.prevent="fixTicked"
          >
            <p class="text-xs text-muted">
              omp is asked to fix the ticked findings in this conversation.
            </p>
            <UCheckbox
              v-for="(f, i) in review.findings"
              :key="i"
              :model-value="ticked.has(f)"
              :label="`P${f.priority} ${f.title}`"
              :description="findingPlace(f)"
              @update:model-value="tick(f, $event === true)"
            />
            <UButton
              type="submit"
              :label="`Fix ${ticked.size}`"
              size="xs"
              class="self-end"
              :disabled="!ticked.size"
            />
          </form>
        </template>
      </UPopover>
    </div>

    <template
      v-for="r in review.reviewers"
      :key="r.id"
    >
      <p
        v-if="r.error || STOPPED[r.status]"
        class="text-xs text-error"
      >
        {{ r.error ? `${r.id} gave up: ${r.error}` : `${r.id} ${STOPPED[r.status]}` }}{{ r.findings.length ? ` Its ${r.findings.length === 1 ? 'finding is' : 'findings are'} above.` : r.error ? '' : '.' }}
      </p>
      <div v-if="r.text">
        <button
          type="button"
          class="more"
          :aria-expanded="textOpen.has(r.id)"
          @click="textOpen.has(r.id) ? textOpen.delete(r.id) : textOpen.add(r.id)"
        >
          {{ r.id }} answered in text, without findings ompi can list
        </button>
        <p
          v-if="textOpen.has(r.id)"
          class="detail whitespace-pre-wrap"
        >
          {{ r.text }}
        </p>
      </div>
    </template>
  </section>
</template>

<style scoped>
.review { display: flex; flex-direction: column; gap: 4px; margin: 4px 0; padding: 10px 12px; border: 1px solid var(--ui-border); border-radius: 10px; font-size: 13px; }
.head { display: flex; align-items: center; gap: 6px; }
.explain { color: var(--ui-text-muted); }
.findings { display: flex; flex-direction: column; margin: 2px -6px 0; }
.finding { display: flex; align-items: center; gap: 8px; width: 100%; padding: 2px 6px; border-radius: 6px; text-align: left; }
.finding:hover, .finding[aria-expanded="true"] { background: var(--ui-bg-elevated); }
.prio { flex: none; width: 20px; font-size: 12px; font-weight: 600; }
.detail { display: flex; flex-direction: column; gap: 2px; margin: 2px 6px 6px 34px; color: var(--ui-text-muted); }
.more { align-self: flex-start; font-size: 12px; color: var(--ui-text-dimmed); }
.more:hover { color: var(--ui-text-highlighted); }
</style>
