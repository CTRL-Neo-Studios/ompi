<script setup lang="ts">
// The composer (UI-OVERHAUL §7, Island): Enter and Ctrl/⌘Enter send or queue a follow-up;
// Esc stops and takes back pending input. `/` autocompletes commands, `@` files (plans/W15);
// TUI-only commands map to ompi features or are refused. With a request waiting in the slot
// above (`requests`), Enter and Esc in an empty composer answer it instead. With
// Settings › Appearance › Composer › "Format Markdown as you type" on, the text box is
// `ComposerEditor` (its own chunk, never loaded otherwise); either way the arrows in the corner
// make the box tall for a long message, until it's sent.
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import { readImage } from '@tauri-apps/plugin-clipboard-manager'
import type { Session } from '~/composables/useSession'
import { bytesToBase64 } from '~/utils/base64'
import { errorText } from '~/utils/background'
import { isActive } from '~/utils/omp/agents'
import type { Refusal } from '~/utils/omp/slash'
import { recallStep } from '~/utils/omp/composer-side'
import { canReloadKeep, needsArgs, routeSlash, shellCommand, slashSuggestions } from '~/utils/omp/slash'
import { mentionText, placeMention, rankFiles } from '~/utils/omp/mentions'
import AttachmentPanel from './AttachmentPanel.vue'
import { LazyFilePreview } from '#components'
import type { FileHit } from '~/utils/omp/mentions'
import { MENTION_SCOPES, mentionRows, mentionToken } from '~/utils/omp/mention-kinds'
import type { MentionRow, MentionScope } from '~/utils/omp/mention-kinds'
import { PASTE_MENU_LINES, collapses, dropImageMarker, expandPastes, holdsFiles, imageMarker, keywordNote, keywordsIn, laterChoices, nextAt, pasteToken } from '~/utils/omp/composer-extras'
import type { Paste } from '~/utils/omp/composer-extras'
import { baseName, inside, parentOf, sameFolder } from '~/utils/paths'
import { imageBlock } from '~/utils/omp/schema'
import { host } from '~/utils/omp/host'
import type { ImageBlock } from '~/utils/omp/schema'
import type { SavedDraft } from '~/utils/drafts'
import type { Lines } from '~/utils/omp/documents'

const ComposerEditor = defineAsyncComponent(() => import('./ComposerEditor.vue'))

const props = defineProps<{
  session: Session
  blocked?: boolean
  requests?: { primary: () => boolean, dismiss: () => boolean }
  runCommand: (name: string, args: string, current: () => boolean) => Promise<unknown>
}>()
const ui = useUi()
const drop = useDropRouter()
/** A drag from the file manager is over this composer. */
const dropping = computed(() => !!root.value && drop.hovered.value?.el() === root.value)
const toast = useToast()
const { settings } = useSettings()
const markdown = computed(() => settings.value.composer.markdown)
const tall = ref(false)
const { draft } = props.session
const { text, files, images, pastes, pasteAsk } = draft
const drafts = useDrafts()

// The top edge sets the text's height for every composer (plans/W77 §6). While it moves only the
// style changes; the choice is kept when it is let go.
const MIN_HEIGHT = 48
const inputBox = () => root.value?.querySelector<HTMLElement>('.composer-editor, textarea')
const clampHeight = (h: number) => Math.round(Math.max(MIN_HEIGHT, Math.min(innerHeight * 0.7, h)))
function setHeight(h: number): void {
  tall.value = false
  ui.composerHeight.value = h
}
function dragHeight(e: PointerEvent): void {
  const box = inputBox()
  if (e.button || !box || !root.value) return
  const grip = e.currentTarget as HTMLElement
  const from = box.offsetHeight + e.clientY
  let h: number | undefined
  grip.setPointerCapture(e.pointerId)
  const move = (m: PointerEvent) => {
    h = clampHeight(from - m.clientY)
    root.value?.classList.remove('tall')
    root.value?.classList.add('sized')
    root.value?.style.setProperty('--text-height', `${h}px`)
  }
  grip.addEventListener('pointermove', move)
  grip.addEventListener('lostpointercapture', () => {
    grip.removeEventListener('pointermove', move)
    if (h !== undefined) setHeight(h)
  }, { once: true })
}
function keyHeight(e: KeyboardEvent): void {
  const step = e.key === 'ArrowUp' ? 24 : e.key === 'ArrowDown' ? -24 : 0
  if (!step) return
  e.preventDefault()
  setHeight(clampHeight((inputBox()?.offsetHeight ?? MIN_HEIGHT) + step))
}
const expanded = computed(() => expandPastes(text.value.trim(), pastes.value))
const attachmentPaths = computed(() => files.value.map(f => inside(props.session.target.cwd, f) || f))
const imageUrls = computed(() => images.value.map(img => `data:${img.mimeType};base64,${img.data}`))
const selected = ref(0)
const root = useTemplateRef<HTMLElement>('root')
const prompt = useTemplateRef<{ textareaRef?: HTMLTextAreaElement }>('prompt')
const editor = useTemplateRef<{ focus: () => void, restoreFocus: () => void, replaceMention: (length: number, quoted: boolean, insert: string) => void, insert: (text: string) => void, withPaste: (text: string) => string }>('editor')
function focusInput() {
  if (!active()) return
  if (markdown.value) editor.value?.focus()
  else prompt.value?.textareaRef?.focus({ preventScroll: true })
}
function restoreInput() {
  if (!active() || props.blocked) return
  if (markdown.value) editor.value?.restoreFocus()
  else focusInput()
}
// The living composer (plans/W59-living-composer.md): the field follows the caret, the selection,
// keys and how runs end, in the composer whose session is in front.
const active = () => useTabs().activeSession.value === props.session
// Restore only the editor that owned focus before its pane disappeared. Don't move the caret
// to the end, or take focus from a request, the tab strip, Find or a dialog.
let resumeEditing = false
watch(active, (on) => {
  if (!on) {
    resumeEditing = !!root.value?.contains(document.activeElement) && !!document.activeElement?.matches('textarea, .ProseMirror')
    return
  }
  if (!resumeEditing) return
  // v-show applies the pane's display change after the component's post-flush watchers.
  requestAnimationFrame(() => {
    if (!active() || props.blocked || !root.value?.offsetParent) return
    const focused = document.activeElement
    if (focused instanceof HTMLElement && focused !== document.body && focused.offsetParent && !focused.closest('.view-leave-active')) return
    restoreInput()
  })
}, { flush: 'sync' })
trackComposer(root, () => (markdown.value ? undefined : prompt.value?.textareaRef), active, props.session)
useLightsRow(useTemplateRef<HTMLCanvasElement>('lights'), active)

/** The text the `/` menu was dismissed at (Esc); editing the text brings the menu back. */
const dismissed = ref<string>()
const slash = computed(() => (pasteAsk.value !== undefined || props.session.openAgent.value || text.value === dismissed.value ? undefined : slashSuggestions(text.value, props.session.commands.value)))
watch(slash, () => (selected.value = 0))
/** The `/` or `@` list showing; ↑ and ↓ keep its selected entry in view. */
const menu = useTemplateRef<HTMLElement>('menu')

