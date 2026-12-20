<script setup lang="ts">
import type { Repo } from '~/composables/useRepo'
import type { ConflictFile, ConflictList, ConflictRead, Resolution } from '~/utils/omp/conflicts'
import type { MergeDraft } from '~/utils/omp/merge-editor'
import { checkFinish, conflictSources } from '~/utils/omp/conflicts'
import { operationArgs } from '~/utils/omp/repo'
import { errorText } from '~/utils/background'
import { baseName } from '~/utils/paths'

const { repo } = defineProps<{ repo: Repo }>()
const { session, conflicts, busy } = repo
const { showing, folder, stops } = conflicts
const ui = useUi()
const stop = computed(() => showing.value?.stop)
const list = computed(() => stop.value?.list)
const sources = computed(() => list.value && conflictSources(list.value, !!stop.value?.stash))
const sides = computed(() => {
  const s = sources.value!
  return [
    { id: s.local, name: s.localLabel, title: list.value?.operation === 'unmerged-index' ? s.localLabel : 'local file' },
    { id: s.local === 'ours' ? 'theirs' as const : 'ours' as const, name: s.incomingLabel, title: list.value?.operation === 'unmerged-index' ? s.incomingLabel : 'incoming file' },
  ]
})
const description = computed(() => list.value && `${sources.value!.name} · ${list.value.root}`)
const selected = shallowRef<ConflictFile>()
const read = shallowRef<ConflictRead>()
const editing = ref(false)
const loading = ref(false)
const error = ref('')
const changed = ref('')
const replacement = shallowRef<ConflictRead>()
const patch = ref('')
const panel = useTemplateRef<HTMLElement>('panel')
const confirm = shallowRef<{ title: string, detail: string, action: string, run: () => void }>()
const active = computed(() => list.value?.files.find(f => f.path === selected.value?.path))
const finished = shallowReactive(new Map<string, ConflictFile[]>())
const done = computed(() => (list.value && finished.get(list.value.step)?.filter(f => !list.value!.files.some(r => r.path === f.path))) ?? [])
const rows = computed(() => [...(list.value?.files ?? []), ...done.value])
const drafts = shallowReactive(new Map<string, { target: ReturnType<typeof target>, read: ConflictRead, draft: MergeDraft }>())
const retries = shallowReactive(new Map<string, string>())
const key = (l: ConflictList, path: string) => `${l.step}\0${path}`
const id = computed(() => list.value && selected.value ? key(list.value, selected.value.path) : '')
const retry = computed(() => retries.get(id.value))
const draft = computed(() => drafts.get(id.value))
const detached = computed(() => [...drafts].filter(([, d]) => ![...stops.values()].some(s => s.list.step === d.target.step && s.list.files.some(f => f.path === d.target.path))))
function target(l: ConflictList, file: ConflictFile) {
  return { root: l.root, step: l.step, path: file.path, file }
}
function remember(value: MergeDraft) {
  const t = target(list.value!, selected.value!)
  drafts.set(id.value, { target: t, read: read.value!, draft: value })
  session.gitDrafts.add(`/merge/${t.root}/${t.path}`)
}
function forget(k: string) {
  const d = drafts.get(k)
  if (!d) return
  drafts.delete(k)
  const { root, path } = d.target
  if (![...drafts.values()].some(x => x.target.root === root && x.target.path === path)) session.gitDrafts.delete(`/merge/${root}/${path}`)
}
function discard(k: string) {
  const d = drafts.get(k)!
  confirm.value = { title: 'Discard this merge draft?', detail: `${d.target.root} · ${d.target.path}\nThe working file and index stay as they are.`, action: 'Discard draft', run: () => {
    forget(k)
    if (id.value === k && selected.value) void select(selected.value)
  } }
}
function askOmp() {
  const path = JSON.stringify(`${list.value!.root}/${selected.value!.path}`)
  ui.composerInsert.value = { text: `Help me resolve the Git conflict in ${path}.`, append: true, seq: (ui.composerInsert.value?.seq ?? 0) + 1 }
  showing.value = undefined
}
function back() {
  editing.value = false
  nextTick(() => panel.value?.querySelector<HTMLElement>('[aria-selected=true]')?.focus())
}
function close() {
  if (busy.value) return
  if (editing.value) back()
  else showing.value = undefined
}
let request = 0
watch(showing, (value) => {
  request++
  confirm.value = undefined
  selected.value = read.value = undefined
  error.value = changed.value = patch.value = ''
  editing.value = loading.value = false
  if (!value) return
  const files = value.stop.list.files
  const file = files.find(f => f.path === value.path) ?? files[0] ?? done.value[0]
  if (file) void select(file, value.merge)
}, { immediate: true })

