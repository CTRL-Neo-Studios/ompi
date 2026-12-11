<script setup lang="ts">
// The threads on a document (plans/W14-artifacts.md §3.3), beside it on the stage: write one on the
// selected words or the whole document, reply, resolve, reopen, delete; send the open ones to omp,
// or have omp comment. The user resolves threads; omp only replies (W14.D7).
import type { useArtifactComments } from '~/composables/useArtifactComments'
import { background } from '~/utils/background'
import { locate } from '~/utils/omp/comments'
import { copyItem, vMenu } from '~/utils/menus'
import type { Thread } from '~/utils/omp/comments'

const props = defineProps<{
  comments: ReturnType<typeof useArtifactComments>
  /** The document's text, to tell threads whose words are gone. */
  text: string
  /** Whether omp can be asked now. */
  canAsk: boolean
}>()
const emit = defineEmits<{ 'select': [id: string], 'send': [], 'review': [], 'comment-selection': [] }>()
/** The thread in front. */
const active = defineModel<string>('active')
/** A thread being written, on these words (empty: the whole document). */
const pending = defineModel<Pick<Thread, 'quote' | 'prefix' | 'suffix'>>('pending')

const report = useReport()()

const draft = ref('')
const reply = ref('')
const showResolved = ref(false)
watch(pending, p => p && (draft.value = ''))
watch(active, () => (reply.value = ''))

const open = computed(() => props.comments.threads.value.filter(t => !t.resolved))
const resolved = computed(() => props.comments.threads.value.filter(t => t.resolved))
/** Threads whose words aren't in the document any more. */
const lost = computed(() => new Set(open.value.filter(t => t.quote && !locate(props.text, t)).map(t => t.id)))
const waiting = computed(() => open.value.filter(t => t.messages.at(-1)?.by === 'user').length)

const short = (s: string) => (s.length > 140 ? `${s.slice(0, 139)}…` : s)

function add(): void {
  const p = pending.value
  const text = draft.value.trim()
  if (!p || !text) return
  background(async () => {
    active.value = await props.comments.add(p, text)
    pending.value = undefined
  }, report)
}
function answer(id: string): void {
  const text = reply.value.trim()
  if (!text) return
  background(async () => {
    await props.comments.reply(id, text)
    reply.value = ''
  }, report)
}
const run = (fn: () => Promise<void>) => background(fn, report)
/** ⌘↩ sends what is being written. */
const submitKey = (fn: () => void) => (e: KeyboardEvent) => {
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
    e.preventDefault()
    fn()
  }
}
</script>