// The `@` list (plans/W15-mentions.md §3.1, plans/W42-composer.md §3.1). The text before the caret
// in its line, which either text box reports, says whether a mention is being typed: `@` lists
// files (omp's own search) and the other kinds that match well, `@m:` `@git:` and the like one
// kind, `^` models, `#` pull requests and issues.
const caret = ref('')
let canFinishFolder = false
function updateCaret(before: string, finish: boolean): void {
  caret.value = before
  canFinishFolder = finish
}
/** Escape dismisses this occurrence, not future searches for the same text. */
const atDismissed = ref(false)
watch(caret, () => (atDismissed.value = false))
const token = computed(() => {
  if (slash.value?.length || atDismissed.value) return undefined
  const mention = mentionToken(caret.value)
  return mention && routeSlash(expanded.value, false, props.session.commands.value).kind !== 'refuse' ? mention : undefined
})
/** The kind the row above the list narrows it to; back to All when the mention is done. */
const scope = ref<MentionScope>('all')
watch(() => !!token.value, on => on || (scope.value = 'all'))
/** A file mention being typed: `@` with no kind named, the list not narrowed to another kind. */
const at = computed(() => (props.session.caps.value.files && token.value?.trigger === '@' && !token.value.scope && (scope.value === 'all' || scope.value === 'files') ? token.value : undefined))
function readCaret(): void {
  if (markdown.value) return
  const box = prompt.value?.textareaRef
  updateCaret(box ? box.value.slice(0, box.selectionStart).split('\n').at(-1)! : '', !!box && box.selectionStart === box.selectionEnd && box.value[box.selectionStart] === '"')
}
watch(text, () => void nextTick(readCaret))
const found = ref<FileHit[]>([])
/** Each search's number: an answer to an older one is dropped. */
let asked = 0
watch([() => at.value?.query, props.session.projectRevision], async ([query]) => {
  const n = ++asked
  if (query === undefined) return void (found.value = [])
  const hits = await props.session.findFiles(query).catch(() => [])
  if (n === asked) found.value = hits
})
/** Match the bridge's relative paths here and absolute paths in the other folders. */
const roots = computed(() => props.session.target.project?.()?.folders ?? [])
const F = useFolders(props.session)
/** Where a listed file is: its folder below the main one, or `library › src` in another
 *  (plans/W66 §3.3), so the part that tells two apart is the part not cut off. */
function whereIs(path: string): string {
  const p = F.place(path)
  const parent = parentOf(p.rest)
  return p.folder ? (parent ? `${p.folder} › ${parent}` : p.folder) : parent
}
/** A mention's chip: the file's name, with its folder's when it isn't the main one. */
function chipName(path: string): string {
  const p = F.place(path)
  return p.folder && p.rest ? `${p.folder} › ${baseName(p.rest)}` : baseName(path)
}
function inFolder(path: string): string | undefined {
  const here = inside(props.session.target.cwd, path)
  if (here) return here
  if (roots.value.some(f => inside(f.path, path))) return path
}
// Files with uncommitted changes get a dot, in every repository of the project whatever the Git
// view shows (plans/W66 §3.3); read once each time the list opens.
const dirty = ref<ReadonlySet<string>>(new Set())
watch(() => !!at.value, async (open) => {
  if (!open || !props.session.caps.value.git) return
  await F.read().catch(() => {})
  dirty.value = new Set(F.changedFiles.value.flatMap(p => inFolder(p) ?? []).map(sameFolder))
})
const changedHere = computed(() => props.session.changes.value.filter(c => c.kind !== 'deleted').flatMap(c => inFolder(c.path) ?? []))
const fileList = computed(() => (at.value ? rankFiles(at.value.query, found.value, dirty.value, changedHere.value) : []))
/** The other kinds, gathered each time a mention starts. */
const kindRows = useMentionRows(props.session, computed(() => !!token.value))
const otherRows = computed(() => (token.value ? mentionRows(token.value, kindRows.value, scope.value) : []))
type Pick = { file: FileHit, row?: undefined } | { row: MentionRow, file?: undefined }
const picks = computed<Pick[]>(() => [...fileList.value.map(file => ({ file })), ...otherRows.value.map(row => ({ row }))])
/** The row of kinds above the list: those the list can show, while `@` names none. */
const scopes = computed(() => (token.value?.trigger === '@' && !token.value.scope
  ? MENTION_SCOPES.filter(s => s.value === 'all' || (s.value === 'files' ? props.session.caps.value.files : kindRows.value.some(r => r.kind === s.value)))
  : []))