async function differences(old: ConflictRead, now: ConflictRead) {
  if (old.working === undefined || now.working === undefined) return 'The working file, permissions or index changed.'
  const { createTwoFilesPatch } = await import('diff')
  return createTwoFilesPatch('When opened', 'Working copy now', old.working, now.working, '', '', { context: 3, timeout: 150 }) ?? 'The working file changed substantially.'
}
async function select(file: ConflictFile, merge = false) {
  const l = list.value!
  const n = ++request
  selected.value = file
  editing.value = false
  read.value = draft.value?.read
  error.value = changed.value = patch.value = ''
  replacement.value = undefined
  loading.value = true
  try {
    if (!active.value) {
      const r = await session.gitRun('git', ['--literal-pathspecs', 'diff', '--cached', '--no-ext-diff', '--no-textconv', '--', file.path], l.root)
      if (n === request) patch.value = r.code ? r.err : r.cut ? 'This diff is too large to display.' : r.out || 'No staged difference from HEAD.'
      return
    }
    const fresh = await session.gitConflictRead(target(l, file))
    if (n !== request) return
    if (retry.value && retry.value !== fresh.token) {
      retries.delete(id.value)
      changed.value = 'The file changed after saving. Review the new working copy before staging it.'
    }
    if (read.value && read.value.token !== fresh.token && !retry.value) {
      const diff = await differences(read.value, fresh)
      if (n === request) {
        changed.value = diff
        const old = draft.value?.target.file
        if (old && JSON.stringify(old) !== JSON.stringify(file)) {
          changed.value = `The index stages changed:\n${old.ours?.oid} / ${old.theirs?.oid}\n→ ${file.ours?.oid} / ${file.theirs?.oid}\n${diff}`
        }
        else replacement.value = fresh
      }
    }
    else if (!draft.value || retry.value) read.value = fresh
    if (n === request && merge && read.value?.input && !retry.value && !changed.value) editing.value = true
  }
  catch (e) { if (n === request) error.value = errorText(e) }
  finally { if (n === request) loading.value = false }
}
function move(i: number) {
  const file = rows.value[i]
  if (file && !busy.value) {
    void select(file)
    back()
  }
}
function actionFor(side: typeof sides.value[number]) {
  const f = active.value!
  if (!f[side.id]) return 'Accept deletion'
  if (!f.ours || !f.theirs) return 'Keep file'
  return `Accept ${side.title}`
}
function askChoice(choice: Exclude<Resolution, 'result'>, label: string) {
  const f = active.value!
  const source = sides.value.find(s => s.id === choice)
  const effect = source ? `Source: ${source.name}. ${f[source.id] ? 'Replace the entire file' : 'Delete the file'} and stage it. This discards working edits and all changes unique to the other side, even clean ones.` : 'Stage the file exactly as it is on disk, including any remaining conflict markers, or record its deletion.'
  confirm.value = { title: `${label}?`, detail: `${list.value!.root}\n${f.original ? `${f.original} → ` : ''}${f.path}\n${effect}${draft.value ? ' Your unsaved merge draft will be discarded.' : ''}`, action: label, run: () => void save(choice) }
}
function keepDraft() {
  const fresh = replacement.value
  if (!fresh?.input || !draft.value) return
  confirm.value = {
    title: 'Keep this draft instead of the new edits?',
    detail: `${selected.value!.path}\nThe next Apply will replace the working copy you just compared. Nothing is written yet.`,
    action: 'Keep draft', run: () => {
      read.value = { ...fresh, input: draft.value!.read.input }
      remember(draft.value!.draft)
      changed.value = error.value = ''
      replacement.value = undefined
    },
  }
}
function apply(text: string, next: boolean) {
  if (changed.value) {
    error.value = 'Review the changes above. Keep or discard this draft before applying.'
    return
  }
  const f = active.value!
  if (f.original) confirm.value = { title: 'Apply to the renamed file?', detail: `${list.value!.root}\n${f.original} → ${f.path}`, action: 'Apply and stage', run: () => void save('result', text, next) }
  else void save('result', text, next)
}
async function save(choice: Resolution, text?: string, next = false) {
  const s = stop.value, f = active.value, opened = read.value, k = id.value
  if (!s || !f || !opened || busy.value || changed.value || folder.value !== s.folder) return
  const l = s.list
  error.value = ''
  if (text !== undefined && new TextEncoder().encode(JSON.stringify(text)).length > 700000) {
    error.value = 'The result is too large to send. Save it externally, refresh and mark the working copy resolved.'
    return
  }
  const snapshot = target(l, f)
  try {
    await repo.act(`resolve ${f.path}`, async () => {
      const result = await session.gitConflictSave({ ...snapshot, token: retry.value ?? opened.token, choice, text })
      if (!result.staged) {
        if (result.token) retries.set(k, result.token)
        editing.value = false
        error.value = result.error ?? 'Saved, not staged.'
        return
      }
      retries.delete(k)
      forget(k)
      const after = await session.gitConflicts()
      if (after.files.some(r => r.path === f.path) && after.step === l.step) throw new Error('The file is still unmerged. Refresh and review it again.')
      const prior = finished.get(l.step) ?? []
      finished.set(l.step, [...prior, f])
      const updated = conflicts.update(s.folder, after)
      if (showing.value?.stop !== s) return
      const following = after.files[l.files.indexOf(f)] ?? after.files[0]
      showing.value = updated && { stop: updated, path: following?.path ?? f.path, merge: next && !!following }
    }, { files: true, resolving: true, live: `Staging ${f.path}` })
  }
  catch (e) {
    error.value = errorText(e)
    const fresh = await session.gitConflictRead(snapshot).catch(() => undefined)
    if (id.value === k && fresh && fresh.token !== opened.token) {
      const diff = await differences(opened, fresh)
      if (id.value === k) {
        changed.value = diff
        replacement.value = fresh
      }
    }
  }
}

