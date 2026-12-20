<script setup lang="ts">
import { openUrl } from '@tauri-apps/plugin-opener'
import type { ContextMenuItem, DropdownMenuItem } from '@nuxt/ui'
import type { ActOptions, Repo } from '~/composables/useRepo'
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import { copyItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import { branchTip, detailEdits, editState, pullAuthor, pullTimeline, readComment, sameValues } from '~/utils/omp/pull-author'
import type { Activity, Author, Detail, PullChoices, PullComment } from '~/utils/omp/pull-author'
import { applyPullMetadata } from '~/utils/omp/pull-create'
import type { PullTarget } from '~/utils/omp/pulls'
import { Pull, PULL_FIELDS, deleteCommentArgs, editCommentArgs, pullState, waitsOn } from '~/utils/omp/repo'
import type { PullState } from '~/utils/omp/repo'
import { shortAgo } from '~/utils/sessions'

const props = defineProps<{ session: Session, repo: Repo, target: PullTarget, number: number, active: boolean, missing?: string[][] }>()
const emit = defineEmits<{ look: [look: { title: string, state: PullState }], needs: [on: boolean], dirty: [on: boolean], recovered: [] }>()
const { repo, target, number } = props
const N = String(number)
const url = `https://${target.host}/${target.slug}/pull/${N}`
const gh = repo.run.gh
const toolbar = useTemplateRef<HTMLElement>('toolbar')
const p = shallowRef<Pull>()
const author = shallowRef<Author>()
const error = ref('')
const activity = shallowRef<Activity[]>([])
const timelineError = ref('')
const reading = ref(false)
const acting = ref(false)
const busy = computed(() => acting.value || repo.busy.value)
const can = computed(() => !error.value && author.value?.viewer === repo.me.value ? author.value?.can : undefined)
const open = computed(() => p.value?.state === 'OPEN')
const BADGE: Record<PullState, { label: string, color: 'success' | 'neutral' | 'info' | 'error', icon: string }> = {
  open: { label: 'Open', color: 'success', icon: 'i-lucide-git-pull-request' },
  draft: { label: 'Draft', color: 'neutral', icon: 'i-lucide-git-pull-request-draft' },
  merged: { label: 'Merged', color: 'info', icon: 'i-lucide-git-merge' },
  closed: { label: 'Closed', color: 'error', icon: 'i-lucide-git-pull-request-closed' },
}
const detailsLine = computed(() => {
  if (!author.value) return 'Unavailable'
  const n = new Set([...(author.value?.values.reviewers ?? []), ...(p.value?.latestReviews.flatMap(r => r.author?.login ?? []) ?? [])]).size
  return [n ? `${n} reviewer${n === 1 ? '' : 's'}` : '', author.value?.values.labels.join(', ')].filter(Boolean).join(' · ') || 'none'
})
const ago = (iso: string) => shortAgo(Date.parse(iso))

// Keep the previous view (and every editor) mounted while the next read is in flight.
let generation = 0
async function load() {
  const run = ++generation
  reading.value = true
  try {
    await repo.ready()
    if (repo.github.value && 'trouble' in repo.github.value) throw new Error(repo.github.value.trouble)
    const [raw, access] = await Promise.all([
      gh(['pr', 'view', N, '--json', PULL_FIELDS]),
      pullAuthor(repo.run, target, number).catch((e: unknown) => errorText(e)),
    ])
    if (generation !== run) return
    const pull = Pull.parse(JSON.parse(raw))
    if (pull.number !== number || !pull.id || (p.value && p.value.id !== pull.id)) throw new Error('This request no longer matches the open tab.')
    p.value = pull
    emit('look', { title: pull.title, state: pullState(pull) })
    if (typeof access === 'string') error.value = `Couldn’t check permissions: ${access}`
    else if (access.id !== pull.id || access.viewer !== repo.me.value) error.value = 'The GitHub account or request changed. Refresh to check access.'
    else {
      author.value = access
      error.value = ''
    }
    emit('needs', !!repo.me.value && (waitsOn(pull, repo.me.value) || (!error.value && !!author.value?.values.reviewers.includes(repo.me.value))))
    try {
      const items = await pullTimeline(repo.run, pull.id)
      if (generation !== run) return
      activity.value = items
      timelineError.value = ''
    }
    catch (e) {
      if (generation === run) timelineError.value = errorText(e)
    }
  }
  catch (e) {
    if (generation === run) error.value = errorText(e)
  }
  finally {
    if (generation === run) reading.value = false
  }
}
function refresh() {
  if (props.active && !acting.value) void load()
}
async function retry() {
  await repo.loadGithub()
  await load()
}
watch(() => props.active, refresh, { immediate: true })
watch(() => repo.tick.value, refresh)
useEventListener(window, 'focus', refresh)
onBeforeUnmount(() => generation++)

async function act(what: string, fn: () => Promise<unknown>, options?: ActOptions): Promise<boolean> {
  if (busy.value) return false
  acting.value = true
  generation++
  try {
    const ok = await repo.act(what, fn, options)
    await Promise.all([load(), repo.loadBranchPull()])
    return ok
  }
  finally { acting.value = false }
}
async function fresh(permission?: keyof Author['can']) {
  const a = await pullAuthor(repo.run, target, number)
  if (a.id !== p.value?.id || a.viewer !== author.value?.viewer || a.viewer !== repo.me.value || a.isArchived || (permission && !a.can[permission])) {
    throw new Error('The account, request or permission changed. Refresh and check before trying again.')
  }
  return a
}

const missing = shallowRef(props.missing)
watch(() => props.missing, value => (missing.value = value))
function recover() {
  return act(`finish setting up #${N}`, async () => {
    await fresh()
    const rest = await applyPullMetadata(repo.run, target, number, missing.value!)
    missing.value = rest
    if (rest.length) throw new Error(`Created #${N}. ${rest.length} detail changes still need attention.`)
    emit('recovered')
  })
}
const detailsMounted = ref(false)
const detailsDirty = ref(false)
const reviewDirty = ref(false)
const finishDirty = ref(false)
async function saveDetail(field: Detail, before: string[], after: string[], milestones: PullChoices['milestones']) {
  return act(`change ${field} on #${N}`, async () => {
    const a = await fresh(field)
    if (sameValues(a.values[field], after)) return
    if (!sameValues(a.values[field], before)) throw new Error(`The ${field} changed on GitHub. Check both versions in Details.`)
    const edits = detailEdits(number, field, before, after, milestones)
    for (const [i, args] of edits.entries()) {
      try {
        await gh(args)
      }
      catch (e) {
        if (i) throw new Error(`Added the review requests. Couldn’t remove the others: ${errorText(e)}`, { cause: e })
        throw e
      }
    }
  })
}

type Draft = { before: string, text: string }
const title = ref<Draft>()
const description = ref<Draft>()
const issueNumber = ref('')
const closes = ref(false)
const issue = computed(() => {
  const n = Number(issueNumber.value.replace(/^#/, ''))
  return /^#?\d+$/.test(issueNumber.value) && Number.isSafeInteger(n) && n > 0 && n !== number ? n : undefined
})
function linkIssue() {
  if (!description.value || !issue.value || busy.value) return
  description.value.text += `${description.value.text ? '\n\n' : ''}${closes.value ? 'Closes' : 'Refs'} #${issue.value}`
  issueNumber.value = ''
  closes.value = false
}
function cancelBody() {
  description.value = undefined
  issueNumber.value = ''
  closes.value = false
}
async function saveText(field: 'body' | 'title') {
  const draft = field === 'title' ? title.value! : description.value!
  const text = field === 'title' ? draft.text.trim() : draft.text
  const ok = await act(`change the ${field === 'title' ? 'title' : 'description'} of #${N}`, async () => {
    const a = await fresh('edit')
    const state = editState(draft.before, a[field], text)
    if (state === 'conflict') throw new Error('This changed on GitHub. Check both versions before saving.')
    if (state === 'save') await gh(['api', `repos/{owner}/{repo}/pulls/${N}`, '-X', 'PATCH', '-f', `${field}=${text}`])
  })
  if (ok) {
    if (field === 'title') title.value = undefined
    else cancelBody()
  }
}

const baseOpen = ref(false)
function changeBase(base: string, sha: string, before: string, head: string) {
  return act(`change the base of #${N}`, async () => {
    const [a, tip] = await Promise.all([fresh('base'), branchTip(repo.run, base)])
    if (a.base !== before || a.head !== head || tip !== sha) throw new Error('The comparison changed. Review it again before changing the base.')
    await gh(['pr', 'edit', N, '--base', base])
  })
}
function changeState(action: 'ready' | 'reopen') {
  const { isDraft, headRefOid } = p.value!
  return act(action === 'reopen' ? `reopen #${N}` : `mark #${N} ${isDraft ? 'ready' : 'as draft'}`, async () => {
    const a = await fresh(action)
    if (a.head !== headRefOid || a.isDraft !== isDraft) throw new Error('The request changed. Check it before trying again.')
    await gh(['pr', action, N, ...(action === 'ready' && !isDraft ? ['--undo'] : [])])
  })
}
const closeOpen = ref(false)
const closeText = ref('')
const closeHead = ref('')
const comment = ref('')
const edit = ref<Draft & { id: string }>()
const edited = computed(() => edit.value ? activity.value.find(e => e.id === edit.value?.id)?.comment : undefined)
const commentsAllowed = computed(() => !!can.value?.comment && !timelineError.value && !reading.value)
// On a lost POST response, check for a newly published copy before offering to send again.
const uncertain = new Map<boolean, { text: string, known: Set<string> }>()
async function post(text: string, closing: boolean) {
  const prior = uncertain.get(closing)
  if (prior?.text === text) {
    const now = await pullTimeline(repo.run, p.value!.id)
    if (now.some(e => e.comment?.viewerDidAuthor && e.body === text && !prior.known.has(e.id))) {
      uncertain.delete(closing)
      return
    }
  }
  uncertain.set(closing, { text, known: new Set(activity.value.map(e => e.id)) })
  await gh(['api', `repos/{owner}/{repo}/issues/${N}/comments`, '-X', 'POST', '-f', `body=${text}`])
  uncertain.delete(closing)
}
async function send(closing = false) {
  const input = closing ? closeText : comment
  const text = input.value.trim()
  if (!commentsAllowed.value || !text) return
  if (await act(`comment on #${N}`, async () => {
    await fresh('comment')
    await post(text, closing)
  })) input.value = ''
}
async function close() {
  const text = closeText.value.trim()
  const ok = await act(`close #${N}`, async () => {
    const a = await fresh('close')
    if (a.head !== closeHead.value) throw new Error('New commits arrived. Check the request again before closing.')
    if (text && !a.can.comment) throw new Error('You can’t leave a closing comment here.')
    await gh(['pr', 'close', N])
    closeOpen.value = false
    if (text) {
      try {
        await post(text, true)
      }
      catch (e) {
        throw new Error(`Closed #${N}. Couldn’t confirm the comment: ${errorText(e)}`, { cause: e })
      }
    }
  })
  if (ok) closeText.value = ''
  if (!open.value) closeOpen.value = false
}
async function saveComment() {
  const d = edit.value!
  if (await act(`edit a comment on #${N}`, async () => {
    const a = await fresh()
    const c = await readComment(repo.run, a.id, d.id)
    if (!c.viewerCanUpdate) throw new Error('You can no longer edit this comment.')
    const state = editState(d.before, c.body, d.text)
    if (state === 'conflict') throw new Error('This comment changed. Check both versions before saving.')
    if (state === 'save') await gh(editCommentArgs(d.id, d.text))
  })) edit.value = undefined
}
async function remove(c: PullComment) {
  if (!await repo.ask({ title: `Delete ${c.author?.login ?? 'someone'}’s comment on #${N}?`, description: `${c.createdAt}\n\n${c.body}`, action: 'Delete on GitHub' })) return
  await act(`delete a comment on #${N}`, async () => {
    const a = await fresh()
    const current = await readComment(repo.run, a.id, c.id)
    if (!current.viewerCanDelete || current.body !== c.body) throw new Error('The comment or permission changed. Review it before deleting.')
    await gh(deleteCommentArgs(c.id))
  })
}
function commentMenu(c: PullComment): MenuItems {
  const items: ContextMenuItem[] = [copyItem('Copy', c.body)]
  if (can.value && !author.value?.isArchived && !timelineError.value) {
    if (c.viewerCanUpdate) items.push({ label: 'Edit', icon: 'i-lucide-pencil', disabled: busy.value || !!edit.value, onSelect: () => (edit.value = { id: c.id, before: c.body, text: c.body }) })
    if (c.viewerCanDelete) items.push({ label: 'Delete…', icon: 'i-lucide-trash', color: 'error', disabled: busy.value || edit.value?.id === c.id, onSelect: () => void remove(c) })
  }
  return [items]
}
const more = computed((): DropdownMenuItem[][] => {
  const actions: DropdownMenuItem[] = []
  if (open.value) {
    actions.push(
      { label: 'Edit title', icon: 'i-lucide-pencil', disabled: !can.value?.edit || !!title.value, onSelect: () => { title.value = { before: p.value!.title, text: p.value!.title } } },
      { label: 'Change base…', disabled: !can.value?.base, onSelect: () => { baseOpen.value = true } },
      { label: p.value!.isDraft ? 'Mark ready' : 'Return to draft', disabled: !can.value?.ready, onSelect: () => void changeState('ready') },
      { label: 'Close…', color: 'error', disabled: !can.value?.close, onSelect: () => {
        closeHead.value = p.value!.headRefOid
        closeOpen.value = true
      } },
    )
  }
  if (p.value?.state === 'CLOSED') actions.push({ label: 'Reopen', disabled: !can.value?.reopen, onSelect: () => void changeState('reopen') })
  return [actions, [{ label: 'Open on GitHub', icon: 'i-lucide-external-link', onSelect: () => openUrl(url) }, copyItem('Copy link', url)]]
})
async function showCommit(sha: string) {
  const local = await repo.run.git(['cat-file', '-e', `${sha}^{commit}`]).then(() => true, () => false)
  if (local) openCommit(sha, target)
  else await openUrl(`${url}/commits/${sha}`)
}
function showSource(source: NonNullable<Activity['source']>) {
  const other = { ...target, slug: source.slug }
  if (source.pull) openPull(source.number, other)
  else openIssue(source.number, other)
}
const commits = computed(() => activity.value.filter(t => t.commit))
const dirty = computed(() => !!(detailsDirty.value || finishDirty.value || reviewDirty.value || title.value || description.value || edit.value || comment.value || closeText.value || missing.value?.length))
watch(dirty, on => emit('dirty', on), { immediate: true, flush: 'sync' })
</script>

<template>
  <div class="tab-pane wrap-anywhere">
    <div
      v-if="error"
      role="alert"
      class="mx-3.5 mb-1 max-h-24 overflow-y-auto text-xs text-error"
    >
      {{ error }}
      <UButton
        label="Refresh"
        size="xs"
        variant="link"
        :disabled="busy || reading"
        @click="retry"
      />
    </div>
    <USkeleton
      v-if="!p && !error"
      class="mx-3.5 h-24"
    />
    <template v-if="p">
      <div class="tab-top max-h-[45%] overflow-y-auto">
        <div>
          <div class="flex items-start gap-1">
            <button
              type="button"
              class="min-w-0 flex-1 text-left text-base font-semibold text-highlighted enabled:hover:underline"
              :disabled="busy || !can?.edit || !!title"
              :title="can?.edit ? 'Edit title' : 'Title is read-only'"
              @click="title = { before: p.title, text: p.title }"
            >
              <span class="num font-normal text-muted">#{{ number }}</span> {{ p.title }}
            </button>
            <UDropdownMenu
              :items="more"
              :content="{ align: 'end' }"
            >
              <UButton
                icon="i-lucide-ellipsis"
                size="xs"
                variant="ghost"
                color="neutral"
                aria-label="More"
                :disabled="busy"
              />
            </UDropdownMenu>
          </div>
          <p class="text-xs text-muted">
            <UBadge
              v-bind="BADGE[pullState(p)]"
              variant="subtle"
              size="sm"
              class="me-1"
            />
            {{ p.author?.login ?? 'Someone' }} · {{ p.isCrossRepository ? `${p.headRepositoryOwner?.login ?? 'deleted fork'}:` : '' }}{{ p.headRefName }} →
            <button
              type="button"
              class="text-highlighted enabled:hover:underline"
              :disabled="busy || !can?.base"
              :title="can?.base ? 'Change base' : 'Base is read-only'"
              @click="baseOpen = true"
            >
              {{ target.slug }}:{{ p.baseRefName }}
            </button>
          </p>
          <p class="mt-1 text-xs text-dimmed">
            {{ repo.me.value ? `Signed in as ${repo.me.value}` : 'Sign in to GitHub to make changes.' }}
            <span v-if="author?.isArchived"> · Archived, read-only</span>
            <span v-else-if="open && can && !can.edit"> · Title and description are read-only</span>
            <span v-else-if="p.state === 'CLOSED' && can && !can.reopen"> · No permission to reopen</span>
          </p>
        </div>
        <div
          ref="toolbar"
          class="flex flex-wrap items-center gap-1"
        />
      </div>
      <div
        v-fade-edges
        class="tab-scroll"
      >
        <div class="flex min-w-0 flex-col gap-4">
          <div
            v-if="missing?.length"
            class="tab-card text-xs text-warning"
          >
            Created #{{ number }}. Still missing: {{ missing.map(a => a.at(-1)).join(', ') }}.
            <UButton
              label="Retry missing details"
              size="xs"
              :disabled="busy || !can"
              @click="recover"
            />
          </div>
          <GitPullFinish
            :session="session"
            :repo="repo"
            :target="target"
            :pull="p"
            :active="active"
            :act="act"
            :toolbar="toolbar"
            @refresh="refresh"
            @dirty="finishDirty = $event"
          />
          <details
            class="group"
            @toggle="detailsMounted = true"
          >
            <summary class="side-sec flex cursor-pointer items-center gap-2 text-[13px]">
              Details <span class="ms-auto max-w-[55%] truncate text-xs text-dimmed">{{ detailsDirty ? 'Unsaved' : detailsLine }}</span>
              <UIcon
                name="i-lucide-chevron-right"
                class="size-3.5 group-open:rotate-90"
              />
            </summary>
            <div class="tab-card">
              <GitPullDetails
                v-if="detailsMounted"
                :repo="repo"
                :pull="p"
                :target="target"
                :author="author"
                kind="pr"
                :editable="open && !!can"
                :save="saveDetail"
                @dirty="detailsDirty = $event"
              />
            </div>
          </details>
          <SideSection
            title="Description"
            open
          >
            <div class="tab-card">
              <GitPullText
                v-if="description"
                v-model="description.text"
                field="Description"
                :before="description.before"
                :current="p.body"
                :busy="busy"
                :allowed="!!can?.edit"
                :blocked="!!issueNumber"
                @cancel="cancelBody"
                @save="saveText('body')"
                @reapply="description.before = p.body"
              >
                <div class="flex flex-wrap items-center gap-1">
                  <UInput
                    v-model="issueNumber"
                    placeholder="#123"
                    aria-label="Link issue number"
                    class="w-20"
                    size="xs"
                    :disabled="busy"
                    @keydown.enter.prevent="linkIssue"
                  />
                  <UCheckbox
                    v-model="closes"
                    label="Close on merge"
                    size="xs"
                    :disabled="busy"
                  />
                  <UButton
                    :label="closes ? 'Add Closes' : 'Add reference'"
                    variant="outline"
                    size="xs"
                    :disabled="busy || !issue"
                    @click="linkIssue"
                  />
                </div>
                <p
                  v-if="issueNumber"
                  class="side-note"
                >
                  {{ issue ? 'Add the reference or clear the number before saving.' : 'Enter a different issue number, for example #123.' }}
                </p>
              </GitPullText>
              <template v-else>
                <GitPullMarkdown
                  v-if="p.body.trim()"
                  :value="p.body"
                  :target="target"
                />
                <p
                  v-else
                  class="side-note"
                >
                  No description.
                </p>
                <UButton
                  v-if="can?.edit"
                  label="Edit"
                  icon="i-lucide-pencil"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  class="-ms-2 mt-1"
                  :disabled="busy"
                  @click="description = { before: p.body, text: p.body }"
                />
              </template>
            </div>
          </SideSection>
          <SideSection
            title="Conversation"
            :summary="String(activity.length)"
            open
          >
            <div class="tab-card">
              <p
                v-if="timelineError"
                class="text-xs text-error"
              >
                Couldn’t refresh the conversation: {{ timelineError }}
                <UButton
                  label="Retry"
                  variant="link"
                  size="xs"
                  :disabled="busy || reading"
                  @click="load"
                />
              </p>
              <p
                v-else-if="!activity.length"
                class="side-note"
              >
                {{ reading ? 'Reading conversation…' : 'No activity yet.' }}
              </p>
              <div
                v-for="t in activity"
                :key="t.id"
                v-menu="() => t.comment ? commentMenu(t.comment) : []"
                class="talk flex flex-col gap-1"
              >
                <p class="flex flex-wrap items-center gap-1 text-xs text-muted">
                  <span class="text-highlighted">{{ t.comment?.viewerDidAuthor ? 'You' : t.who }}</span>
                  <button
                    v-if="t.review"
                    type="button"
                    class="underline"
                    title="Open review on GitHub"
                    @click="openUrl(`${url}#pullrequestreview-${t.review}`)"
                  >
                    {{ t.action }}
                  </button>
                  <span v-else>{{ t.action }}</span>
                  <button
                    v-if="t.source"
                    type="button"
                    class="underline"
                    @click="showSource(t.source)"
                  >
                    {{ t.source.slug }}#{{ t.source.number }}
                  </button>
                  <span :title="t.when">· {{ ago(t.when) }}</span>
                  <UDropdownMenu
                    v-if="t.comment"
                    :items="commentMenu(t.comment)"
                    :content="{ align: 'end' }"
                  >
                    <UButton
                      icon="i-lucide-ellipsis"
                      size="xs"
                      variant="ghost"
                      color="neutral"
                      class="ms-auto -my-1"
                      aria-label="Comment actions"
                    />
                  </UDropdownMenu>
                </p>
                <button
                  v-if="t.commit"
                  type="button"
                  class="text-left text-xs hover:underline"
                  @click="showCommit(t.commit.oid)"
                >
                  {{ t.commit.oid.slice(0, 7) }} · {{ t.commit.messageHeadline }}
                </button>
                <GitPullText
                  v-else-if="edit && edit.id === t.id"
                  v-model="edit.text"
                  field="Comment"
                  :before="edit.before"
                  :current="edited?.body"
                  :busy="busy"
                  :allowed="!!can && !author?.isArchived && !timelineError && !!edited?.viewerCanUpdate"
                  @save="saveComment"
                  @cancel="edit = undefined"
                  @reapply="edit.before = edited!.body"
                />
                <GitPullMarkdown
                  v-else-if="t.body?.trim()"
                  :value="t.body"
                  :target="target"
                />
              </div>
              <GitPullText
                v-if="edit && !edited"
                v-model="edit.text"
                field="Comment"
                :before="edit.before"
                :busy="busy"
                :allowed="false"
                @cancel="edit = undefined"
              />
              <div
                v-if="closeText && !closeOpen"
                class="mt-2 flex flex-col gap-2 text-xs"
              >
                <p>Unsent closing comment. Posting it here won’t change the request’s state.</p>
                <UTextarea
                  v-model="closeText"
                  aria-label="Closing comment"
                  :disabled="busy"
                />
                <div class="flex gap-2">
                  <UButton
                    label="Discard"
                    size="xs"
                    variant="ghost"
                    :disabled="busy"
                    @click="closeText = ''"
                  />
                  <UButton
                    label="Post comment"
                    size="xs"
                    :disabled="!commentsAllowed || busy"
                    @click="send(true)"
                  />
                </div>
              </div>
            </div>
          </SideSection>
          <SideSection
            title="Commits"
            :summary="String(author?.count ?? commits.length)"
          >
            <div class="tab-card list">
              <p
                v-if="timelineError || (author && commits.length < author.count)"
                class="side-note"
              >
                {{ reading ? 'Reading commits…' : `GitHub returned ${commits.length} of ${author?.count ?? 'unknown'} commits in the timeline.` }}
              </p>
              <button
                v-for="t in commits"
                :key="t.id"
                type="button"
                class="flex w-full flex-col rounded-md p-1 text-left text-[13px] hover:bg-elevated"
                @click="showCommit(t.commit!.oid)"
              >
                <span class="w-full truncate">{{ t.commit!.messageHeadline }}</span>
                <span class="w-full truncate text-xs text-dimmed">{{ t.who }} · {{ ago(t.when) }} · {{ t.commit!.oid.slice(0, 7) }}</span>
              </button>
            </div>
          </SideSection>
          <GitPullReview
            :session="session"
            :repo="repo"
            :target="target"
            :pull="p"
            :active="active"
            :act="act"
            @refresh="refresh"
            @dirty="reviewDirty = $event"
          />
        </div>
      </div>
      <form
        class="dock-card"
        aria-label="Comment"
        @submit.prevent="send()"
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
          :disabled="busy || !can?.comment"
          @keydown.meta.enter.prevent="send()"
        />
        <div class="flex items-center justify-end gap-1">
          <span
            v-if="!can?.comment"
            class="me-auto text-xs text-muted"
          >{{ author?.locked ? 'Conversation locked' : 'Commenting unavailable' }}</span>
          <UButton
            type="submit"
            label="Comment"
            size="xs"
            :disabled="!commentsAllowed || busy || !comment.trim()"
          />
        </div>
      </form>
      <UModal
        :open="!!title && active"
        title="Edit title"
        :dismissible="false"
        :close="false"
      >
        <template #body>
          <GitPullText
            v-if="title"
            v-model="title.text"
            field="Title"
            :before="title.before"
            :current="p.title"
            :busy="busy"
            :allowed="!!can?.edit"
            @cancel="title = undefined"
            @save="saveText('title')"
            @reapply="title.before = p.title"
          />
        </template>
      </UModal>
      <GitPullBase
        v-if="baseOpen"
        :repo="repo"
        :target="target"
        :pull="p"
        :busy="busy"
        :allowed="!!can?.base"
        :save="changeBase"
        @close="baseOpen = false"
      />
      <UModal
        v-model:open="closeOpen"
        :title="`Close ${target.slug}#${N}?`"
        description="The branch stays. An optional comment will be published after closing."
      >
        <template #body>
          <form
            class="flex flex-col gap-3"
            @submit.prevent="close"
          >
            <UTextarea
              v-model="closeText"
              placeholder="Optional comment"
              aria-label="Closing comment"
              :rows="3"
              autoresize
              :maxrows="10"
              autofocus
              class="w-full"
              :disabled="busy || !can?.comment"
            />
            <UButton
              type="submit"
              label="Close pull request"
              color="error"
              class="self-end"
              :disabled="busy || !can?.close || (!!closeText && !commentsAllowed)"
            />
          </form>
        </template>
      </UModal>
    </template>
  </div>
</template>

<style scoped>
.talk + .talk { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--ui-border-muted); }
</style>