watch(picks, () => (selected.value = 0))
// A list taller than its box scrolls: ↑ and ↓ bring the selected entry into view, at the nearest
// edge, and a new list starts at its top.
watch([selected, slash, picks], () => {
  const list = menu.value
  const item = list?.querySelector<HTMLElement>('[data-on]')
  if (!list || !item || !active()) return
  if (item.offsetTop < list.scrollTop) list.scrollTop = item.offsetTop
  else if (item.offsetTop + item.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = item.offsetTop + item.offsetHeight - list.clientHeight
}, { flush: 'post' })

/** Put `insert` in place of the mention at the caret, all of it: the caret can be back inside one. */
function replaceToken(insert: string, quoted: boolean): void {
  const t = token.value
  if (!t) return
  if (markdown.value) return editor.value?.replaceMention(t.length, quoted, insert)
  const box = prompt.value?.textareaRef
  if (!box) return
  const caretAt = box.selectionStart
  const start = caretAt - t.length
  const after = text.value.slice(caretAt)
  const { tail, put, caret } = placeMention(insert, after, quoted)
  text.value = text.value.slice(0, start) + put + after.slice(tail)
  void nextTick(() => {
    if (!active()) return
    box.focus({ preventScroll: true })
    box.setSelectionRange(start + caret, start + caret)
    readCaret()
  })
}
function pick(p: Pick): void {
  if (p.file) replaceToken(mentionText(p.file), !!at.value?.quoted)
  else replaceToken(`${p.row.insert} `, false)
}

const waiting = computed(() => {
  const q = props.session.queue.value
  return !!(q?.steering.length || q?.followUp.length)
})

const preview = shallowRef<{ title: string, kind: 'paste' | 'image', content: string }>()
function showPreview(kind: 'paste' | 'image', id: number) {
  const content = kind === 'image' ? imageUrls.value[id - 1] : pastes.value.get(id)?.text
  if (content === undefined) return
  const lines = kind === 'paste' ? pastes.value.get(id)?.source : undefined
  preview.value = { kind, content, title: lines ? `${lines.path}, lines ${lines.from}–${lines.to}` : `${kind === 'image' ? 'Image' : 'Pasted text'} #${id}` }
}

// A file this message names, opened from its chip or the tray (plans/W77 §5). Lines chosen in it
// go in the file's place.
const overlay = useOverlay()
async function openFile(path: string, token?: string): Promise<void> {
  const s = props.session
  const lines = await overlay.create(LazyFilePreview, { destroyOnClose: true }).open({ session: s, path, choose: !agent.value }).result as Lines | undefined
  if (props.session !== s) return
  if (!lines) return restoreInput()
  const { text: chosen, ...source } = lines
  const p: Paste = { text: chosen, wrapped: false, source: { ...source, path: inside(s.target.cwd, source.path) || source.path } }
  const n = ++draft.pasteCount
  pastes.value = new Map(pastes.value).set(n, p)
  const chip = pasteToken(p, n)
  if (token && text.value.includes(token)) text.value = text.value.replace(token, () => chip)
  else insertAtCaret(`${/\S$/.test(caret.value) ? ' ' : ''}${chip} `)
  files.value = files.value.filter(f => f !== path)
  void nextTick(focusInput)
}
/** The files whose chosen lines are no longer what the user saw. */
async function staleLines(): Promise<string[]> {
  const chosen = [...pastes.value].flatMap(([n, p]) => (p.source && text.value.includes(pasteToken(p, n)) ? [p.source] : []))
  const now = await Promise.all(chosen.map(src => props.session.peekFile(src.path).catch(() => undefined)))
  return [...new Set(chosen.filter((src, i) => {
    const file = now[i]
    return file?.kind !== 'text' || file.stamp !== src.stamp
  }).map(src => src.path))]
}

function attached(token: string): boolean {
  const n = Number(token.slice(token.lastIndexOf('#') + 1, -1))
  if (token.startsWith('[Image #')) return n > 0 && n <= images.value.length
  const paste = pastes.value.get(n)
  return !!paste && pasteToken(paste, n) === token
}

const warning = shallowRef<Refusal>()
const sending = ref(false)
const held = ref(false)
const sendBusy = computed(() => sending.value || props.session.admitting.value || props.session.controlBusy.value)
watch([text, files, images, pastes, () => props.session.openAgent.value, () => props.session.handle.value], () => {
  warning.value = undefined
  held.value = false
}, { flush: 'sync' })

function currentDraft() {
  const s = props.session
  const raw = text.value
  const paths = files.value
  const imgs = images.value
  const folded = pastes.value
  const target = s.openAgent.value
  const handle = s.handle.value
  const id = s.state.value?.sessionId
  return () => props.session === s && s.openAgent.value === target
    && (handle === undefined || handle === s.handle.value) && (!id || id === s.state.value?.sessionId)
    && raw === text.value && paths === files.value && imgs === images.value && folded === pastes.value
}

/** Put `s` at the caret, in place of a selection. */
function insertAtCaret(s: string): void {
  if (markdown.value && editor.value) return editor.value.insert(s)
  const box = prompt.value?.textareaRef
  if (!box) return void (text.value += s)
  const a = box.selectionStart
  text.value = text.value.slice(0, a) + s + text.value.slice(box.selectionEnd)
  void nextTick(() => {
    if (!active()) return
    box.focus({ preventScroll: true })
    box.setSelectionRange(a + s.length, a + s.length)
  })
}

// Pictures (§3.3): a pasted one marks its place in the text; removing it takes the mark.
function addImage(img: ImageBlock): void {
  images.value = [...images.value, img]
  insertAtCaret(`${imageMarker(images.value.length)} `)
}
function removeImage(i: number): void {
  images.value = images.value.filter((_, j) => j !== i)
  text.value = dropImageMarker(text.value, i)
}

// Long pastes (§3.2): a token in the text; from omp's line count, its choice first.
function attachPaste(content: string, how: 'block' | 'inline'): void {
  const p: Paste = { text: content, wrapped: how === 'block' }
  const n = ++draft.pasteCount
  pastes.value = new Map(pastes.value).set(n, p)
  insertAtCaret(`${pasteToken(p, n)} `)
}
async function answerPaste(how: 'block' | 'file' | 'inline' | 'text'): Promise<void> {
  const content = pasteAsk.value
  pasteAsk.value = undefined
  if (content === undefined) return
  if (how === 'text') return insertAtCaret(content)
  if (how !== 'file') return attachPaste(content, how)
  // The selection can split a command token. Inspect the proposed insertion as well as
  // the two halves before giving any of the clipboard text to the file writer.
  const box = prompt.value?.textareaRef
  const combined = editor.value?.withPaste(content) ?? (box
    ? text.value.slice(0, box.selectionStart) + content + text.value.slice(box.selectionEnd)
    : text.value + content)
  for (const part of [content, expanded.value, expandPastes(combined, pastes.value)]) {
    const route = routeSlash(part, true, props.session.commands.value)
    if (route.kind === 'refuse') {
      attachPaste(content, 'inline')
      warning.value = route
      return
    }
  }
  const current = currentDraft()
  try {
    const path = await props.session.savePaste(content)
    if (active() && current()) insertAtCaret(`${path} `)
    else pasteAsk.value ??= content
  }
  catch (e) {
    if (!active() || !current()) {
      pasteAsk.value ??= content
      return
    }
    // As omp does when it can't write the file: a token instead.
    attachPaste(content, 'inline')
    toast.add({ title: 'Couldn\'t save the paste as a file; it is attached instead', description: errorText(e), color: 'warning' })
  }
}

// Side questions (§3.7): the card over the composer; `earlier` shows the earlier ones in it.
const sideEarlier = ref(false)

// Goal… and Loop… from the Mode menu (plans/W43-modes.md §3.2, §3.3); a loop's round waits
// while a draft is being written.
const modeForm = ref<'goal' | 'loop'>()
function openMode(kind: 'goal' | 'loop') {
  const route = routeSlash(expanded.value, true, props.session.commands.value)
  if (route.kind === 'refuse') warning.value = route
  else modeForm.value = kind
}

// Send later (§3.8).
const atTime = ref<string>()
function sendAt(): void {
  const at = atTime.value === undefined ? undefined : nextAt(atTime.value, Date.now())
  if (at === undefined) return void toast.add({ title: 'A time like 14:05', color: 'warning' })
  atTime.value = undefined
  void send(at)
}
const laterMenu = computed(() => [
  // A draft can outlive the menu's initial render. Count from the click.
  laterChoices(Date.now()).map((c, i) => ({ label: c.label, icon: 'i-lucide-clock', onSelect: () => void send(laterChoices(Date.now())[i]!.at) })),
  [
    { label: 'At a time…', icon: 'i-lucide-alarm-clock', onSelect: () => (atTime.value = '') },
    { label: 'When the usage limit resets', icon: 'i-lucide-rotate-ccw', onSelect: () => void send('reset') },
  ],
])

async function stop(deliver = false) {
  const s = props.session
  if (!active() || s.controlBusy.value) return
  try {
    if (deliver) await s.deliverQueue()
    else await s.stopAndRecover()
    if (!s.openAgent.value) focusInput()
  }
  catch (e) { s.queueWarning.value ||= errorText(e) }
}

// Earlier prompts by search (§3.4), Ctrl+R.
const hist = ref<{ query: string, results: string[], at: number }>()
const histInput = useTemplateRef<{ inputRef?: HTMLInputElement }>('histInput')
async function openHistory(): Promise<void> {
  hist.value = { query: '', results: [], at: 0 }
  void nextTick(() => active() && histInput.value?.inputRef?.focus({ preventScroll: true }))
  const results = await props.session.promptHistory().catch(() => [])
  if (hist.value && !hist.value.query) hist.value = { ...hist.value, results }
}
let histAsked = 0
watchDebounced(() => hist.value?.query, async (q) => {
  if (q === undefined || !hist.value) return
  const n = ++histAsked
  const results = await (q.trim() ? props.session.searchHistory(q) : props.session.promptHistory()).catch(() => [])
  if (n === histAsked && hist.value) hist.value = { ...hist.value, results, at: 0 }
}, { debounce: 120 })
function histKey(e: KeyboardEvent): void {
  const h = hist.value
  if (!h) return
  if (e.key === 'Escape') {
    e.preventDefault()
    hist.value = undefined
    focusInput()
  }
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    if (h.results.length) h.at = (h.at + (e.key === 'ArrowDown' ? 1 : -1) + h.results.length) % h.results.length
  }
  else if (e.key === 'Enter' && h.results[h.at] !== undefined) {
    e.preventDefault()
    takeHistory(h.results[h.at]!)
  }
}
function takeHistory(p: string): void {
  hist.value = undefined
  if (recalled.value < 0) drafts.keep(props.session)
  text.value = p
  void nextTick(caretToEnd)
}

