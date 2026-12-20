<script setup lang="ts">
import type { ActOptions, Repo } from '~/composables/useRepo'
import { errorText } from '~/utils/background'
import { copyItem, vMenu } from '~/utils/menus'
import type { DiffLine, Hunk } from '~/utils/omp/git'
import type { PullTarget } from '~/utils/omp/pulls'
import type { Pull } from '~/utils/omp/repo'
import { FILE_LIMIT, place, sameRevision, selectLines, suggestion } from '~/utils/omp/pull-review'
import type { Anchor, Patch, PullReview, ReviewFile, ReviewNote } from '~/utils/omp/pull-review'

const props = defineProps<{
  repo: Repo
  target: PullTarget
  pull: Pull
  active: boolean
  api: PullReview
  blocked?: string
  busy: boolean
  count: number
  moving?: { body: string }
  act: (what: string, fn: () => Promise<unknown>, options?: ActOptions) => Promise<boolean>
}>()
const emit = defineEmits<{ dirty: [on: boolean], add: [note: ReviewNote], moved: [to?: Anchor], refresh: [] }>()
const files = shallowRef<ReviewFile[]>([])
const error = ref('')
const loading = ref(false)
const more = ref(true)
const open = ref(false)
const file = shallowRef<ReviewFile>()
const patch = shallowRef<Patch>()
const patchError = ref('')
const limit = ref(500)
const selected = shallowRef<Anchor>()
const text = ref('')
const extend = ref(false)
const first = shallowRef<DiffLine>()
const stale = computed(() => !!selected.value && !sameRevision(selected.value, props.pull))
const hunks = computed(() => {
  if (!patch.value) return []
  let left = limit.value
  const shown: Hunk[] = []
  for (const h of patch.value.hunks) {
    if (left <= 0) break
    shown.push(h.lines.length <= left ? h : { header: h.header, lines: h.lines.slice(0, left) })
    left -= h.lines.length
  }
  return shown
})
const lineCount = computed(() => patch.value?.hunks.reduce((n, h) => n + h.lines.length, 0) ?? 0)
let revision = 0
let page = 1
let patchRead = 0
watch(text, value => emit('dirty', !!value))
watch(() => props.moving, () => {
  if (!text.value) cancel()
})
watch(() => [props.pull.headRefOid, props.pull.baseRefOid], ([head, base], [oldHead, oldBase]) => {
  if (head === oldHead && base === oldBase) return
  revision++
  page = 1
  files.value = []
  error.value = ''
  loading.value = false
  more.value = true
  file.value = undefined
  patch.value = undefined
  patchRead++
  if (open.value && props.active) void nextPage()
})
watch(() => props.active, (active) => {
  if (active && open.value && !files.value.length) void nextPage()
})
function show() {
  open.value = true
  if (!files.value.length && props.active) void nextPage()
}
async function nextPage() {
  if (loading.value || !more.value) return
  const request = revision
  loading.value = true
  error.value = ''
  try {
    const rows = await props.api.files(page)
    if (request !== revision) return
    files.value = files.value.concat(rows)
    page++
    more.value = rows.length === 100 && files.value.length < Math.min(props.pull.changedFiles ?? FILE_LIMIT, FILE_LIMIT)
  }
  catch (e) {
    if (request === revision) error.value = errorText(e)
  }
  finally {
    if (request === revision) loading.value = false
  }
}
async function toggle(f: ReviewFile, index: number) {
  const request = ++patchRead
  file.value = file.value === f && !patchError.value ? undefined : f
  patch.value = undefined
  patchError.value = ''
  limit.value = 500
  if (!file.value) return
  try {
    const result = await props.api.patch(f, index)
    if (request === patchRead) patch.value = result
  }
  catch (e) {
    if (request === patchRead) patchError.value = errorText(e)
  }
}
const rangeError = ref('')
function marked(l: DiffLine) {
  const a = selected.value
  if (!a || a.path !== file.value?.filename || stale.value) return false
  const n = a.side === 'LEFT' ? l.old : l.new
  return n !== undefined && n >= (a.startLine ?? a.line) && n <= a.line
}
async function pick(event: MouseEvent, h: Hunk, l: DiffLine) {
  if (props.busy || !file.value) return
  const from = (event.shiftKey || extend.value) && first.value ? first.value : l
  const anchor = selectLines(props.pull, file.value.filename, h, from, l)
  if (!anchor) {
    rangeError.value = 'Choose lines on the same side in one hunk.'
    return
  }
  if (text.value && selected.value && (!sameRevision(selected.value, anchor) || place(selected.value) !== place(anchor)) && !await props.repo.ask({ title: 'Move this draft?', description: `${place(selected.value)} → ${place(anchor)} at ${anchor.headRefOid.slice(0, 8)}\n${anchor.code}`, action: 'Move draft', safe: true })) return
  first.value = from
  selected.value = anchor
  extend.value = false
  rangeError.value = ''
}
function cancel() {
  text.value = ''
  selected.value = undefined
  first.value = undefined
  extend.value = false
  rangeError.value = ''
}
async function add(now: boolean) {
  const anchor = selected.value
  if (!anchor || !text.value.trim() || props.busy || stale.value) return
  const note = { ...anchor, body: text.value }
  if (now) {
    if (props.blocked || !await props.act('publish your line comment', () => props.api.comment(note))) return
  }
  else emit('add', note)
  cancel()
}
function move() {
  if (!selected.value || stale.value) return
  emit('moved', selected.value)
  cancel()
}
const label = (l: DiffLine) => l.kind === 'del' ? `Comment before, line ${l.old}` : `Comment after, line ${l.new}`
</script>