async function finish(action: 'continue' | 'abort') {
  const s = stop.value!
  const l = s.list
  const op = l.operation
  if (op === 'unmerged-index') return
  error.value = ''
  try {
    await repo.act(`${action} ${op}`, async () => {
      const before = await session.gitConflicts()
      checkFinish(l, before, action)
      let failure: unknown
      try {
        await repo.run.git(operationArgs(op, action), l.root)
      }
      catch (e) { failure = e }
      const after = await session.gitConflicts()
      const updated = conflicts.update(s.folder, after)
      if (after.step !== l.step || !updated) {
        finished.delete(l.step)
        if (showing.value?.stop === s) showing.value = updated && { stop: updated }
      }
      if (failure && (!after.files.length || after.step === l.step)) throw failure
    }, { files: true, resolving: true, live: action === 'abort' ? `Aborting ${op}` : `Continuing ${op}` })
  }
  catch (e) { error.value = errorText(e) }
}
function abort() {
  const l = list.value!
  confirm.value = { title: `Abort ${l.operation}?`, detail: `${l.root}\nGit will try to restore the state before this ${l.operation}. Resolutions and edits made since it started may be lost.`, action: `Abort ${l.operation}`, run: () => void finish('abort') }
}
function accept() {
  const action = confirm.value
  confirm.value = undefined
  action?.run()
}
</script>