// omp's magic keywords (§3.9): which ones the text has, said under it.
const keywords = computed(() => props.session.keywordList.value)
watch([() => props.session.caps.value.keywords, () => props.session.handle.value], ([on, h]) => {
  if (on && h !== undefined && !keywords.value.length) void props.session.keywords().catch(() => undefined)
}, { immediate: true })
const keywordsHere = computed(() => (keywords.value.length && text.value ? keywordsIn(text.value, keywords.value) : []))

/** The agent whose conversation is open: the composer then writes to it, as its user. One only
 *  omp's registry knows (an agent's agent after a restart) is open too: nothing goes to the session. */
const agent = computed(() => {
  // `agents` changes as agents work; it is read only while one of them is open.
  const id = props.session.openAgent.value
  if (!id) return undefined
  const a = props.session.agents.value.find(a => a.id === id)
  return { id, busy: !!a && isActive(a), advisor: props.session.roster.value.agents.some(e => e.id === id && e.kind === 'advisor') }
})
const agentBusy = computed(() => !!agent.value?.busy)
/** One that finished, or that omp parked, works again on a message (W39.D3); an advisor only
 *  watches (W39.D5). */
const agentWakes = computed(() => !!agent.value && !agent.value.busy && !agent.value.advisor && props.session.caps.value.agents)

const commandBusy = computed(() => props.session.phase.value !== 'idle' || props.session.shellRunning.value || !!props.session.pendingPrompt.value || !!props.blocked)
async function send(mode: 'send' | 'reload' | number | 'reset') {
  if (!active() || pasteAsk.value !== undefined) return
  if (sendBusy.value) {
    held.value = props.session.drafting.value
    return
  }
  held.value = false
  stopTyping()
  const s = props.session
  const attached = files.value.length > 0 || images.value.length > 0
  const when = typeof mode === 'number' || mode === 'reset' ? mode : undefined
  const route = routeSlash(expanded.value, attached || !!agent.value || when !== undefined, s.commands.value, commandBusy.value)
  if (mode === 'reload') {
    if (route.kind !== 'refuse' || !route.reload || commandBusy.value) {
      warning.value = { kind: 'refuse', reason: 'Reload and keep cache is unavailable. Check the running session and try again.' }
      return
    }
  }
  else if (route.kind === 'refuse') {
    warning.value = route
    return
  }
  const current = currentDraft()
  sending.value = true
  try {
    if (mode === 'reload') await s.prompt('/reload keep')
    else if (route.kind === 'local') {
      if (route.name === 'btw') {
        if (!route.args) sideEarlier.value = true
        else {
          const open = s.btw.value && !s.btw.value.closed && s.btw.value.status !== 'running' ? s.btw.value.id : undefined
          await s.askSide(route.args, open)
          sideEarlier.value = false
        }
      }
      else if (await props.runCommand(route.name, route.args, () => active() && current()) === false) return
    }
    else {
      const stale = await staleLines()
      if (stale.length && !await s.documentPanel.value?.confirm(`${stale.join(', ')} changed since you chose its lines`, 'Send the lines as you saw them, or keep editing and choose them again.', 'lines')) return
      if (!active() || !current()) return
      const paths = attachmentPaths.value
      const pathOnly = when !== undefined || agent.value || s.streaming.value || s.pendingPrompt.value || waiting.value || expanded.value.startsWith('/')
      const reviewed = paths.length
        ? await s.documentPanel.value?.review(paths, expanded.value, images.value.length, pathOnly ? 'paths' : 'direct')
        : { message: expanded.value }
      if (!reviewed || !active() || !current()) {
        if (reviewed?.delivery) void s.cancelDocument(reviewed.delivery.id)
        return
      }
      const { message, delivery } = reviewed
      const bang = shellCommand(text.value, attached)
      if (!message.trim() && !images.value.length) return
      if (when !== undefined) {
        if (images.value.length) throw new Error('Pictures can’t be sent later. omp keeps text only for a scheduled message.')
        await s.scheduleSend(message, when)
        toast.add({ title: when === 'reset' ? 'It goes when the usage limit resets' : `It goes at ${new Date(when).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` })
      }
      else if (agent.value) {
        const { id } = agent.value
        if (images.value.length) throw new Error('Pictures can’t be sent to a subagent.')
        if (!agentBusy.value && !agentWakes.value) throw new Error('This agent isn’t running.')
        await (agentBusy.value ? s.steerAgent(id, message) : s.messageAgent(id, message))
      }
      else if (bang) await s.shell(bang.command, bang.exclude)
      else if (message.startsWith('/')) await s.prompt(message, images.value)
      else {
        // Only ordinary main-composer messages use the safe follow-up policy.
        clearNews(s)
        const submitting = s.submitDraft(message, () => props.session === s && active(), delivery)
        tall.value = false
        void nextTick(() => {
          if (props.session === s && !s.openAgent.value) focusInput()
        })
        await submitting
        return
      }
    }
    if (current()) {
      s.clearDraft()
      tall.value = false
      if (active() && s.atStart.value) focusInput()
    }
  }
  catch (e) {
    if (current()) warning.value = { kind: 'refuse', reason: errorText(e), reload: mode === 'reload' }
  }
  finally {
    sending.value = false
  }
}

// The plain ChatPrompt has its own Ctrl/⌘Enter and Escape handler. Decide first, only in
// the textarea: Enter on a footer button must activate that button, not submit a draft.
function onPlainKeydown(e: KeyboardEvent) {
  if (markdown.value || !(e.target instanceof HTMLTextAreaElement)) return
  onKeydown(e)
  if (e.defaultPrevented) e.stopPropagation()
}

function onKeydown(e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || !active()) return
  if (e.repeat && !e.shiftKey && (e.key === 'Enter' || e.key === 'Escape')) {
    e.preventDefault()
    return
  }
  // Earlier prompts by search (§3.4).
  if (e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'r') {
    e.preventDefault()
    void openHistory()
    return
  }
  // Accept a typed folder, outside the closing quote if it has one.
  if (e.key === ' ' && canFinishFolder && at.value?.query.endsWith('/') && (markdown.value || at.value.quoted)) {
    e.preventDefault()
    replaceToken(at.value.quoted ? `@"${at.value.query}" ` : `@${at.value.query} `, at.value.quoted)
    return
  }
  const hits = picks.value
  if (hits.length) {
    if (e.key === 'Escape') {
      e.preventDefault()
      atDismissed.value = true
      return
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      selected.value = (selected.value + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length
      return
    }
    if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey)) {
      e.preventDefault()
      pick(hits[selected.value]!)
      return
    }
  }
  const list = slash.value
  if (list?.length) {
    if (e.key === 'Escape') {
      e.preventDefault()
      dismissed.value = text.value
      return
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      selected.value = (selected.value + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length
      return
    }
    if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey)) {
      e.preventDefault()
      const c = list[selected.value]!
      const more = needsArgs(c)
      text.value = `/${c.name}${more || e.key === 'Tab' ? ' ' : ''}`
      if (!more && e.key === 'Enter') void send('send')
      return
    }
  }
  const empty = !text.value.trim() && !files.value.length && !images.value.length
  // Earlier prompts (plans/W35 §3.2): while the composer is empty or holds one nobody changed.
  if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && !agent.value
    && !files.value.length && !images.value.length && (text.value === '' || (recalled.value >= 0 && text.value === prompts.value[recalled.value]))) {
    e.preventDefault()
    void recall(e.key)
    return
  }
  // omp's suggestion (W35 §3.1): Tab, or → in the empty composer, puts it in; nothing is sent.
  if (empty && suggestion.value && ((e.key === 'Tab' && !e.shiftKey) || e.key === 'ArrowRight')) {
    e.preventDefault()
    text.value = suggestion.value
    void nextTick(caretToEnd)
    return
  }
  if (agent.value && e.key === 'Escape' && empty) {
    e.preventDefault()
    props.session.viewAgent()
    return
  }
  if (empty && !e.shiftKey && (e.key === 'Enter' || e.key === 'Escape') && props.requests?.[e.key === 'Enter' ? 'primary' : 'dismiss']()) {
    e.preventDefault()
    return
  }
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    void send('send')
  }
  else if (e.key === 'Escape' && stopping.value) {
    e.preventDefault()
    void stop()
  }
}

