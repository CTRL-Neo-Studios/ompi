<script setup lang="ts">
// W70.4. The tab owns every draft, including when a section is folded or GitHub can't refresh.
import type { ActOptions, Repo } from '~/composables/useRepo'
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import { place, privateFindings, pullReview, ReviewConflict, reviewProblem, reviewPrompt, samePending, sameRevision } from '~/utils/omp/pull-review'
import type { Anchor, PendingReview, ReviewComment, ReviewNote, ReviewState, Revision, Submission, Verdict } from '~/utils/omp/pull-review'
import type { PullTarget } from '~/utils/omp/pulls'
import type { Pull } from '~/utils/omp/repo'

const props = defineProps<{
  session: Session
  repo: Repo
  target: PullTarget
  pull: Pull
  active: boolean
  act: (what: string, fn: () => Promise<unknown>, options?: ActOptions) => Promise<boolean>
}>()
const emit = defineEmits<{ dirty: [on: boolean], refresh: [] }>()
const api = computed(() => pullReview(props.repo.run, props.target, props.pull, props.repo.me.value))
const reviewed = shallowRef<Revision>({ headRefOid: props.pull.headRefOid, baseRefOid: props.pull.baseRefOid })
const moved = computed(() => !sameRevision(reviewed.value, props.pull))
const state = shallowRef<ReviewState>()
const pending = computed(() => state.value?.pending)
const loading = ref(false)
const error = ref('')
const notice = ref('')
const sent = shallowRef<Submission>()
const sending = ref(false)
const writing = ref(false)
const busy = computed(() => props.repo.busy.value || sending.value || writing.value)
// Keep editors locked through the parent's refresh, not just the gh call.
async function change(what: string, fn: () => Promise<unknown>, options?: ActOptions) {
  if (busy.value) return false
  writing.value = true
  try {
    return await props.act(what, fn, options)
  }
  finally { writing.value = false }
}
const moving = ref<number>()
const filesDirty = ref(false)
const replyDirty = ref(false)
const preview = ref(false)
const verdict = ref<Verdict>('COMMENT')
const editing = ref<{ comment: ReviewComment, text: string, conflict?: ReviewComment }>()
const editOpen = ref(false)
const notes = ref<(ReviewNote | { previous: string, body: string })[]>([])
const placed = computed(() => notes.value.filter((n): n is ReviewNote => 'side' in n))
const count = computed(() => notes.value.length + (pending.value?.comments.totalCount ?? 0))
const draft = ref<{ before: string, text: string }>()
const summary = computed({
  get: () => draft.value?.text ?? pending.value?.body ?? '',
  set(text: string) {
    const before = draft.value?.before ?? pending.value?.body ?? ''
    draft.value = text === before ? undefined : { before, text }
  },
})
const summaryConflict = computed(() => !!draft.value && draft.value.before !== (pending.value?.body ?? ''))
const dirty = computed(() => !!(notes.value.length || filesDirty.value || replyDirty.value || editing.value || draft.value || sending.value || sent.value))
watch(dirty, (on) => {
  if (on) notice.value = ''
  emit('dirty', on)
}, { flush: 'sync' })
const blocked = computed(() => {
  if (error.value) return 'Refresh GitHub before publishing.'
  if (loading.value || !state.value) return 'Checking GitHub…'
  if (moved.value) return 'Check and confirm the new comparison in Review.'
  if (sent.value && !sending.value) return 'Recheck the last submission before publishing again.'
  return state.value.blocked
})
const problem = computed(() => {
  if (blocked.value || !state.value) return blocked.value
  if (summaryConflict.value) return 'Check the changed GitHub summary.'
  if (editing.value) return 'Finish editing the comment first.'
  if (notes.value.length !== placed.value.length) return 'Choose lines for the notes copied from GitHub.'
  return reviewProblem(state.value, props.pull, placed.value, verdict.value, summary.value)
})
const who = computed(() => `${props.repo.me.value ?? 'Not signed in'} · ${props.target.slug}#${props.pull.number}`)
const verdicts = computed<{ label: string, value: Verdict, disabled?: boolean }[]>(() => [
  { value: 'COMMENT', label: 'Comment' },
  { value: 'APPROVE', label: 'Approve', disabled: state.value?.self },
  { value: 'REQUEST_CHANGES', label: 'Request changes', disabled: state.value?.self },
])
function submitted() {
  sent.value = undefined
  draft.value = undefined
  verdict.value = 'COMMENT'
  preview.value = false
  notice.value = 'Review submitted.'
}
let request = 0
async function load() {
  if (!props.active || sending.value) return
  const read = ++request
  loading.value = true
  try {
    const snapshot = await api.value.load()
    if (read !== request) return
    if (sent.value) {
      const accepted = await api.value.submitted(sent.value)
      if (read !== request) return
      if (accepted) submitted()
      else sent.value = undefined
    }
    if (preview.value && (!samePending(pending.value, snapshot.pending) || moved.value)) {
      preview.value = false
      notice.value = 'The review changed. Check the new preview before publishing.'
    }
    state.value = snapshot
    error.value = ''
  }
  catch (e) {
    if (read === request) error.value = errorText(e)
  }
  finally {
    if (read === request) loading.value = false
  }
}
watch([api, () => props.active], () => {
  if (!props.active) {
    request++
    preview.value = editOpen.value = false
  }
  else void load()
}, { immediate: true })
async function confirmRevision() {
  const { headRefOid, baseRefOid } = props.pull
  if (await props.repo.ask({ title: `Review ${headRefOid.slice(0, 8)}?`, description: `Base ${baseRefOid.slice(0, 8)}. Your old notes stay where they were. Select their lines again in Files before submitting.`, action: 'Confirm revision', safe: true })) reviewed.value = { headRefOid, baseRefOid }
}
function reattach(to?: Anchor) {
  if (to && moving.value !== undefined && sameRevision(to, props.pull)) notes.value[moving.value] = { ...to, body: notes.value[moving.value]!.body }
  moving.value = undefined
}
async function discardLocal() {
  if (!await props.repo.ask({ title: 'Discard this tab’s review?', description: 'Remove your local notes and summary changes. Nothing on GitHub changes.', action: 'Discard local review' })) return
  notes.value = []
  draft.value = undefined
  moving.value = undefined
  verdict.value = 'COMMENT'
}
async function discardRemote(p: PendingReview, keep: boolean) {
  if (!await props.repo.ask({ title: 'Delete the pending review on GitHub?', description: `${who.value} · Notes: ${p.comments.totalCount}. ${keep ? 'Keep the text in this tab. Select lines again for each copied note.' : 'All notes and the summary on GitHub will be lost.'}`, action: keep ? 'Keep locally and delete' : 'Delete on GitHub' })) return
  await change('discard the pending review', async () => {
    await api.value.discard(p)
    const body = keep ? summary.value : draft.value?.text
    if (keep) for (const c of p.comments.nodes) notes.value.push({ previous: place(c), body: c.body })
    draft.value = body ? { before: '', text: body } : undefined
  })
}
function edit(c: ReviewComment) {
  if (editing.value) return
  editing.value = { comment: c, text: c.body }
  editOpen.value = true
}
async function save() {
  const d = editing.value
  if (!d || blocked.value || !d.text.trim()) return
  const ok = await change('edit your review comment', async () => {
    try {
      await api.value.changeComment(d.comment, d.text)
    }
    catch (e) {
      if (e instanceof ReviewConflict) d.conflict = e.current
      throw e
    }
  })
  if (ok) {
    editing.value = undefined
    editOpen.value = false
  }
}
async function remove(c: ReviewComment) {
  if (blocked.value || !await props.repo.ask({ title: 'Delete this review comment?', description: `${place(c)}\n\n${c.body}`, action: 'Delete' })) return
  await change('delete your review comment', () => api.value.changeComment(c))
}
async function publish() {
  if (!state.value || problem.value || busy.value || !preview.value) return
  const expected = state.value
  const call = api.value
  const body = summary.value
  const event = verdict.value
  const local = placed.value
  sending.value = true
  request++
  try {
    const ok = await props.act('submit the review', async () => {
      await call.submit(expected, local, event, body, (snapshot, transferred) => {
        state.value = snapshot
        if (transferred) notes.value.shift()
      }, s => (sent.value = s))
    })
    if (ok) {
      state.value = undefined
      submitted()
    }
    else {
      preview.value = false
      notice.value = 'Review not confirmed. Notes already saved on GitHub appear under GitHub pending; unsent notes stay here.'
    }
  }
  finally {
    sending.value = false
    await load()
  }
}