<template>
  <details
    v-for="[k, d] in detached"
    :key="k"
    class="text-sm"
  >
    <summary class="cursor-pointer text-warning wrap-anywhere">
      Merge draft from an earlier step · {{ d.target.root }}/{{ d.target.path }}
    </summary>
    <pre class="max-h-64 overflow-auto text-xs">{{ d.draft.text }}</pre>
    <UButton
      label="Discard draft…"
      size="xs"
      variant="ghost"
      @click="discard(k)"
    />
  </details>
  <UModal
    :open="!!showing"
    :fullscreen="editing"
    :dismissible="!busy"
    :close="!busy && !editing"
    :title="editing ? 'Merge file' : 'Resolve conflicts'"
    :description="description"
    :ui="editing ? { header: 'sr-only', body: 'min-h-0 overflow-hidden p-0 sm:p-0 flex flex-col' } : { content: 'max-w-4xl', header: 'py-4', description: 'break-all', body: 'p-0 sm:p-0' }"
    @update:open="!$event && close()"
  >
    <template #body>
      <div
        v-if="error || changed"
        role="alert"
        class="max-h-[32vh] shrink-0 overflow-auto bg-error/5 p-3 text-sm text-error"
      >
        <p>{{ error || 'The working copy changed. Your draft is still here.' }}</p>
        <pre
          v-if="changed"
          class="max-h-[18vh] overflow-auto text-xs"
        >{{ changed }}</pre>
        <UButton
          v-if="changed && replacement?.input && draft"
          label="Keep draft instead…"
          variant="link"
          size="xs"
          :disabled="busy"
          @click="keepDraft"
        />
        <UButton
          v-if="changed && draft"
          label="Discard draft…"
          variant="link"
          size="xs"
          color="error"
          :disabled="busy"
          @click="discard(id)"
        />
        <UButton
          v-if="!editing"
          label="Refresh files"
          variant="link"
          size="xs"
          :disabled="busy"
          @click="conflicts.open(selected?.path)"
        />
      </div>
      <LazyGitMergeEditor
        v-if="editing && read?.input && selected && list && sources"
        :key="id"
        :root="list.root"
        :path="selected.path"
        :input="read.input"
        :local="sources.local"
        :local-label="sources.localLabel"
        :incoming-label="sources.incomingLabel"
        :busy="busy"
        :next="list.files.length > 1"
        :draft="draft?.draft"
        @draft="remember"
        @back="back"
        @discard="discard(id)"
        @apply="apply"
      />
      <div
        v-else-if="list && stop"
        class="text-sm"
      >
        <div class="flex flex-wrap items-center gap-2 border-b border-muted px-5 py-2 text-xs text-muted">
          <span class="font-medium text-highlighted">{{ done.length }} of {{ rows.length }} resolved</span>
          <span v-if="stop.stash">Your stash stays under Stashed.</span>
          <UButton
            class="ms-auto"
            icon="i-lucide-refresh-cw"
            aria-label="Refresh conflict list"
            size="xs"
            color="neutral"
            variant="ghost"
            :disabled="busy"
            @click="conflicts.open(selected?.path)"
          />
        </div>
        <div class="grid sm:grid-cols-[minmax(13rem,2fr)_3fr]">
          <div
            ref="panel"
            role="listbox"
            aria-label="Conflicted files"
            class="max-h-48 overflow-auto border-b border-muted p-2 sm:max-h-[48vh] sm:border-e sm:border-b-0"
          >
            <button
              v-for="(f, i) in rows"
              :key="f.path"
              type="button"
              role="option"
              :aria-selected="selected?.path === f.path"
              :tabindex="selected?.path === f.path ? 0 : -1"
              :disabled="busy"
              class="flex w-full items-start gap-2 rounded-md p-2 text-start hover:bg-elevated aria-selected:bg-accented"
              @click="select(f)"
              @dblclick="select(f, true)"
              @keydown.enter.prevent="select(f, true)"
              @keydown.up.prevent="move(i - 1)"
              @keydown.down.prevent="move(i + 1)"
              @keydown.home.prevent="move(0)"
              @keydown.end.prevent="move(rows.length - 1)"
            >
              <UIcon
                :name="i >= list.files.length ? 'i-lucide-circle-check' : 'i-lucide-file-diff'"
                class="mt-0.5 size-4 shrink-0"
                :class="i >= list.files.length ? 'text-success' : 'text-warning'"
              />
              <span class="min-w-0 wrap-anywhere">
                <span class="block font-medium">{{ f.original ? `${f.original} → ` : '' }}{{ f.path }}</span>
                <span class="text-xs text-muted">{{ i >= list.files.length ? 'Resolved' : retries.has(key(list, f.path)) ? 'Saved, not staged' : drafts.has(key(list, f.path)) ? 'Unsaved draft' : f.kind }}</span>
              </span>
            </button>
          </div>
          <div
            v-if="selected"
            class="min-w-0 space-y-3 p-5"
          >
            <p class="font-medium wrap-anywhere text-highlighted">
              {{ baseName(selected.path) }}
            </p>
            <p
              v-if="loading"
              class="text-muted"
            >
              Reading Git stages…
            </p>
            <pre
              v-else-if="patch"
              class="max-h-60 overflow-auto text-xs"
            >{{ patch }}</pre>
            <template v-else-if="read && active">
              <p
                v-if="read.reason"
                class="text-xs wrap-anywhere text-muted"
              >
                {{ read.reason }}
              </p>
              <p
                v-if="read.input?.manual"
                class="text-xs text-warning"
              >
                The working file has edits. Merge starts with that file for manual review.
              </p>
              <div
                v-for="s in sides"
                :key="s.id"
                class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-muted p-3"
              >
                <span class="min-w-0 flex-1 text-xs wrap-anywhere">{{ s.name }}<code class="mt-1 block text-dimmed">{{ active[s.id]?.oid.slice(0, 10) ?? 'Deleted' }}</code></span>
                <img
                  v-if="read[`${s.id}Image`]"
                  :src="read[`${s.id}Image`]"
                  :alt="s.name"
                  class="max-h-16 max-w-20 object-contain"
                >
                <UButton
                  v-if="!read.blocked && !retry"
                  :label="`${actionFor(s)}…`"
                  size="xs"
                  color="neutral"
                  variant="outline"
                  :disabled="busy || !!changed"
                  @click="askChoice(s.id, actionFor(s))"
                />
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <UButton
                  v-if="retry"
                  label="Retry staging"
                  :disabled="busy || !!changed"
                  size="sm"
                  @click="save('working')"
                />
                <template v-else-if="!read.blocked">
                  <UButton
                    v-if="read.input"
                    :label="draft ? 'Resume merge…' : 'Merge…'"
                    icon="i-lucide-columns-3"
                    size="sm"
                    :disabled="busy"
                    @click="editing = true"
                  />
                  <UButton
                    label="Mark resolved…"
                    size="xs"
                    color="neutral"
                    variant="ghost"
                    :disabled="busy || !!changed"
                    @click="askChoice('working', 'Mark resolved')"
                  />
                </template>
                <UButton
                  v-if="draft"
                  label="Discard draft…"
                  variant="ghost"
                  size="xs"
                  color="error"
                  :disabled="busy"
                  @click="discard(id)"
                />
                <UButton
                  label="Ask omp…"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  :disabled="busy"
                  @click="askOmp"
                />
              </div>
              <details
                v-if="read.working !== undefined"
                class="text-xs text-muted"
              >
                <summary class="cursor-pointer">
                  Working copy
                </summary>
                <pre class="mt-1 max-h-44 overflow-auto">{{ read.working }}</pre>
              </details>
            </template>
          </div>
        </div>
        <div
          v-if="list.operation !== 'unmerged-index'"
          class="space-y-2 border-t border-muted px-5 py-3"
        >
          <details :open="!list.files.length">
            <summary class="cursor-pointer text-xs font-medium">
              Staged for {{ list.operation }} ({{ list.staged.length }}) · check for unrelated changes
            </summary>
            <div class="mt-2 max-h-32 overflow-auto font-mono text-xs wrap-anywhere text-muted">
              <p
                v-for="path in list.staged"
                :key="path"
              >
                {{ path }}
              </p>
              <p v-if="!list.staged.length">
                Nothing staged.
              </p>
            </div>
          </details>
          <div class="flex flex-wrap justify-end gap-2">
            <UButton
              :label="`Abort ${list.operation}…`"
              color="error"
              variant="ghost"
              class="me-auto"
              :disabled="busy"
              @click="abort"
            />
            <UButton
              label="Close"
              variant="ghost"
              color="neutral"
              :disabled="busy"
              @click="close"
            />
            <UButton
              :label="`Continue ${list.operation}`"
              :disabled="busy || !!list.files.length"
              @click="finish('continue')"
            />
          </div>
        </div>
      </div>
    </template>
  </UModal>
  <UModal
    :open="!!confirm"
    :title="confirm?.title"
    :description="confirm?.detail"
    :close="false"
    :ui="{ description: 'whitespace-pre-line wrap-anywhere', footer: 'justify-end' }"
    @update:open="confirm = undefined"
  >
    <template #footer>
      <UButton
        label="Cancel"
        variant="outline"
        color="neutral"
        @click="confirm = undefined"
      />
      <UButton
        :label="confirm?.action"
        color="error"
        @click="accept"
      />
    </template>
  </UModal>
</template>
