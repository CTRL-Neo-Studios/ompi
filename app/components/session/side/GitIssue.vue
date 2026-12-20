<script setup lang="ts">
// One issue in a sidebar tab of its own (plans/W49-more-in-tabs.md §3.3), as a pull request's
// tab is (plans/W47-pull-requests.md §3.2) without merge, review, checks, commits and files. At
// the top: the title (edited in place), its state and who opened it, and ⋯ (Close…, Reopen, Open
// on GitHub). Below, on cards: Details, the description (Edit), the requests that close it, the
// conversation; a comment at the foot. Read when shown, after each action, on the Git view's
// refresh and when ompi comes back to the front. Its writes are not run against GitHub (W49.D4).
import { openUrl } from '@tauri-apps/plugin-opener'
import type { DropdownMenuItem } from '@nuxt/ui'
import type { Repo } from '~/composables/useRepo'
import type { PullTarget } from '~/utils/omp/pulls'
import { errorText } from '~/utils/background'
import { copyItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import { ISSUE_FIELDS, Issue, conversation, deleteCommentArgs, editCommentArgs, issueState } from '~/utils/omp/repo'
import type { IssueState } from '~/utils/omp/repo'
import { shortAgo } from '~/utils/sessions'

const props = defineProps<{ repo: Repo, target: PullTarget, number: number, active: boolean }>()
const emit = defineEmits<{ look: [look: { title: string, state: IssueState }], needs: [on: boolean] }>()
const repo = props.repo
const N = String(props.number)

const i = shallowRef<Issue>()
const error = ref('')
async function load(): Promise<void> {
  try {
    await repo.ready()
    const g = repo.github.value
    if (g && 'trouble' in g) throw new Error(g.trouble)
    i.value = Issue.parse(JSON.parse(await repo.run.gh(['issue', 'view', N, '--json', ISSUE_FIELDS])))
    error.value = ''
    emit('look', { title: i.value.title, state: issueState(i.value) })
    // It waits on the user while it is open and theirs to do (§3, the tab's mark).
    emit('needs', i.value.state === 'OPEN' && !!repo.me.value && i.value.assignees.some(a => a.login === repo.me.value))
  }
  catch (e) {
    error.value = errorText(e)
  }
}
watch(() => props.active, on => on && void load(), { immediate: true })
watch(() => repo.tick.value, () => props.active && void load())
useEventListener(window, 'focus', () => props.active && void load())

async function act(what: string, fn: () => Promise<unknown>): Promise<boolean> {
  const ok = await repo.act(what, fn)
  await load()
  return ok
}
const gh = (args: string[]) => repo.run.gh(args)
const edit = (what: string, args: string[]) => act(what, () => gh(args))
const open = computed(() => i.value?.state === 'OPEN')
const ago = (iso: string) => (iso ? shortAgo(Date.parse(iso)) : '')

const titleDraft = ref<string>()
async function saveTitle(): Promise<void> {
  const t = titleDraft.value?.trim()
  titleDraft.value = undefined
  if (t && t !== i.value!.title) await edit(`rename #${N}`, ['issue', 'edit', N, '--title', t])
}
const bodyDraft = ref<string>()
async function saveBody(): Promise<void> {
  if (await edit(`change the description of #${N}`, ['issue', 'edit', N, '--body', bodyDraft.value ?? ''])) bodyDraft.value = undefined
}

// Close… with a reason and a comment, if any; GitHub has no delete for issues either.
const closeOpen = ref(false)
const closeText = ref('')
const closeReason = ref<'completed' | 'not planned'>('completed')
async function close(): Promise<void> {
  closeOpen.value = false
  const text = closeText.value.trim()
  if (await act(`close #${N}`, () => gh(['issue', 'close', N, '--reason', closeReason.value, ...(text ? ['--comment', text] : [])]))) closeText.value = ''
}
const moreItems = computed((): DropdownMenuItem[][] => {
  const x = i.value!
  return [
    [
      ...(open.value ? [{ label: 'Close…', icon: 'i-lucide-circle-check', onSelect: () => void (closeOpen.value = true) }] : []),
      ...(!open.value ? [{ label: 'Reopen', icon: 'i-lucide-rotate-ccw', onSelect: () => void edit(`reopen #${N}`, ['issue', 'reopen', N]) }] : []),
    ],
    [{ label: 'Open on GitHub', icon: 'i-lucide-external-link', onSelect: () => openUrl(x.url) }, copyItem('Copy link', x.url)],
  ]
})
const BADGE: Record<IssueState, { label: string, color: 'success' | 'info', icon: string }> = {
  open: { label: 'Open', color: 'success', icon: 'i-lucide-circle-dot' },
  closed: { label: 'Closed', color: 'info', icon: 'i-lucide-circle-check' },
}
const detailsLine = computed(() => {
  const x = i.value!
  return [x.assignees.map(a => a.login).join(', ') || undefined, x.labels.map(l => l.name).join(', ') || undefined].filter(Boolean).join(' · ') || 'none'
})

const talk = computed(() => (i.value ? conversation(i.value) : []))
const comment = ref('')
async function send(): Promise<void> {
  const text = comment.value.trim()
  if (text && await act(`comment on #${N}`, () => gh(['issue', 'comment', N, '--body', text]))) comment.value = ''
}
const editing = ref<{ id: string, text: string }>()
async function saveComment(): Promise<void> {
  const e = editing.value
  if (e && e.text.trim() && await act('change your comment', () => gh(editCommentArgs(e.id, e.text.trim())))) editing.value = undefined
}
async function deleteComment(id: string): Promise<void> {
  if (await repo.ask({ title: 'Delete your comment?', description: 'It goes from the conversation on GitHub too.', action: 'Delete' })) await act('delete your comment', () => gh(deleteCommentArgs(id)))
}
const commentMenu = (t: { id?: string, text: string }): MenuItems => [
  [
    { label: 'Edit', icon: 'i-lucide-pencil', onSelect: () => void (editing.value = { id: t.id!, text: t.text }) },
    copyItem('Copy', t.text),
  ],
  [{ label: 'Delete…', icon: 'i-lucide-trash', color: 'error' as const, onSelect: () => void deleteComment(t.id!) }],
]
</script>

<template>
  <div class="tab-pane">
    <p
      v-if="error && !i"
      class="mx-3.5 text-xs text-error"
    >
      {{ error }}
    </p>
    <USkeleton
      v-else-if="!i"
      class="mx-3.5 h-24"
    />
    <template v-else>
      <div class="tab-top">
        <div class="flex flex-col gap-0.5">
          <form
            v-if="titleDraft !== undefined"
            @submit.prevent="saveTitle"
          >
            <UInput
              v-model="titleDraft"
              size="sm"
              aria-label="Title"
              autofocus
              class="w-full"
              @keydown.esc.prevent="titleDraft = undefined"
              @blur="saveTitle"
            />
          </form>
          <button
            v-else
            type="button"
            class="title text-left text-base font-semibold text-highlighted"
            :title="open ? 'Change the title' : undefined"
            :disabled="!open"
            @click="titleDraft = i.title"
          >
            <span class="num font-normal text-muted">#{{ i.number }}</span> {{ i.title }}
          </button>
          <p class="flex flex-wrap items-center gap-1 text-xs text-muted">
            <UBadge
              :label="BADGE[issueState(i)].label"
              :color="BADGE[issueState(i)].color"
              :icon="BADGE[issueState(i)].icon"
              variant="subtle"
              size="sm"
              class="me-1"
            />
            opened by {{ i.author?.login ?? 'someone' }} · {{ ago(i.createdAt) }}{{ i.stateReason === 'NOT_PLANNED' ? ' · not planned' : '' }}
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-1.5">
          <UButton
            v-if="open"
            label="Close…"
            icon="i-lucide-circle-check"
            size="xs"
            variant="outline"
            color="neutral"
            :disabled="repo.busy.value"
            @click="closeOpen = true"
          />
          <UButton
            v-else
            label="Open on GitHub"
            icon="i-lucide-external-link"
            size="xs"
            variant="outline"
            color="neutral"
            @click="openUrl(i.url)"
          />
          <UDropdownMenu
            :items="moreItems"
            :content="{ align: 'start' }"
          >
            <UButton
              icon="i-lucide-ellipsis"
              size="xs"
              variant="ghost"
              color="neutral"
              aria-label="More"
              :disabled="repo.busy.value"
            />
          </UDropdownMenu>
        </div>
      </div>

      <div
        v-fade-edges
        class="tab-scroll"
      >
        <div class="flex flex-col gap-4">
          <SideSection
            title="Details"
            :summary="detailsLine"
          >
            <div class="tab-card">
              <GitPullDetails
                :repo="repo"
                :pull="i"
                kind="issue"
                :editable="open"
                :edit="edit"
              />
            </div>
          </SideSection>

          <SideSection
            title="Description"
            open
          >
            <div class="tab-card">
              <form
                v-if="bodyDraft !== undefined"
                class="flex flex-col gap-2"
                @submit.prevent="saveBody"
              >
                <UTextarea
                  v-model="bodyDraft"
                  aria-label="Description"
                  :rows="6"
                  :maxrows="24"
                  autoresize
                  autofocus
                  class="w-full"
                  @keydown.meta.enter.prevent="saveBody"
                  @keydown.esc.prevent="bodyDraft = undefined"
                />
                <div class="flex justify-end gap-1">
                  <UButton
                    label="Cancel"
                    size="xs"
                    variant="ghost"
                    color="neutral"
                    @click="bodyDraft = undefined"
                  />
                  <UButton
                    type="submit"
                    label="Save"
                    size="xs"
                    :loading="repo.busy.value"
                  />
                </div>
              </form>
              <template v-else>
                <OmpMarkdown
                  v-if="i.body.trim()"
                  :value="i.body"
                  class="text-sm *:my-2 *:first:mt-0 *:last:mb-0"
                />
                <p
                  v-else
                  class="side-note"
                >
                  No description.
                </p>
                <UButton
                  v-if="open"
                  label="Edit"
                  icon="i-lucide-pencil"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  class="-ms-2 mt-1"
                  @click="bodyDraft = i.body"
                />
              </template>
            </div>
          </SideSection>

          <section v-if="i.closedByPullRequestsReferences.length">
            <div class="side-sec">
              Closed by
            </div>
            <div class="tab-card list">
              <div
                v-for="r in i.closedByPullRequestsReferences"
                :key="r.number"
                class="row"
              >
                <button
                  type="button"
                  class="pick"
                  @click="openPull(r.url ?? r.number, target)"
                >
                  <UIcon
                    name="i-lucide-git-pull-request"
                    class="size-3.5 shrink-0 text-dimmed"
                  />
                  <span class="num">#{{ r.number }}</span>
                </button>
              </div>
            </div>
          </section>

          <SideSection
            title="Conversation"
            :summary="String(talk.length)"
            :open="talk.length > 0"
          >
            <div class="tab-card">
              <p
                v-if="!talk.length"
                class="side-note"
              >
                Nobody has said anything yet.
              </p>
              <div
                v-for="(t, k) in talk"
                :key="t.id ?? k"
                v-menu="() => (t.mine && t.id ? commentMenu(t) : [])"
                class="talk flex flex-col gap-1"
              >
                <p class="flex items-center gap-1 text-xs text-muted">
                  <span class="text-highlighted">{{ t.mine ? 'You' : t.who }}</span>{{ t.when ? ` · ${ago(t.when)}` : '' }}
                  <UDropdownMenu
                    v-if="t.mine && t.id"
                    :items="commentMenu(t)"
                    :content="{ align: 'end' }"
                  >
                    <UButton
                      icon="i-lucide-ellipsis"
                      size="xs"
                      variant="ghost"
                      color="neutral"
                      class="ms-auto -my-1"
                      aria-label="Your comment"
                    />
                  </UDropdownMenu>
                </p>
                <form
                  v-if="editing && editing.id === t.id"
                  class="flex flex-col gap-2"
                  @submit.prevent="saveComment"
                >
                  <UTextarea
                    v-model="editing.text"
                    aria-label="Your comment"
                    :rows="3"
                    :maxrows="16"
                    autoresize
                    autofocus
                    class="w-full"
                    @keydown.meta.enter.prevent="saveComment"
                    @keydown.esc.prevent="editing = undefined"
                  />
                  <div class="flex justify-end gap-1">
                    <UButton
                      label="Cancel"
                      size="xs"
                      variant="ghost"
                      color="neutral"
                      @click="editing = undefined"
                    />
                    <UButton
                      type="submit"
                      label="Save"
                      size="xs"
                      :disabled="!editing.text.trim()"
                    />
                  </div>
                </form>
                <OmpMarkdown
                  v-else-if="t.text.trim()"
                  :value="t.text"
                  class="text-sm *:my-2 *:first:mt-0 *:last:mb-0"
                />
              </div>
            </div>
          </SideSection>
        </div>
      </div>

      <form
        class="dock-card"
        aria-label="Comment"
        @submit.prevent="send"
      >
        <UTextarea
          v-model="comment"
          placeholder="Comment"
          aria-label="Comment"
          size="sm"
          variant="none"
          :ui="{ base: 'px-0' }"
          :rows="1"
          :maxrows="8"
          autoresize
          :disabled="repo.busy.value"
          @keydown.meta.enter.prevent="send"
        />
        <UButton
          type="submit"
          label="Comment"
          size="xs"
          class="self-end"
          :disabled="repo.busy.value || !comment.trim()"
        />
      </form>
    </template>

    <UModal
      v-model:open="closeOpen"
      :title="`Close #${N}?`"
      description="It can be reopened later. GitHub doesn't delete issues from here."
    >
      <template #body>
        <form
          class="flex flex-col gap-3"
          @submit.prevent="close"
        >
          <URadioGroup
            v-model="closeReason"
            :items="[{ label: 'Done', value: 'completed' }, { label: 'Not planned', value: 'not planned' }]"
            size="sm"
          />
          <UTextarea
            v-model="closeText"
            placeholder="Why, if you like: it is left as a comment"
            aria-label="Why"
            :rows="3"
            autoresize
            :maxrows="10"
            class="w-full"
          />
          <UButton
            type="submit"
            label="Close"
            class="self-end"
          />
        </form>
      </template>
    </UModal>
  </div>
</template>

<style scoped>
.title { border-radius: 4px; }
.title:not(:disabled):hover { text-decoration: underline dotted; text-underline-offset: 3px; }
.row { display: flex; align-items: center; margin: 0 -4px; border-radius: 6px; font-size: 13px; color: var(--ui-text); }
.row:hover { background: var(--ui-bg-elevated); }
.pick { display: flex; flex: 1; min-width: 0; align-items: center; gap: 8px; padding: 3px 4px; text-align: left; }
.talk + .talk { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--ui-border-muted); }
</style>
