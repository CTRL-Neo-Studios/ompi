<script setup lang="ts">
// omp's review where its reviewers ran (plans/W17-review.md §3.1): the verdict and how sure, the
// explanation, then the findings, most serious first, three shown and the rest on request. A
// finding opens to what the reviewer wrote. A reviewer that failed or was stopped says so; one
// that answered in text shows that text, folded.
import type { Finding, Review } from '~/utils/omp/review'
import { findingPlace, reviewHead } from '~/utils/omp/review'

const props = defineProps<{ review: Review }>()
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
        </div>
      </li>
    </ul>
    <button
      v-if="review.findings.length > SHOWN"
      type="button"
      class="more"
      @click="all = !all"
    >
      {{ all ? 'Fewer' : `${review.findings.length - SHOWN} more` }}
    </button>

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