async function attach() {
  const picked = await openDialog({ multiple: true, directory: false, title: 'Attach files' })
  if (Array.isArray(picked)) files.value = [...new Set([...files.value, ...picked])]
  else if (typeof picked === 'string') files.value = [...new Set([...files.value, picked])]
}

/** Files and folders dropped or pasted from the file manager: a file is attached, a folder goes in
 *  as its path, at the caret. */
async function addPaths(paths: string[]): Promise<void> {
  const dirs = await host.folders(paths).catch(() => paths.map(() => false))
  const folders = paths.filter((_, i) => dirs[i])
  const rest = paths.filter((_, i) => !dirs[i])
  if (rest.length) files.value = [...new Set([...files.value, ...rest])]
  if (folders.length) insertAtCaret(`${folders.join(' ')} `)
  else focusInput()
}

/** Pasted text: a long one as a token, or omp's choice from its line count (§3.2). */
function pasteText(pasted: string): void {
  if (!collapses(pasted)) return insertAtCaret(pasted)
  if (pasted.split('\n').length >= PASTE_MENU_LINES) pasteAsk.value = pasted
  else attachPaste(pasted, 'inline')
}

async function onPaste(e: ClipboardEvent) {
  const dt = e.clipboardData
  // Read now: the clipboard's items are gone once the event is over.
  const imageItem = [...(dt?.items ?? [])].find(i => i.type.startsWith('image/'))
  const imageFile = imageItem?.getAsFile()
  const pasted = dt?.getData('text/plain').replace(/\r\n?/g, '\n') ?? ''
  const copied = holdsFiles(dt)
  // Plain text: the input pastes it itself.
  if (!copied && !imageItem && !collapses(pasted)) return
  e.preventDefault()
  if (copied) {
    const paths = await host.clipboardFiles().catch(() => [])
    if (paths.length) return addPaths(paths)
  }
  if (imageFile) return addImage(imageBlock(bytesToBase64(new Uint8Array(await imageFile.arrayBuffer())), imageFile.type))
  if (pasted) return pasteText(pasted)
  // WebKit sometimes exposes pasted screenshots only through the native clipboard.
  try {
    const img = await readImage()
    const { width, height } = await img.size()
    const rgba = await img.rgba()
    const canvas = new OffscreenCanvas(width, height)
    canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0)
    const blob = await canvas.convertToBlob({ type: 'image/png' })
    const data = bytesToBase64(new Uint8Array(await blob.arrayBuffer()))
    addImage(imageBlock(data, 'image/png'))
  }
  catch {
    /* not an image after all */
  }
}

// Every open session keeps its composer mounted: only the one in front takes the text.
const tabs = useTabs()
watch(
  () => ui.composerInsert.value,
  (v) => {
    if (!v || tabs.activeSession.value !== props.session) return
    if (!v.append && recalled.value < 0) drafts.keep(props.session)
    text.value = v.append && text.value.trim() ? `${text.value.trimEnd()}\n\n${v.text}` : v.text
    focusInput()
  },
)

let unregister: (() => void) | undefined
onMounted(() => {
  unregister = drop.register({
    el: () => root.value,
    priority: 10,
    onDrop: paths => void addPaths(paths),
  })
  focusInput()
})
onBeforeUnmount(() => unregister?.())

defineExpose({ focus: focusInput })

/** The prompt shown from omp's history, newest first; -1 for none (plans/W35 §3.2). The project's
 *  unsent drafts, cleared or closed, come before it (plans/W77 §3). */
const recalled = ref(-1)
const prompts = ref<string[]>([])
let unsent: SavedDraft[] = []
const unsentShown = shallowRef<SavedDraft>()
async function recall(key: 'ArrowUp' | 'ArrowDown') {
  // Read afresh each time recalling starts, so the newest prompt is there.
  if (recalled.value < 0 && key === 'ArrowUp') {
    unsent = drafts.kept(props.session.target.workspaceId)
    prompts.value = [...unsent.map(d => d.text), ...await props.session.promptHistory().catch(() => [])]
  }
  const step = recallStep(prompts.value, recalled.value, key)
  if (!step) return
  recalled.value = step.at
  unsentShown.value = unsent[step.at]
  draft.leaving = true
  if (unsentShown.value) void drafts.load(props.session, unsentShown.value)
  else text.value = step.text
  draft.leaving = false
  void nextTick(caretToEnd)
}
// A recalled prompt someone edits is a draft: the arrows move the caret in it again. An unsent one
// is this composer's from then on, or was sent.
watch(text, (t) => {
  if (recalled.value < 0 || t === prompts.value[recalled.value]) return
  recalled.value = -1
  if (unsentShown.value) drafts.forget(unsentShown.value.id)
  unsentShown.value = undefined
})
function caretToEnd() {
  if (!active()) return
  const box = prompt.value?.textareaRef
  if (!box) return focusInput()
  box.focus({ preventScroll: true })
  box.setSelectionRange(box.value.length, box.value.length)
  box.scrollTop = box.scrollHeight
}

function clearAll() {
  drafts.keep(props.session)
  props.session.clearDraft()
  focusInput()
}

function editQueued() {
  void nextTick(() => {
    if (!agent.value) caretToEnd()
  })
}

/** omp's suggestion of the next message, as the placeholder while the composer waits on the
 *  user (plans/W35 §3.1). */
const suggestion = computed(() => {
  const s = props.session
  return agent.value || props.blocked || s.planning.value || s.streaming.value || s.admitting.value || waiting.value || recalled.value >= 0 ? undefined : s.side.value.suggestion
})
// Asked once for each of the model's answers, while this session is in front with an empty
// composer and nothing waiting on the user (W35.D7); the answer lands in the session file.
let askedFor: string | undefined
watchEffect(() => {
  const s = props.session
  const side = s.side.value
  if (!s.caps.value.predict || !s.allowSideTurns.value || side.asked || !side.anchor || side.anchor === askedFor) return
  if (tabs.activeSession.value !== s || text.value || props.blocked || agent.value || s.planning.value || s.admitting.value || s.pendingPrompt.value || waiting.value) return
  askedFor = side.anchor
  void s.predict().catch(() => undefined)
})
// omp's recap after a pause waits while a draft is being written or a request waits (W35 §3.3).
const recapHeld = computed(() => !props.session.allowSideTurns.value || !!text.value.trim() || !!props.blocked || props.session.admitting.value || !!props.session.pendingPrompt.value || waiting.value)
watch([recapHeld, () => props.session.caps.value.recap, () => props.session.handle.value], ([held, on, h]) => {
  if (on && h !== undefined) void props.session.holdRecap(held).catch(() => undefined)
}, { immediate: true })

