<script setup lang="ts">
// The one card for a look at a file or commit (`v-look`, plans/W79-whats-new-and-quick-looks.md
// §4). It opens once it has something to show, never takes focus, and holds nothing that a click
// on the link doesn't also reach.
import { languageOf } from '~/utils/omp/artifacts'
import type { FileLook } from '~/utils/omp/documents'
import { byteLabel } from '~/utils/omp/documents'
import { COMMIT_FORMAT, parseCommit, parseNumstat } from '~/utils/omp/repo'
import { lookAt } from '~/utils/looks'
import type { Look } from '~/utils/looks'
import { errorText } from '~/utils/background'
import { baseName, inside, isAbsolute, join, parentOf, sameFolder } from '~/utils/paths'

type Shown = { look: Look, el: Element, style: Record<string, string> } & (
  | { kind: 'file', file?: FileLook, error?: string, adds: number, dels: number }
  | { kind: 'commit', subject: string, author: string, date: number, files: number, adds: number, dels: number })

const REST_MS = 400
const LEAVE_MS = 150
const shown = shallowRef<Shown>()
const card = useTemplateRef<HTMLElement>('card')
let over: Element | undefined
let opening: ReturnType<typeof setTimeout> | undefined
let closing: ReturnType<typeof setTimeout> | undefined

function close(): void {
  clearTimeout(opening)
  clearTimeout(closing)
  over = closing = undefined
  shown.value?.el.removeAttribute('aria-describedby')
  shown.value = undefined
}
/** Something else is open over the page. */
const covered = () => !!document.querySelector('[role="menu"], body > [data-slot="overlay"]')

function point(target: EventTarget | null, x?: number): void {
  const at = lookAt(target)
  if (at?.el === over || (over && target instanceof Node && card.value?.contains(target))) {
    clearTimeout(closing)
    closing = undefined
    return
  }
  if (!at) {
    if (!over) return
    if (!shown.value) return close()
    closing ??= setTimeout(close, LEAVE_MS)
    return
  }
  close()
  over = at.el
  opening = setTimeout(() => void open(at.el, at.look, x), REST_MS)
}
async function open(el: Element, look: Look, x?: number): Promise<void> {
  // A session put to sleep isn't started for a look.
  if (covered() || look.session.handle.value === undefined) return
  const got = await (look.kind === 'file' ? readFile(look, look.path, look.from) : readCommit(look, look.sha)).catch(() => undefined)
  if (!got || over !== el || !el.isConnected || covered()) return
  shown.value = { ...got, look, el, style: place(el, look.kind === 'file' ? 560 : 360, x) } as Shown
  el.setAttribute('aria-describedby', 'look-card')
}

async function readFile(look: Look, path: string, line?: number) {
  const { session } = look
  const change = session.changes.value.find(c => sameFolder(isAbsolute(c.path) ? c.path : join(session.target.cwd, c.path)) === sameFolder(path))
  const base = { kind: 'file' as const, adds: change?.adds ?? 0, dels: change?.dels ?? 0 }
  return session.lookFile(path, line).then(file => ({ ...base, file }), (e: unknown) => ({ ...base, error: errorText(e) }))
}
// A commit doesn't change.
const commits = new Map<string, Promise<Omit<Extract<Shown, { kind: 'commit' }>, 'look' | 'el' | 'style'>>>()
function readCommit(look: Look, sha: string) {
  const have = commits.get(sha)
  if (have) return have
  const git = async (...args: string[]) => {
    const r = await look.session.gitRun('git', args)
    if (r.code !== 0) throw new Error(r.err)
    return r.out
  }
  const reading = Promise.all([
    git('show', '-s', `--format=${COMMIT_FORMAT}`, sha),
    git('show', '--format=', '--numstat', '-z', '-M', '--diff-merges=first-parent', sha),
  ]).then(([head, numstat]) => {
    const { message, author, date } = parseCommit(head)
    const files = parseNumstat(numstat)
    const sum = (k: 'additions' | 'deletions') => files.reduce((n, f) => n + (f[k] ?? 0), 0)
    return { kind: 'commit' as const, subject: message.split('\n', 1)[0]!, author, date, files: files.length, adds: sum('additions'), dels: sum('deletions') }
  })
  commits.set(sha, reading)
  reading.catch(() => commits.delete(sha))
  return reading
}

/** Under the line of the link the pointer is on, or over it where there is more room. */
function place(el: Element, width: number, x?: number): Record<string, string> {
  const lines = [...el.getClientRects()]
  const r = (x === undefined ? undefined : lines.find(l => l.left <= x && x <= l.right)) ?? lines[0] ?? el.getBoundingClientRect()
  const w = Math.min(width, innerWidth - 16)
  const below = innerHeight - r.bottom
  const up = below < 300 && r.top > below
  return {
    width: `${w}px`,
    left: `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`,
    maxHeight: `${(up ? r.top : below) - 14}px`,
    ...(up ? { bottom: `${innerHeight - r.top + 6}px` } : { top: `${r.bottom + 6}px` }),
  }
}