<template>
  <SideSection
    title="Files"
    :summary="String(pull.changedFiles ?? files.length)"
    :open="!!moving"
  >
    <div
      class="tab-card list space-y-1 text-xs"
      @vue:mounted="show"
      @vue:unmounted="open = false"
    >
      <p class="py-1 text-muted">
        {{ pull.baseRefName }} → {{ pull.headRefName }} · {{ pull.headRefOid.slice(0, 8) }}
      </p>
      <p
        v-if="moving"
        class="text-warning"
      >
        Choose where to move “{{ moving.body }}”.
        <UButton
          label="Cancel move"
          size="xs"
          variant="ghost"
          @click="emit('moved')"
        />
      </p>
      <template
        v-for="(f, i) in files"
        :key="f.filename"
      >
        <button
          v-menu="() => [[{ label: 'Open in a tab', icon: 'i-lucide-panel-top-open', onSelect: () => openDiff(`p:${pull.number}`, f.filename, target) }, copyItem('Copy path', f.filename)]]"
          type="button"
          class="flex w-full items-center gap-2 rounded-md p-1 text-left hover:bg-elevated aria-expanded:bg-elevated"
          :title="f.filename"
          :aria-expanded="file === f"
          @click="toggle(f, i)"
        >
          <span class="min-w-0 flex-1 wrap-anywhere text-[13px]">{{ f.filename }}
            <span
              v-if="f.status !== 'modified'"
              class="block text-xs text-muted"
            >{{ f.status }}{{ f.previous_filename ? ` from ${f.previous_filename}` : '' }}</span>
          </span>
          <span class="num shrink-0"><span class="text-success">+{{ f.additions }}</span> <span class="text-error">−{{ f.deletions }}</span></span>
        </button>
        <div
          v-if="file === f"
          class="space-y-1.5 pb-2"
        >
          <p
            v-if="patchError"
            class="text-error"
          >
            {{ patchError }} Select the file again to retry.
          </p>
          <USkeleton
            v-else-if="!patch"
            class="h-24 w-full"
          />
          <template v-else>
            <p
              v-if="patch.warning"
              class="text-warning"
            >
              {{ patch.warning }}
            </p>
            <template v-if="hunks.length">
              <p class="text-muted">
                Select a line to comment. Shift-select another for a range.
              </p>
              <div class="max-h-96 overflow-auto rounded-lg bg-elevated font-mono leading-relaxed">
                <section
                  v-for="h in hunks"
                  :key="h.header"
                >
                  <div class="sticky left-0 truncate px-2 text-dimmed">
                    {{ h.header }}
                  </div>
                  <button
                    v-for="(l, j) in h.lines"
                    :key="j"
                    type="button"
                    class="line"
                    :class="l.kind"
                    :disabled="busy || l.kind === 'note'"
                    :aria-label="l.kind === 'note' ? undefined : `${label(l)}: ${l.text}`"
                    :aria-pressed="marked(l)"
                    @click="pick($event, h, l)"
                  >
                    <span>{{ l.old }}</span><span>{{ l.new }}</span>{{ l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' ' }}{{ l.text }}
                  </button>
                </section>
                <UButton
                  v-if="lineCount > limit"
                  :label="`Show more lines (${lineCount - limit} left)`"
                  size="xs"
                  variant="ghost"
                  @click="limit += 500"
                />
              </div>
              <p
                v-if="rangeError"
                class="text-warning"
              >
                {{ rangeError }}
              </p>
            </template>
          </template>
        </div>
      </template>
      <p
        v-if="error"
        class="text-error"
      >
        {{ error }}
        <UButton
          label="Refresh"
          size="xs"
          variant="ghost"
          @click="emit('refresh')"
        />
      </p>
      <UButton
        v-if="more"
        :label="error ? 'Retry' : 'Show more files'"
        :loading="loading"
        size="xs"
        variant="ghost"
        @click="nextPage"
      />
      <p
        v-else-if="files.length < (pull.changedFiles ?? 0)"
        class="text-warning"
      >
        GitHub returned {{ files.length }} of {{ pull.changedFiles }} files (limit {{ FILE_LIMIT }}).
      </p>
      <div
        v-if="selected"
        class="sticky bottom-0 space-y-1.5 bg-default py-2"
      >
        <p class="wrap-anywhere">
          {{ place(selected) }} · {{ selected.headRefOid.slice(0, 8) }}
        </p>
        <pre class="max-h-20 overflow-auto rounded-md bg-elevated p-1">{{ selected.code }}</pre>
        <p
          v-if="stale"
          class="text-warning"
        >
          This comparison changed. Select lines in the new diff.
        </p>
        <div class="flex flex-wrap items-center gap-1">
          <UButton
            :label="extend ? 'Pick the other end' : 'Select range'"
            :variant="extend ? 'soft' : 'ghost'"
            :disabled="busy || stale"
            size="xs"
            @click="extend = !extend"
          />
          <UButton
            v-if="!moving && selected.side === 'RIGHT'"
            label="Suggest change"
            size="xs"
            variant="ghost"
            :disabled="busy || stale"
            @click="text += `${text ? '\n\n' : ''}${suggestion(selected.code)}`"
          />
        </div>
        <UButton
          v-if="moving"
          :label="`Move note to ${pull.headRefOid.slice(0, 8)}`"
          :disabled="busy || stale"
          size="xs"
          @click="move"
        />
        <template v-else>
          <UTextarea
            v-model="text"
            aria-label="Line comment"
            placeholder="Write a comment"
            :rows="3"
            :maxrows="8"
            autoresize
            size="sm"
            :disabled="busy"
            class="w-full"
          />
          <p
            v-if="blocked"
            class="text-muted"
          >
            {{ blocked }}
          </p>
          <div class="flex flex-wrap gap-1">
            <UButton
              :label="count ? 'Add to review' : 'Start review'"
              size="xs"
              :disabled="busy || stale || !text.trim()"
              @click="add(false)"
            />
            <UButton
              label="Comment now"
              size="xs"
              variant="outline"
              :disabled="busy || stale || !!blocked || !text.trim()"
              @click="add(true)"
            />
            <UButton
              label="Cancel"
              size="xs"
              color="neutral"
              variant="ghost"
              :disabled="busy"
              @click="cancel"
            />
          </div>
          <p class="text-muted">
            Review notes stay in this tab. Comment now publishes immediately.
          </p>
        </template>
      </div>
    </div>
  </SideSection>
</template>

<style scoped>
.line { display: flex; width: 100%; min-width: max-content; white-space: pre; text-align: left; }
.line span { width: 3.6em; text-align: right; padding-right: .6em; color: var(--ui-text-muted); }
.line.add { color: var(--ui-success); background: color-mix(in oklab, var(--ui-success) 12%, transparent); }
.line.del { color: var(--ui-error); background: color-mix(in oklab, var(--ui-error) 12%, transparent); }
.line[aria-pressed=true], .line:enabled:hover { background: color-mix(in oklab, var(--ui-warning) 20%, transparent); box-shadow: inset 3px 0 0 var(--ui-warning); }
</style>