const stopping = computed(() => {
  const s = props.session
  const pending = s.pendingPrompt.value
  return s.streaming.value || s.shellRunning.value || (s.admitting.value && !!pending && !pending.text.startsWith('/'))
})
const queueing = computed(() => !agent.value && !props.session.shellRunning.value && (stopping.value || waiting.value))
const hasDraft = computed(() => !!text.value.trim() || !!files.value.length || !!images.value.length)
const sendLabel = computed(() => {
  if (agent.value) return `Message ${agent.value.id}`
  const input = text.value.trimStart()
  if (input.startsWith('/') || (input.startsWith('!') && shellCommand(input, !!files.value.length || !!images.value.length))) return 'Run command'
  if (/^\?(?!\?)\s*\S/.test(input)) return 'Ask on the side'
  return queueing.value ? 'Queue message' : 'Send message'
})
const stopLabel = computed(() => {
  const s = props.session
  if (s.shellRunning.value) return 'Stop command'
  if (s.compacting.value) return 'Stop compacting'
  if (s.retry.value) return 'Stop retrying'
  if (!s.queueSupported.value) return 'Stop · queued input may start another turn'
  return waiting.value ? 'Stop and take back queued messages' : 'Stop'
})
const placeholder = computed(() =>
  suggestion.value
  ?? (agent.value
    ? (agentBusy.value ? `Message ${agent.value.id}…` : agentWakes.value ? `Message ${agent.value.id}: it starts again…` : `${agent.value.id} isn't running. Esc goes back to the session.`)
    : queueing.value
      ? 'Queue a follow-up…'
      : props.session.planning.value
        ? 'Describe what to plan…'
        : props.session.atStart.value ? 'What are we working on?' : 'Ask omp to do something…'),
)
</script>