useEventListener(document, 'pointermove', e => e.pointerType === 'mouse' && !e.buttons && point(e.target, e.clientX), { passive: true })
useEventListener(document, 'focusin', e => e.target instanceof Element && e.target.matches(':focus-visible') && lookAt(e.target)?.el === e.target && point(e.target))
useEventListener(document, 'focusout', e => e.target === over && close())
useEventListener(document, 'pointerdown', e => card.value?.contains(e.target as Node) || close(), { capture: true })
useEventListener(document, 'contextmenu', close, { capture: true })
useEventListener(document, 'scroll', e => (over || shown.value) && !card.value?.contains(e.target as Node) && close(), { capture: true, passive: true })
useEventListener(window, ['blur', 'resize'], close)
// Escape closes the card alone, not the turn or the request behind it.
useEventListener(window, 'keydown', (e) => {
  if (e.key !== 'Escape') return
  const open = !!shown.value
  close()
  if (!open) return
  e.preventDefault()
  e.stopPropagation()
}, { capture: true })

const file = computed(() => (shown.value?.kind === 'file' ? shown.value : undefined))
const commit = computed(() => (shown.value?.kind === 'commit' ? shown.value : undefined))
const path = computed(() => (shown.value?.look.kind === 'file' ? shown.value.look.path : ''))
const folder = computed(() => {
  const dir = parentOf(path.value)
  return (shown.value && inside(shown.value.look.session.target.cwd, dir)) ?? dir
})
const text = computed(() => (file.value?.file?.kind === 'text' ? file.value.file : undefined))
const numbers = computed(() => text.value?.text.split('\n').map((_, i) => text.value!.first + i) ?? [])
const named = (n: number) => {
  const look = shown.value?.look
  return look?.kind === 'file' && !!look.from && n >= look.from && n <= (look.to ?? look.from)
}
const gone = computed(() => {
  const look = shown.value?.look
  return look?.kind === 'file' && look.from && text.value && !text.value.cut && look.from > text.value.count ? `It has ${text.value.count.toLocaleString()} lines now.` : ''
})
const when = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
</script>

<template>
  <Teleport to="body">
    <div
      v-if="shown"
      id="look-card"
      ref="card"
      role="tooltip"
      class="look layer fixed z-50 flex flex-col overflow-hidden rounded-lg bg-default text-[13px] shadow-lg ring ring-default"
      :style="shown.style"
    >
      <template v-if="file">
        <div class="flex items-baseline gap-2 px-3 pt-2 pb-1.5">
          <span class="shrink-0 font-medium text-highlighted">{{ baseName(path) }}</span>
          <span class="min-w-0 flex-1 truncate text-xs text-dimmed">{{ folder }}</span>
          <span
            v-if="file.adds"
            class="num text-xs text-success"
          >+{{ file.adds }}</span>
          <span
            v-if="file.dels"
            class="num text-xs text-error"
          >−{{ file.dels }}</span>
        </div>
        <div
          v-if="text"
          class="flex min-h-0 overflow-hidden border-t border-default py-1.5 font-mono text-xs leading-5"
        >
          <div
            class="num shrink-0 ps-3 pe-3 text-right text-dimmed select-none"
            aria-hidden="true"
          >
            <div
              v-for="n in numbers"
              :key="n"
              :class="{ 'font-medium text-highlighted': named(n) }"
            >
              {{ n }}
            </div>
          </div>
          <pre class="min-w-0 flex-1 overflow-hidden pe-3"><LargeCode
            :source="text.text"
            :language="languageOf(path)"
          /></pre>
        </div>
        <img
          v-else-if="file.file?.kind === 'picture'"
          :src="`data:${file.file.mimeType};base64,${file.file.data}`"
          alt=""
          class="max-h-60 min-h-0 border-t border-default object-contain p-2"
        >
        <p
          v-if="file.error || file.file?.kind === 'other' || gone || shown.look.note"
          class="border-t border-default px-3 py-1.5 text-xs text-muted"
        >
          {{ file.error || (file.file?.kind === 'other' ? `${byteLabel(file.file.size)}, not shown here.` : gone) || shown.look.note }}
        </p>
      </template>
      <div
        v-else-if="commit"
        class="flex flex-col gap-1 px-3 py-2"
      >
        <span class="font-medium wrap-anywhere text-highlighted">{{ commit.subject }}</span>
        <span class="text-xs text-muted">{{ commit.author }} · {{ when(commit.date) }}</span>
        <span class="flex gap-1.5 text-xs text-muted">
          {{ commit.files }} {{ commit.files === 1 ? 'file' : 'files' }}
          <span
            v-if="commit.adds"
            class="num text-success"
          >+{{ commit.adds }}</span>
          <span
            v-if="commit.dels"
            class="num text-error"
          >−{{ commit.dels }}</span>
        </span>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
@media (prefers-reduced-motion: no-preference) { .look { animation: look-in .12s ease-out; } }
@keyframes look-in { from { opacity: 0; } }
</style>
