<script setup lang="ts">
import type { ActOptions } from '~/composables/useRepo'
import { errorText } from '~/utils/background'
import { place } from '~/utils/omp/pull-review'
import type { PullReview, ReviewComment, ReviewDiscussion, ReviewThread } from '~/utils/omp/pull-review'

const props = defineProps<{
  active: boolean
  api: PullReview
  blocked?: string
  busy: boolean
  act: (what: string, fn: () => Promise<unknown>, options?: ActOptions) => Promise<boolean>
}>()
const emit = defineEmits<{ dirty: [on: boolean], edit: [c: ReviewComment], delete: [c: ReviewComment] }>()
const open = ref(false)
const threads = shallowRef<ReviewThread[]>([])
const total = ref<number>()
const more = ref<string | null>()
const loading = ref(false)
const error = ref('')
const selected = shallowRef<ReviewThread>()
const discussion = shallowRef<ReviewDiscussion>()
const detailError = ref('')
const draft = ref('')
watch(draft, value => emit('dirty', !!value))
let pageRead = 0
let detailRead = 0
async function read(next = false) {
  if (!open.value || !props.active) return
  const request = ++pageRead
  error.value = ''
  loading.value = true
  try {
    const result = await props.api.threads(next ? more.value ?? undefined : undefined)
    if (request !== pageRead) return
    threads.value = next ? threads.value.concat(result.rows) : result.rows
    total.value = result.total
    more.value = result.more
    if (!next && selected.value) {
      const t = threads.value.find(t => t.id === selected.value?.id)
      if (t) selected.value = t
      else if (!draft.value) selected.value = undefined
      if (selected.value) void inspect(selected.value)
    }
  }
  catch (e) {
    if (request === pageRead) error.value = errorText(e)
  }
  finally {
    if (request === pageRead) loading.value = false
  }
}
watch([() => props.api, () => props.active, open], () => {
  pageRead++
  detailRead++
  void read()
})
async function inspect(t?: ReviewThread) {
  const request = ++detailRead
  selected.value = t
  discussion.value = undefined
  detailError.value = ''
  if (!t) return
  try {
    const result = await props.api.discussion(t)
    if (request === detailRead) discussion.value = result
  }
  catch (e) {
    if (request === detailRead) detailError.value = errorText(e)
  }
}
const parent = computed(() => discussion.value?.context?.fullDatabaseId)
async function reply() {
  const t = selected.value
  const id = parent.value
  const body = draft.value
  if (!t || !id || !body.trim() || props.blocked || props.busy) return
  if (await props.act('reply to the review', () => props.api.reply(t, String(id), body)) && draft.value === body) draft.value = ''
}
function label(t: ReviewThread) {
  return place({ path: t.path, side: t.diffSide, startLine: t.startLine ?? t.originalStartLine, line: t.line ?? t.originalLine })
}
</script>

<template>
  <SideSection
    title="Review threads"
    :summary="total === undefined ? undefined : String(total)"
  >
    <div
      class="tab-card list space-y-1 text-xs wrap-anywhere"
      @vue:mounted="open = true"
      @vue:unmounted="open = false"
    >
      <p
        v-if="blocked"
        class="text-muted"
      >
        {{ blocked }}
      </p>
      <p
        v-if="error"
        class="text-error"
      >
        {{ error }}
        <UButton
          label="Retry"
          size="xs"
          variant="ghost"
          @click="read()"
        />
      </p>
      <p
        v-else-if="!loading && !total"
        class="side-note"
      >
        No review threads.
      </p>
      <div class="max-h-64 overflow-y-auto">
        <button
          v-for="t in threads"
          :key="t.id"
          type="button"
          class="flex w-full flex-wrap gap-x-2 rounded-md p-1 text-left hover:bg-elevated aria-expanded:bg-elevated disabled:opacity-60"
          :aria-expanded="selected?.id === t.id"
          :disabled="!!draft || busy"
          @click="inspect(selected?.id === t.id ? undefined : t)"
        >
          <span class="w-full text-[13px]">{{ label(t) }}</span>
          <span class="text-muted">{{ t.comments.totalCount }} · {{ t.isResolved ? 'Resolved' : 'Unresolved' }}</span>
          <span
            v-if="t.isOutdated"
            class="text-warning"
          >Outdated</span>
        </button>
      </div>
      <USkeleton
        v-if="loading"
        class="h-6 w-full"
      />
      <UButton
        v-else-if="more"
        label="Show more threads"
        size="xs"
        variant="ghost"
        @click="read(true)"
      />
      <div
        v-if="selected"
        class="space-y-2 border-t border-muted py-2"
      >
        <p class="text-highlighted">
          {{ label(selected) }} · {{ selected.isResolved ? 'Resolved' : 'Unresolved' }}{{ selected.isOutdated ? ' · Outdated' : '' }}
        </p>
        <p
          v-if="detailError"
          class="text-error"
        >
          {{ detailError }}
          <UButton
            label="Retry"
            size="xs"
            variant="ghost"
            @click="inspect(selected)"
          />
        </p>
        <USkeleton
          v-else-if="!discussion"
          class="h-16 w-full"
        />
        <GitDiff
          v-if="discussion?.context?.diffHunk"
          class="max-h-48"
          :diff="{ kind: 'text', diff: discussion.context.diffHunk }"
        />
        <article
          v-for="c in discussion?.comments"
          :key="c.id"
          class="space-y-1 border-t border-muted pt-1.5"
        >
          <div class="flex flex-wrap items-center gap-1 text-muted">
            <span class="me-auto">{{ c.viewerDidAuthor ? 'You' : c.author?.login ?? 'Deleted user' }}{{ c.state === 'PENDING' ? ' · Unpublished' : '' }}</span>
            <UButton
              v-if="c.viewerDidAuthor && c.viewerCanUpdate"
              label="Edit"
              variant="ghost"
              color="neutral"
              size="xs"
              :disabled="busy || !!blocked"
              @click="emit('edit', c)"
            />
            <UButton
              v-if="c.viewerDidAuthor && c.viewerCanDelete"
              label="Delete…"
              variant="ghost"
              color="error"
              size="xs"
              :disabled="busy || !!blocked"
              @click="emit('delete', c)"
            />
          </div>
          <p class="whitespace-pre-wrap text-[13px]">
            {{ c.body }}
          </p>
        </article>
        <UTextarea
          v-if="draft || (selected.viewerCanReply && parent && discussion?.comments[0]?.state === 'SUBMITTED')"
          v-model="draft"
          placeholder="Reply to this thread"
          aria-label="Reply to this thread"
          size="sm"
          :rows="2"
          :maxrows="8"
          autoresize
          class="w-full"
          :disabled="busy"
        />
        <div class="flex flex-wrap gap-1">
          <template v-if="draft">
            <UButton
              label="Post reply"
              size="xs"
              :disabled="busy || !!blocked || !draft.trim() || !parent || !selected.viewerCanReply"
              @click="reply"
            />
            <UButton
              label="Cancel"
              size="xs"
              variant="ghost"
              color="neutral"
              :disabled="busy"
              @click="draft = ''"
            />
          </template>
          <UButton
            v-if="selected.isResolved ? selected.viewerCanUnresolve : selected.viewerCanResolve"
            :label="selected.isResolved ? 'Reopen' : 'Resolve'"
            size="xs"
            variant="outline"
            color="neutral"
            :disabled="busy || !!blocked"
            @click="act('change the conversation resolution', () => api.resolve(selected!))"
          />
        </div>
      </div>
    </div>
  </SideSection>
</template>