<template>
  <aside
    class="flex min-h-0 w-72 shrink-0 flex-col border-l border-default"
    aria-label="Comments"
  >
    <header class="flex items-center gap-1 px-3 py-2">
      <h3 class="flex-1 text-xs font-medium text-highlighted">
        Comments <span
          v-if="open.length"
          class="num text-muted"
        >{{ open.length }}</span>
      </h3>
      <UButton
        icon="i-lucide-sparkles"
        size="xs"
        variant="ghost"
        color="neutral"
        aria-label="Have omp comment"
        title="Have omp read it and comment"
        :disabled="!canAsk"
        @click="emit('review')"
      />
      <UButton
        label="Send to omp"
        size="xs"
        color="neutral"
        variant="outline"
        :disabled="!canAsk || !waiting"
        :title="waiting ? `Sends the ${waiting} ${waiting === 1 ? 'comment' : 'comments'} waiting for an answer` : 'No comment waits for an answer'"
        @click="emit('send')"
      />
    </header>

    <div class="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 pb-3">
      <form
        v-if="pending"
        class="space-y-2 rounded-md bg-elevated p-2"
        @submit.prevent="add"
      >
        <p class="text-xs text-muted">
          <template v-if="pending.quote">
            On “<span class="italic">{{ short(pending.quote) }}</span>”
          </template>
          <template v-else>
            On the whole document
          </template>
        </p>
        <UTextarea
          v-model="draft"
          autofocus
          autoresize
          :rows="2"
          placeholder="Comment"
          class="w-full"
          @keydown="submitKey(add)($event)"
        />
        <div class="flex justify-end gap-1">
          <UButton
            label="Cancel"
            size="xs"
            variant="ghost"
            color="neutral"
            @click="pending = undefined"
          />
          <UButton
            type="submit"
            label="Comment"
            size="xs"
            :disabled="!draft.trim()"
          />
        </div>
      </form>

      <article
        v-for="t in open"
        :key="t.id"
        v-menu="() => [[{ label: 'Resolve', onSelect: () => run(() => comments.resolve(t.id)) }, { label: 'Delete', color: 'error' as const, onSelect: () => run(() => comments.remove(t.id)) }], ...t.quote ? [[copyItem('Copy quote', t.quote)]] : []]"
        class="cursor-pointer rounded-md border p-2 text-xs"
        :class="t.id === active ? 'border-warning/60 bg-elevated' : 'border-default'"
        @click="emit('select', t.id); active = t.id"
      >
        <p
          v-if="t.quote"
          class="mb-1 line-clamp-2 italic text-muted"
        >
          “{{ t.quote }}”
        </p>
        <p
          v-else
          class="mb-1 text-muted"
        >
          On the whole document
        </p>
        <p
          v-if="lost.has(t.id)"
          class="mb-1 text-warning"
        >
          The text this was on has changed.
        </p>
        <div
          v-for="(m, i) in t.messages"
          :key="i"
          class="py-0.5"
        >
          <span class="font-medium text-highlighted">{{ m.by === 'user' ? 'You' : 'omp' }}</span>
          <span class="ml-1 whitespace-pre-wrap text-default">{{ m.text }}</span>
        </div>
        <div
          v-if="t.id === active"
          class="mt-2 space-y-1"
          @click.stop
        >
          <UTextarea
            v-model="reply"
            autoresize
            :rows="1"
            placeholder="Reply"
            class="w-full"
            @keydown="submitKey(() => answer(t.id))($event)"
          />
          <div class="flex justify-end gap-1">
            <UButton
              label="Delete"
              size="xs"
              variant="ghost"
              color="neutral"
              @click="run(() => comments.remove(t.id))"
            />
            <UButton
              label="Resolve"
              size="xs"
              variant="ghost"
              color="neutral"
              @click="run(() => comments.resolve(t.id))"
            />
            <UButton
              label="Reply"
              size="xs"
              :disabled="!reply.trim()"
              @click="answer(t.id)"
            />
          </div>
        </div>
      </article>

      <p
        v-if="!open.length && !pending"
        class="text-xs text-muted"
      >
        Select words in the document and choose Comment, or comment on the whole document.
      </p>
      <div
        v-if="!pending"
        class="flex flex-wrap gap-1"
      >
        <UButton
          label="Comment on the selection"
          icon="i-lucide-message-square-plus"
          size="xs"
          variant="ghost"
          color="neutral"
          @click="emit('comment-selection')"
        />
        <UButton
          label="On the whole document"
          icon="i-lucide-file-text"
          size="xs"
          variant="ghost"
          color="neutral"
          @click="pending = { quote: '', prefix: '', suffix: '' }"
        />
      </div>

      <template v-if="resolved.length">
        <UButton
          :label="`Resolved (${resolved.length})`"
          :icon="showResolved ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'"
          size="xs"
          variant="ghost"
          color="neutral"
          @click="showResolved = !showResolved"
        />
        <template v-if="showResolved">
          <article
            v-for="t in resolved"
            :key="t.id"
            v-menu="() => [{ label: 'Reopen', onSelect: () => run(() => comments.reopen(t.id)) }]"
            class="rounded-md border border-default p-2 text-xs opacity-70"
          >
            <p class="mb-1 line-clamp-2 italic text-muted">
              {{ t.quote ? `“${t.quote}”` : 'On the whole document' }}
            </p>
            <p class="line-clamp-2 text-default">
              {{ t.messages.at(-1)?.text }}
            </p>
            <div class="mt-1 flex justify-end">
              <UButton
                label="Reopen"
                size="xs"
                variant="ghost"
                color="neutral"
                @click="run(() => comments.reopen(t.id))"
              />
            </div>
          </article>
        </template>
      </template>
    </div>
  </aside>
</template>