// Selected text becomes ordinary, editable summary text. Running omp never selects any.
const omp = shallowRef<{ marker: string, head: string }>()
const asking = ref(false)
const findings = computed(() => omp.value ? privateFindings(props.session.items.value, omp.value.marker) : [])
const ompError = ref('')
async function askOmp() {
  const head = props.pull.headRefOid
  if (asking.value || props.session.streaming.value || !await props.repo.ask({ title: 'Review by omp?', description: `${props.target.slug}#${props.pull.number} at ${head.slice(0, 8)}. omp reads this request in your session. Nothing is posted to GitHub.`, action: 'Ask omp', safe: true })) return
  if (props.session.streaming.value || head !== props.pull.headRefOid) return
  asking.value = true
  ompError.value = ''
  try {
    const marker = crypto.randomUUID()
    await props.session.prompt(reviewPrompt(props.target, props.pull.number, head, marker))
    omp.value = { marker, head }
  }
  catch (e) { ompError.value = errorText(e) }
  finally { asking.value = false }
}
function include(text: string) {
  summary.value = `${summary.value ? `${summary.value}\n\n` : ''}${text}`
  verdict.value = 'COMMENT'
}
</script>

<template>
  <GitPullReviewFiles
    :repo="repo"
    :target="target"
    :pull="pull"
    :active="active"
    :api="api"
    :blocked="blocked"
    :busy="busy"
    :count="count"
    :moving="moving === undefined ? undefined : notes[moving]"
    :act="change"
    @dirty="filesDirty = $event"
    @add="notes.push($event)"
    @moved="reattach"
    @refresh="emit('refresh')"
  />
  <GitPullReviewThreads
    :active="active"
    :api="api"
    :blocked="blocked"
    :busy="busy"
    :act="change"
    @edit="edit"
    @delete="remove"
    @dirty="replyDirty = $event"
  />
  <SideSection
    title="Review"
    :summary="moved ? 'New comparison' : count ? `${count} unpublished` : reviewed.headRefOid.slice(0, 8)"
    :open="count > 0 || moved || !!error || !!editing || !!notice"
  >
    <div class="tab-card space-y-2 text-xs wrap-anywhere">
      <p class="text-muted">
        {{ who }} · Reviewing {{ reviewed.headRefOid.slice(0, 8) }}
      </p>
      <div
        v-if="moved"
        class="space-y-1 text-warning"
      >
        <p>{{ pull.headRefOid !== reviewed.headRefOid ? `New commits at ${pull.headRefOid.slice(0, 8)}` : 'The base changed' }}. Check Files before continuing.</p>
        <UButton
          label="Confirm new revision…"
          size="xs"
          :disabled="busy"
          @click="confirmRevision"
        />
      </div>
      <p
        v-if="notice"
        role="status"
      >
        {{ notice }}
      </p>
      <p
        v-if="error"
        class="text-error"
      >
        {{ error }}
        <UButton
          label="Refresh"
          size="xs"
          variant="ghost"
          @click="emit('refresh'); load()"
        />
      </p>
      <p
        v-else-if="blocked"
        class="text-warning"
      >
        {{ blocked }}
      </p>
      <UButton
        v-if="editing"
        label="Resume editing comment"
        size="xs"
        variant="soft"
        @click="editOpen = true"
      />
      <section
        v-if="pending"
        class="space-y-2 border-t border-muted pt-2"
      >
        <p class="font-medium text-highlighted">
          GitHub pending · {{ pending.comments.totalCount }} unpublished · {{ pending.commit?.oid.slice(0, 8) ?? 'unknown commit' }}
        </p>
        <article
          v-for="c in pending.comments.nodes"
          :key="c.id"
          class="space-y-1"
        >
          <p class="text-muted">
            {{ place(c) }}{{ c.replyTo ? ' · Reply' : '' }}{{ c.outdated ? ' · Outdated' : '' }}
          </p>
          <p class="whitespace-pre-wrap text-[13px]">
            {{ c.body }}
          </p>
          <UButton
            v-if="c.viewerCanUpdate && c.viewerDidAuthor"
            label="Edit"
            size="xs"
            variant="ghost"
            :disabled="busy || !!blocked || !!editing"
            @click="edit(c)"
          />
          <UButton
            v-if="c.viewerCanDelete && c.viewerDidAuthor"
            label="Remove…"
            size="xs"
            variant="ghost"
            color="error"
            :disabled="busy || !!blocked || !!editing"
            @click="remove(c)"
          />
        </article>
        <div
          v-if="pending.viewerCanDelete"
          class="flex flex-wrap gap-1"
        >
          <UButton
            label="Keep text locally…"
            size="xs"
            variant="outline"
            color="neutral"
            :disabled="busy || !!blocked || !!editing || summaryConflict"
            @click="discardRemote(pending, true)"
          />
          <UButton
            label="Discard GitHub review…"
            size="xs"
            color="error"
            variant="ghost"
            :disabled="busy || !!blocked || !!editing"
            @click="discardRemote(pending, false)"
          />
        </div>
      </section>
      <section
        v-if="notes.length"
        class="space-y-2 border-t border-muted pt-2"
      >
        <p class="font-medium text-highlighted">
          In this tab · {{ notes.length }} unpublished
        </p>
        <article
          v-for="(n, i) in notes"
          :key="i"
          class="space-y-1"
        >
          <p :class="'side' in n && sameRevision(n, pull) ? 'text-muted' : 'text-warning'">
            {{ 'side' in n ? `${place(n)} · ${n.headRefOid.slice(0, 8)}${sameRevision(n, pull) ? '' : ' · Outdated'}` : `${n.previous} · Choose new lines` }}
          </p>
          <pre
            v-if="'side' in n"
            class="max-h-24 overflow-auto rounded bg-elevated p-1"
          >{{ n.code }}</pre>
          <UTextarea
            v-model="n.body"
            :aria-label="`Review note ${i + 1}`"
            size="sm"
            :rows="2"
            :maxrows="8"
            :disabled="busy"
            class="w-full"
            autoresize
          />
          <div class="flex flex-wrap gap-1">
            <UButton
              :label="moving === i ? 'Cancel move' : 'Choose lines in Files'"
              size="xs"
              variant="ghost"
              :disabled="busy || filesDirty || moved"
              @click="moving = moving === i ? undefined : i"
            />
            <UButton
              label="Remove"
              size="xs"
              color="error"
              variant="ghost"
              :disabled="busy || moving !== undefined"
              @click="notes.splice(i, 1)"
            />
          </div>
        </article>
      </section>
      <UButton
        label="Review by omp…"
        icon="i-lucide-scan-search"
        size="xs"
        color="neutral"
        variant="outline"
        :disabled="busy || asking || session.streaming.value || moved"
        @click="askOmp"
      />
      <p
        v-if="ompError"
        class="text-error"
      >
        {{ ompError }}
      </p>
      <div
        v-if="omp"
        class="space-y-2"
      >
        <p class="text-muted">
          Private findings · {{ omp.head.slice(0, 8) }}{{ omp.head !== pull.headRefOid ? ' · Outdated' : '' }}. Only text you add to the summary will be included.
        </p>
        <p
          v-if="!findings.length"
          class="text-muted"
        >
          {{ session.streaming.value ? 'Review in progress…' : 'No findings to import. See the review in the conversation.' }}
        </p>
        <article
          v-for="(text, i) in findings"
          :key="i"
        >
          <p class="whitespace-pre-wrap">
            {{ text }}
          </p>
          <UButton
            label="Add to summary"
            size="xs"
            variant="ghost"
            :disabled="busy || omp.head !== pull.headRefOid || summary.includes(text)"
            @click="include(text)"
          />
        </article>
      </div>
      <UTextarea
        v-model="summary"
        placeholder="Review summary"
        aria-label="Review summary"
        size="sm"
        :rows="3"
        :maxrows="12"
        class="w-full"
        :disabled="busy"
        autoresize
      />
      <div
        v-if="summaryConflict && draft"
        class="text-warning"
      >
        <p class="whitespace-pre-wrap">
          GitHub’s summary changed: {{ pending?.body || '(empty)' }}
        </p>
        <UButton
          label="Use GitHub’s"
          size="xs"
          variant="ghost"
          @click="draft = undefined"
        />
        <UButton
          label="Keep mine"
          size="xs"
          variant="ghost"
          @click="draft.before = pending?.body ?? ''"
        />
      </div>
      <div class="flex flex-wrap gap-1">
        <UButton
          label="Submit review…"
          size="xs"
          :disabled="busy || !!blocked || summaryConflict || !!editing || moving !== undefined"
          @click="preview = true"
        />
        <UButton
          v-if="notes.length || draft"
          label="Discard local review…"
          size="xs"
          color="error"
          variant="ghost"
          :disabled="busy"
          @click="discardLocal"
        />
      </div>
    </div>
  </SideSection>

  <UModal
    v-model:open="editOpen"
    title="Edit review comment"
    :description="editing ? place(editing.comment) : ''"
  >
    <template #body>
      <div
        v-if="editing"
        class="space-y-2"
      >
        <UTextarea
          v-model="editing.text"
          aria-label="Review comment"
          :rows="4"
          :maxrows="16"
          :disabled="busy"
          autoresize
          class="w-full"
        />
        <div v-if="editing.conflict">
          <p class="whitespace-pre-wrap text-sm text-warning">
            Changed on GitHub: {{ editing.conflict.body }}
          </p>
          <UButton
            label="Reload from GitHub"
            variant="ghost"
            @click="editOpen = false; editing = undefined"
          />
          <UButton
            v-if="editing.conflict.state === editing.comment.state"
            label="Reapply mine"
            variant="ghost"
            @click="editing.comment = editing.conflict; editing.conflict = undefined"
          />
        </div>
        <div class="flex justify-end gap-1">
          <UButton
            label="Cancel"
            variant="ghost"
            color="neutral"
            :disabled="busy"
            @click="editOpen = false; editing = undefined"
          />
          <UButton
            :label="editing.comment.state === 'PENDING' ? 'Save to GitHub draft' : 'Save'"
            :disabled="busy || !!blocked || !!editing.conflict || !editing.text.trim()"
            @click="save"
          />
        </div>
      </div>
    </template>
  </UModal>
  <UModal
    v-model:open="preview"
    title="Submit review"
    :description="`${who} · ${reviewed.headRefOid.slice(0, 12)}`"
  >
    <template #body>
      <div class="space-y-3 text-sm wrap-anywhere">
        <p>Unpublished notes: {{ count }}. Submitting saves local notes to a pending review on GitHub before publishing.</p>
        <article
          v-for="c in pending?.comments.nodes"
          :key="c.id"
        >
          <p class="text-xs text-muted">
            {{ place(c) }} · GitHub pending{{ c.replyTo ? ' reply' : '' }}
          </p>
          <p class="whitespace-pre-wrap">
            {{ c.body }}
          </p>
        </article>
        <article
          v-for="(n, i) in notes"
          :key="i"
        >
          <p class="text-xs text-muted">
            {{ 'side' in n ? place(n) : n.previous }} · Local
          </p>
          <p class="whitespace-pre-wrap">
            {{ n.body }}
          </p>
        </article>
        <div>
          <p class="text-xs text-muted">
            Summary
          </p>
          <p class="whitespace-pre-wrap">
            {{ summary || 'No summary' }}
          </p>
        </div>
        <URadioGroup
          v-model="verdict"
          legend="Verdict"
          :items="verdicts"
          :disabled="busy"
        />
        <p
          v-if="state?.self"
          class="text-xs text-muted"
        >
          You can only comment on your own pull request.
        </p>
        <p
          v-if="problem"
          class="text-warning"
        >
          {{ problem }}
        </p>
      </div>
    </template>
    <template #footer>
      <UButton
        label="Back to editing"
        color="neutral"
        variant="ghost"
        :disabled="busy"
        @click="preview = false"
      />
      <UButton
        label="Publish review"
        :loading="sending"
        :disabled="busy || !!problem"
        @click="publish"
      />
    </template>
  </UModal>
</template>