<template>
  <div>
    <QueuedMessages
      v-if="!agent"
      :session="session"
      :blocked="blocked"
      @edit="editQueued"
    />
    <div
      ref="root"
      class="composer soft-edge"
      :class="{ tall, sized: !tall && ui.composerHeight.value > 0 }"
      :style="ui.composerHeight.value ? { '--text-height': `${ui.composerHeight.value}px` } : undefined"
    >
      <div
        class="grip"
        role="separator"
        tabindex="0"
        aria-orientation="horizontal"
        aria-label="Height of the message box"
        :aria-valuenow="ui.composerHeight.value || undefined"
        :aria-valuetext="ui.composerHeight.value ? `${ui.composerHeight.value} pixels` : 'Grows with the text'"
        title="Drag to resize · double-click to grow with the text"
        @pointerdown.prevent="dragHeight"
        @dblclick="setHeight(0)"
        @keydown="keyHeight"
      />
      <!-- Above the transcript blur, below the writing surface. -->
      <canvas
        class="field-under matrix"
        aria-hidden="true"
      />
      <!-- The spectrum lives on the inside edge, clear of the controls and above the glass. -->
      <canvas
        v-show="settings.composer.living"
        ref="lights"
        class="lights-row"
        aria-hidden="true"
      />
      <!-- Something dragged from the file manager: while it's anywhere in the window the composer
           shows it takes files; over it, what a drop does. -->
      <div
        v-if="drop.dragging.value"
        class="drop-target"
        :class="{ over: dropping }"
      >
        <template v-if="dropping">
          <span
            class="drop-tile"
            aria-hidden="true"
          >
            <UIcon
              name="i-lucide-paperclip"
              class="size-4"
            />
          </span>
          <span>Drop to attach. A folder goes in as its path.</span>
        </template>
      </div>
      <div
        v-if="slash?.length"
        ref="menu"
        class="nav-surface absolute inset-x-0 bottom-full z-10 mb-2 max-h-80 overflow-y-auto rounded-lg border border-default bg-default p-1 shadow-lg"
      >
        <button
          v-for="(c, i) in slash"
          :key="`${c.source}:${c.name}`"
          type="button"
          class="flex w-full items-baseline gap-2 rounded px-2 py-1.5 text-left text-sm"
          :class="i === selected ? 'bg-elevated' : ''"
          :data-on="i === selected || undefined"
          @mouseenter="selected = i"
          @click="text = `/${c.name} `; focusInput()"
        >
          <span class="font-mono text-highlighted">/{{ c.name }}</span>
          <span
            v-if="c.input?.hint"
            class="font-mono text-xs text-dimmed"
          >{{ c.input.hint }}</span>
          <span class="min-w-0 flex-1 truncate text-muted">{{ c.description }}</span>
          <UBadge
            :label="c.source"
            size="sm"
            variant="subtle"
            color="neutral"
          />
        </button>
      </div>
      <div
        v-else-if="picks.length || scopes.length > 1"
        ref="menu"
        class="nav-surface absolute inset-x-0 bottom-full z-10 mb-2 max-h-80 overflow-y-auto rounded-lg border border-default bg-default p-1 shadow-lg"
        role="listbox"
        aria-label="Mentions"
      >
        <!-- The kinds the list can show: one narrows it (plans/W42 §3.1). -->
        <div
          v-if="scopes.length > 1"
          class="flex flex-wrap gap-0.5 px-1 pt-0.5 pb-1"
        >
          <button
            v-for="sc in scopes"
            :key="sc.value"
            type="button"
            class="rounded px-1.5 py-0.5 text-xs"
            :class="scope === sc.value ? 'bg-elevated text-highlighted' : 'text-dimmed hover:text-default'"
            @mousedown.prevent
            @click="scope = sc.value"
          >
            {{ sc.label }}
          </button>
        </div>
        <p
          v-if="!picks.length"
          class="px-2 py-1 text-xs text-dimmed"
        >
          {{ token?.query ? 'No matches.' : 'Nothing here yet: type to search.' }}
        </p>
        <button
          v-for="(p, i) in picks"
          :key="p.file ? `f:${p.file.path}` : `${p.row.kind}:${p.row.insert}`"
          type="button"
          role="option"
          :aria-selected="i === selected"
          class="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-sm"
          :class="i === selected ? 'bg-elevated' : ''"
          :data-on="i === selected || undefined"
          @mouseenter="selected = i"
          @mousedown.prevent
          @click="pick(p)"
        >
          <template v-if="p.file">
            <UIcon
              :name="p.file.dir ? 'i-lucide-folder' : 'i-lucide-file'"
              class="size-4 shrink-0 text-dimmed"
            />
            <span class="shrink-0 font-mono text-highlighted">{{ baseName(p.file.path) }}{{ p.file.dir ? '/' : '' }}</span>
            <span class="min-w-0 flex-1 truncate font-mono text-xs text-dimmed">{{ whereIs(p.file.path) }}</span>
            <span
              v-if="p.file.dirty"
              class="size-1.5 shrink-0 rounded-full bg-warning"
              title="Uncommitted changes"
            />
          </template>
          <template v-else>
            <UIcon
              :name="p.row.icon"
              class="size-4 shrink-0 text-dimmed"
            />
            <span class="min-w-0 shrink truncate text-highlighted">{{ p.row.label }}</span>
            <span class="min-w-0 flex-1 truncate text-xs text-dimmed">{{ p.row.detail }}</span>
          </template>
        </button>
      </div>
      <!-- Earlier prompts by search, Ctrl+R (plans/W42 §3.4). -->
      <div
        v-else-if="hist"
        class="layer absolute inset-x-0 bottom-full z-10 mb-2 rounded-lg border border-default bg-default p-1 shadow-lg"
      >
        <UInput
          ref="histInput"
          v-model="hist.query"
          icon="i-lucide-history"
          placeholder="Search earlier prompts"
          size="sm"
          variant="none"
          class="w-full"
          @keydown="histKey"
          @blur="hist = undefined"
        />
        <div class="max-h-72 overflow-y-auto">
          <p
            v-if="!hist.results.length"
            class="px-2 py-1 text-xs text-dimmed"
          >
            No earlier prompt has these words.
          </p>
          <button
            v-for="(p, i) in hist.results"
            :key="i"
            type="button"
            class="block w-full truncate rounded px-2 py-1 text-left text-sm"
            :class="i === hist.at ? 'bg-elevated text-highlighted' : 'text-default'"
            @mouseenter="hist.at = i"
            @mousedown.prevent="takeHistory(p)"
          >
            {{ p }}
          </button>
        </div>
      </div>
      <!-- A long paste: omp's choice of how to attach it (plans/W42 §3.2). -->
      <div
        v-else-if="pasteAsk !== undefined"
        class="layer absolute inset-x-0 bottom-full z-10 mb-2 rounded-lg border border-default bg-default p-2 shadow-lg"
      >
        <p class="mb-1.5 text-sm text-highlighted">
          Pasted {{ pasteAsk.split('\n').length }} lines. Attach them as…
        </p>
        <div class="flex flex-wrap gap-1">
          <UButton
            label="A block"
            title="Folded in the message; omp gets it wrapped as an attachment"
            size="xs"
            color="neutral"
            @click="answerPaste('block')"
          />
          <UButton
            label="A file in the session"
            title="Saved as local://paste-N.md, which the message points to"
            size="xs"
            color="neutral"
            variant="outline"
            @click="answerPaste('file')"
          />
          <UButton
            label="Inline"
            title="Folded in the message; omp gets the text as it is"
            size="xs"
            color="neutral"
            variant="outline"
            @click="answerPaste('inline')"
          />
          <UButton
            label="Editable text"
            size="xs"
            color="neutral"
            variant="ghost"
            @click="answerPaste('text')"
          />
          <UButton
            label="Cancel"
            size="xs"
            color="neutral"
            variant="link"
            class="ms-auto"
            @click="pasteAsk = undefined"
          />
        </div>
      </div>
      <!-- Send later at a time (plans/W42 §3.8). -->
      <div
        v-else-if="atTime !== undefined"
        class="layer absolute inset-x-0 bottom-full z-10 mb-2 flex items-center gap-2 rounded-lg border border-default bg-default p-2 shadow-lg"
      >
        <span class="text-sm text-highlighted">Send at</span>
        <UInput
          v-model="atTime"
          type="time"
          size="sm"
          autofocus
          @keydown.enter.prevent="sendAt"
          @keydown.esc.prevent="atTime = undefined; focusInput()"
        />
        <UButton
          label="Schedule"
          size="xs"
          color="neutral"
          @click="sendAt"
        />
        <UButton
          label="Cancel"
          size="xs"
          color="neutral"
          variant="link"
          @click="atTime = undefined; focusInput()"
        />
      </div>
      <ModeForm
        v-else-if="modeForm"
        v-model:kind="modeForm"
        :session="session"
        :text="expanded.trim()"
        @used="text = ''; pastes = new Map()"
      />

      <SideCard
        v-model:earlier="sideEarlier"
        :session="session"
      />
      <div
        v-if="warning"
        class="mb-2 flex flex-wrap items-center gap-1 pe-8 text-sm text-warning"
        role="alert"
      >
        <span>{{ warning.reason }}</span>
        <UButton
          v-if="warning.reload && canReloadKeep(session.commands.value)"
          label="Reload and keep cache"
          :disabled="commandBusy"
          size="xs"
          variant="soft"
          color="neutral"
          :loading="sending"
          @click="send('reload')"
        />
        <UButton
          label="Clear draft"
          size="xs"
          variant="link"
          color="neutral"
          :disabled="sending"
          @click="clearAll"
        />
      </div>

      <AttachmentPanel
        :session="session"
        :files="files"
        :paths="attachmentPaths"
        :text="expanded"
        :images="images.length"
        :pictures="imageUrls"
        @resume-editing="restoreInput"
        @open="openFile"
        @remove="f => (files = files.filter(x => x !== f))"
        @open-picture="i => showPreview('image', i + 1)"
        @remove-picture="removeImage"
      />

      <!-- Position editor controls against the input, not the queue or attachments above it. -->
      <div class="relative">
        <UButton
          :icon="tall ? 'i-lucide-minimize-2' : 'i-lucide-maximize-2'"
          color="neutral"
          variant="ghost"
          size="xs"
          class="absolute -top-0.5 right-0 z-1 size-7 justify-center rounded-full p-0 text-muted"
          :aria-label="tall ? 'Make the prompt box short' : 'Make the prompt box tall'"
          :aria-pressed="tall"
          @click="tall = !tall; focusInput()"
        />
        <span
          v-if="recalled >= 0"
          class="mark"
        ><template v-if="unsentShown">Unsent · </template><span class="num">{{ recalled + 1 }}</span> of <span class="num">{{ prompts.length }}</span> ↑ ↓</span>
        <UKbd
          v-else-if="suggestion && !text"
          value="Tab"
          size="sm"
          class="mark"
          title="Tab puts the suggestion in"
        />
      </div>
      <UChatPrompt
        ref="prompt"
        v-model="text"
        :placeholder="placeholder"
        :submit-on-enter="false"
        :autofocus="false"
        variant="naked"
        :ui="{
          root: 'gap-2 rounded-none p-0 before:hidden',
          body: 'min-h-12 ps-1.5 pe-8',
          base: 'px-0 py-1 text-[15px] leading-6 text-highlighted placeholder:text-muted',
          footer: '@container',
        }"
        @keydown.capture="onPlainKeydown"
        @keyup="readCaret"
        @mouseup="readCaret"
        @paste="onPaste"
      >
        <template
          v-if="markdown"
          #body
        >
          <ComposerEditor
            ref="editor"
            v-model="text"
            :placeholder="placeholder"
            :attached="attached"
            :chip-name="chipName"
            :on-key="onKeydown"
            :on-paste="onPaste"
            :active="active"
            @caret="updateCaret"
            @preview="showPreview"
            @open="openFile"
          />
        </template>
        <template #footer>
          <div class="flex w-full min-w-0 flex-col gap-1">
            <p
              v-if="held || session.admitting.value"
              role="status"
              class="text-xs text-muted"
            >
              {{ held ? 'Draft not sent. Press Send again when ready.' : 'Waiting for omp to accept your message…' }}
            </p>
            <!-- omp's magic keywords in the text, and what each does (plans/W42 §3.9). -->
            <p
              v-if="keywordsHere.length"
              class="truncate text-xs text-dimmed"
            >
              <template
                v-for="(k, i) in keywordsHere"
                :key="k.word"
              >
                {{ i ? ' · ' : '' }}<span class="kw">{{ k.word }}</span> {{ keywordNote(k) }}
              </template>
            </p>
            <div class="flex w-full min-w-0 items-end gap-1">
              <SessionControls
                :session="session"
                :later-menu="session.caps.value.schedule && text.trim() && !agent ? laterMenu : undefined"
                class="min-w-0 flex-1"
                @attach="attach"
                @form="openMode"
              />
              <UTooltip
                v-if="!agent && waiting && session.streaming.value && session.queueSupported.value && !session.shellRunning.value && !session.compacting.value && !session.retry.value"
                text="Stop and use queued messages · interrupts this turn and continues with the model"
              >
                <UButton
                  type="button"
                  icon="i-lucide-list-restart"
                  aria-label="Stop and use queued messages"
                  label="Stop and use queued messages"
                  :ui="{ label: 'hidden @4xl:inline' }"
                  variant="soft"
                  color="neutral"
                  size="xs"
                  class="h-8 shrink-0"
                  :disabled="session.controlBusy.value || session.admitting.value"
                  @click="stop(true)"
                />
              </UTooltip>
              <UButton
                v-if="stopping"
                type="button"
                icon="i-lucide-square"
                :title="`${stopLabel} · Esc`"
                :aria-label="stopLabel"
                color="neutral"
                class="ms-1 size-8 shrink-0 justify-center rounded-full"
                :disabled="session.controlBusy.value"
                @click="stop()"
              />
              <UButton
                v-if="!stopping || queueing"
                type="button"
                color="neutral"
                size="md"
                :icon="sendLabel === 'Queue message' ? 'i-lucide-list-end' : 'i-lucide-arrow-up'"
                :title="`${sendLabel} · Enter`"
                :aria-label="sendLabel"
                class="ms-1 size-8 shrink-0 justify-center rounded-full p-0 disabled:bg-accented disabled:text-muted disabled:opacity-100 motion-safe:transition-[background-color,color,scale] motion-safe:enabled:active:scale-95"
                :disabled="sendBusy || !hasDraft || pasteAsk !== undefined"
                @mousedown.prevent
                @click.prevent="send('send')"
              />
            </div>
          </div>
        </template>
      </UChatPrompt>
      <UModal
        v-if="preview"
        default-open
        :title="preview.title"
        :ui="{ content: preview.kind === 'image' ? 'max-w-5xl' : 'max-w-3xl' }"
        @after:leave="preview = undefined"
      >
        <template #body>
          <LazyImageView
            v-if="preview.kind === 'image'"
            :src="preview.content"
            :alt="preview.title"
            class="h-[70dvh]"
          />
          <pre
            v-else
            class="text-sm leading-6 whitespace-pre-wrap [overflow-wrap:anywhere] select-text"
          >{{ preview.content }}</pre>
        </template>
      </UModal>
    </div>
  </div>
</template>

<style scoped>
.composer {
  position: relative;
  padding: 12px;
  background: var(--ui-bg);
  /* The edge is drawn by `.soft-edge` (main.css). */
  border: 1px solid transparent;
  border-radius: 12px;
}
@media (prefers-reduced-motion: no-preference) {
  .composer { transition: border-radius .22s var(--ease-out), border-color .2s var(--ease-out); }
}
.queue-shelf + .composer { border-radius: 0 0 12px 12px; }
.composer :deep(:is(textarea, .ProseMirror)) { caret-color: var(--ui-primary); }
.composer :deep(.ProseMirror [data-placeholder]::before) { color: var(--ui-text-muted); }
/* About 60% of the panel: room to write a long message and see it whole. The textarea sizes
   itself inline as it grows, hence the !important. */
.composer.tall :deep(:is(textarea, .composer-editor)) { height: 55vh !important; max-height: none; }
.composer.tall :deep(.ProseMirror), .composer.sized :deep(.ProseMirror) { min-height: 100%; }
.composer.sized :deep(:is(textarea, .composer-editor)) { height: min(var(--text-height), 70dvh) !important; max-height: none; }
/* Over the top edge, clear of the queue's shelf above and the text below. */
.grip { position: absolute; z-index: 2; top: -4px; right: 14px; left: 14px; height: 9px; cursor: ns-resize; touch-action: none; }
.grip::after { content: ''; position: absolute; top: 4px; left: 50%; width: 36px; height: 3px; translate: -50% 0; border-radius: 2px; background: var(--ui-border-accented); opacity: 0; transition: opacity .15s ease-out; }
.grip:is(:hover, :active, :focus-visible)::after { opacity: 1; }
.grip:focus-visible { outline: none; }
.grip:focus-visible::after { background: var(--ui-text-highlighted); }
.drop-target {
  position: absolute;
  inset: 0;
  z-index: 3;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 0 2rem;
  border: 1.5px dashed color-mix(in srgb, var(--ui-primary) 45%, transparent);
  border-radius: inherit;
  font-size: 13px;
  color: var(--ui-primary);
  pointer-events: none;
  transition: background-color .15s var(--ease-out), border-color .15s var(--ease-out);
}
.drop-target.over {
  border-style: solid;
  border-color: var(--ui-primary);
  bottom: 46px;
  border-bottom: 0;
  border-end-start-radius: 0;
  border-end-end-radius: 0;
  background: color-mix(in srgb, var(--ui-bg) 94%, var(--ui-primary));
  color: var(--ui-text-highlighted);
}
.drop-tile { display: grid; place-items: center; flex: none; }
:root:not([data-preset="minimal"]) .drop-target.over::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  background: linear-gradient(var(--ui-primary) 1px, transparent 1px),
    linear-gradient(90deg, var(--ui-primary) 1px, transparent 1px);
  background-size: 14px 14px;
  mask-image: radial-gradient(ellipse, transparent 25%, #000);
  opacity: .16;
}
:root:not([data-preset="minimal"]) .drop-tile {
  width: 32px;
  height: 32px;
  border-radius: 8px;
  border: 1px solid var(--ui-border-accented);
  background: var(--ui-bg-elevated);
  color: var(--ui-primary);
}
@media (prefers-reduced-motion: no-preference) {
  :root:not([data-preset="minimal"]) .drop-tile { animation: lift .16s var(--ease-out); }
  :root[data-preset="digitization"] .drop-tile { animation-timing-function: steps(4); }
}
@keyframes lift { from { transform: translateY(4px) scale(.88); } }
/* Keep the transcript frosted beneath the composer's glow. */
:root:is([data-preset="clean"], [data-preset="digitization"]) .composer {
  --shine: #ffffffea;
  padding-bottom: 13px;
  background: linear-gradient(to bottom, color-mix(in srgb, var(--ui-bg) 78%, transparent), color-mix(in srgb, var(--ui-bg) 50%, transparent));
  -webkit-backdrop-filter: blur(16px) saturate(1.2);
  backdrop-filter: blur(16px) saturate(1.2);
  box-shadow: inset 0 1px var(--shine), 0 2px 4px -2px #0001, 0 8px 18px -10px #0002;
}
:root:is([data-preset="clean"], [data-preset="digitization"]).dark .composer { --shine: #ffffff18; }
:root:is([data-preset="clean"], [data-preset="digitization"]) .queue-shelf + .composer { --shine: transparent; }
:root:is([data-preset="clean"], [data-preset="digitization"]) .composer:focus-within { border-color: color-mix(in srgb, var(--ui-primary) 12%, transparent); }
/* Its own layer, so its frames don't repaint the frosted composer around it. */
.lights-row { position: absolute; bottom: 0; left: 0; display: none; width: 100%; height: 12px; pointer-events: none; transform: translateZ(0); }
:root:is([data-preset="clean"], [data-preset="digitization"]) .lights-row { display: block; }
:root[data-preset="digitization"] .lights-row { image-rendering: pixelated; }
.mark { position: absolute; top: 3px; right: 34px; z-index: 1; font-size: 12px; color: var(--ui-text-dimmed); pointer-events: none; }
/* omp's own tint for its keywords: a warm gradient on the word. */
.kw { background: linear-gradient(90deg, var(--ui-primary), var(--ui-warning)); -webkit-background-clip: text; background-clip: text; color: transparent; font-weight: 600; }
</style>
