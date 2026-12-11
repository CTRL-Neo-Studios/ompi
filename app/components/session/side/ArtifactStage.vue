<script setup lang="ts">
// An artifact beside the chat (plans/ARTIFACTS.md §3.4): the right sidebar widened into a stage.
// Its versions step from the first write to the file on disk; each kind shows rendered or as
// source, and while omp writes it, its text as it comes. A page runs in a sandboxed frame (§4):
// no access to the app, no network unless the user allows a host for that artifact, and it
// reports its errors, what it logs and blocked loads here. Asking for a change, pointing at an
// element and sending the errors only fill in the composer (§3.6). The newest version's source
// is the user's to edit (plans/W14-artifacts.md §3.1); each kind has its own tools (§3.5).
import type { DropdownMenuItem } from '@nuxt/ui'
import { writeHtml, writeText } from '@tauri-apps/plugin-clipboard-manager'
import { ask, save } from '@tauri-apps/plugin-dialog'
import { openPath, openUrl, revealItemInDir } from '@tauri-apps/plugin-opener'
import type { Session } from '~/composables/useSession'
import { background, errorText } from '~/utils/background'
import { KIND_LABEL, artifactTargets, blockedHost, droppedLines, kindOf, pageMessage, pointPrompt, sourceBlock, titleOf, wrapsByDefault } from '~/utils/omp/artifacts'
import { host } from '~/utils/omp/host'
import type { ArtifactContent, ArtifactVersion } from '~/utils/omp/host'
import { draftTail } from '~/utils/omp/live'
import { chordMap, kbds } from '~/utils/shortcuts'
import { vMenu } from '~/utils/menus'
import { documentHtml, htmlPage } from '~/utils/document-html'
import { copyPicture, pngBase64, rasterize } from '~/utils/picture'
import type { DocumentStats } from './DocumentEditor.vue'
import { locate, reviewPrompt, sendPrompt, waitingForOmp } from '~/utils/omp/comments'
import type { Thread } from '~/utils/omp/comments'

/** `active`: its tab is the one shown in the sidebar (plans/W20-sidebar-tabs.md §3.2). */
const props = defineProps<{ session: Session, name: string, path: string, active: boolean }>()
/** `needs`: something here waits on the user, which marks the artifact's tab. */
const emit = defineEmits<{ needs: [on: boolean] }>()
const toast = useToast()
const report = useReport()()

const kind = computed(() => kindOf(props.name))
const versions = ref<ArtifactVersion[]>([])
/** The version shown; -1 until the list arrives. */
const index = ref(-1)
const content = shallowRef<ArtifactContent>()
const error = ref('')
// Versions written by tool calls never change; the last one may be the file on disk, which can.
const cache = new Map<number, ArtifactContent>()

async function loadVersions(): Promise<void> {
  const file = props.session.sessionFile.value
  if (!file) return
  try {
    const h = (await host.artifactHistory(file)).find(a => a.name === props.name)
    if (!h) {
      error.value = 'This artifact is no longer in the session\'s folder.'
      return
    }
    const latest = index.value < 0 || index.value === versions.value.length - 1
    cache.delete(versions.value.length - 1)
    versions.value = h.versions
    error.value = ''
    // On the newest version, follow new ones; on an older one, stay put. When the index stays,
    // nothing else reloads it, and the file on disk may have changed.
    const before = index.value
    if (latest) index.value = h.versions.length - 1
    if (index.value === before) void loadContent()
  }
  catch (e) {
    error.value = errorText(e)
  }
}

async function loadContent(): Promise<void> {
  const file = props.session.sessionFile.value
  const i = index.value
  if (!file || i < 0) return
  const hit = cache.get(i)
  if (hit) {
    content.value = hit
    return
  }
  try {
    const c = await host.artifactVersion(file, props.name, i)
    cache.set(i, c)
    if (index.value === i) content.value = c
  }
  catch (e) {
    error.value = errorText(e)
  }
}

watch(() => props.name, () => {
  cache.clear()
  versions.value = []
  index.value = -1
  content.value = undefined
  void loadVersions()
}, { immediate: true })
watch(index, () => void loadContent())
// New versions land as turns finish.
watch(() => props.session.settled.value, () => void loadVersions())

function reload(): void {
  cache.clear()
  reloads.value++
  void loadVersions()
}

// While omp writes this artifact (a `write` the model is still writing, or running), the end of
// its text shows as it comes, as plain text: highlighting it, rendering a page or laying out the
// whole of a long file per delta would cost frames. The newest version loads once the write lands.
const TAIL_LINES = 300
const writing = computed(() => {
  for (const c of props.session.live.value.tools.values())
    if (c.name === 'write' && c.status === 'running' && artifactTargets(c)[0] === props.name) return c
  return undefined
})
const written = computed(() => {
  const c = writing.value
  if (c?.draft !== undefined) return draftTail(c.draft, 'content', TAIL_LINES) ?? { text: '', lines: 0 }
  const all = String(c?.args.content ?? '').split('\n')
  return { text: all.slice(-TAIL_LINES).join('\n'), lines: c ? all.length : 0 }
})

// ── Editing by hand (plans/W14-artifacts.md §3.1) ─────────────────────────────────────────
// The user edits the newest version's source. It saves after a pause, as one version per run of
// edits, and only over the file the editor started from; omp is told before the next message.
const SAVE_AFTER = 800
/** A run of edits ends after this long without a save, or when omp touches the file. */
const RUN_GAP = 5 * 60_000
/** omp is writing or editing this artifact: the editor waits. */
const busy = computed(() => {
  for (const c of props.session.live.value.tools.values())
    if ((c.name === 'write' || c.name === 'edit') && c.status === 'running' && artifactTargets(c).includes(props.name)) return true
  return false
})
const newest = computed(() => index.value >= 0 && index.value === versions.value.length - 1)
const editable = computed(() => newest.value && !busy.value && content.value?.kind === 'text' && !content.value.truncated)
/** What the editor shows. */
const editorText = ref('')
/** What the user has typed since, saved or not: an SVG's picture follows it. */
const typed = ref<string>()
/** The user's text not saved yet. */
let draft: string | undefined
/** The file as the editor last loaded or saved it: all a save may write over. */
let base: string | undefined
let run = 0
let lastSave = 0
let timer: ReturnType<typeof setTimeout> | undefined
let saving: Promise<void> = Promise.resolve()
/** A save found the file changed: the next load replaces the editor's text. */
let reloadEditor = false
/** The version that keeps the user's text, after the file changed under the editor. */
const keptAt = ref<number>()

watch(content, (c) => {
  if (c?.kind !== 'text') return
  // The user's newer text stays until it is saved.
  if (draft !== undefined && newest.value && !reloadEditor) return
  editorText.value = c.text
  typed.value = undefined
  if (newest.value) {
    base = c.text
    reloadEditor = false
  }
})

function onEdit(text: string): void {
  // Editors also report text they were given; only a change from the file is the user's.
  if (!editable.value || (draft === undefined && text === base)) return
  draft = text
  typed.value = text
  showChanges.value = false
  clearTimeout(timer)
  timer = setTimeout(() => void flush(), SAVE_AFTER)
}

/** Save what the user typed, now. Saves run one at a time, each over the last one's file. */
function flush(): Promise<void> {
  clearTimeout(timer)
  const file = props.session.sessionFile.value
  const name = props.name
  saving = saving.then(async () => {
    let kept = false
    while (draft !== undefined && file && base !== undefined) {
      const text = draft
      draft = undefined
      if (!run || Date.now() - lastSave > RUN_GAP) run = Date.now()
      lastSave = Date.now()
      // A write that fails leaves this text waiting, unless newer text was typed since.
      const wrote = await host.artifactWrite(file, name, text, base, run).catch((e: unknown) => {
        draft ??= text
        throw e
      })
      if (wrote) {
        base = text
        props.session.noteEdited(name)
      }
      else {
        // Changed under the editor: this text, and any typed since, is kept as a version.
        kept = true
        run = 0
      }
    }
    reloadEditor ||= kept
    await loadVersions()
    if (kept) keptAt.value = versions.value.findLastIndex(v => v.tool === 'user')
  }).catch((e: unknown) => {
    report(e)
  })
  return saving
}
onBeforeUnmount(() => {
  if (draft !== undefined) void flush()
})

watch(busy, (now) => {
  // omp touching the file ends the run; what the user typed is saved first. Once omp is done,
  // its version loads.
  if (now && draft !== undefined) void flush()
  run = 0
  if (!now) void loadVersions()
})

/** Make the version shown the newest again: one more version, the user's. */
async function restore(): Promise<void> {
  const file = props.session.sessionFile.value
  const c = content.value
  if (!file || c?.kind !== 'text' || c.truncated) return
  await saving
  const last = await host.artifactVersion(file, props.name, versions.value.length - 1)
  if (last.kind !== 'text' || last.truncated) throw new Error('The newest version is too large to replace here.')
  run = 0
  if (!await host.artifactWrite(file, props.name, c.text, last.text, Date.now())) throw new Error('The file just changed. Try again.')
  props.session.noteEdited(props.name)
  // Follow the newest version, which is now this one.
  index.value = -1
  await loadVersions()
}

// ── Documents (plans/W14-artifacts.md §3.2) ────────────────────────────────────────────────
const docEditor = useTemplateRef<{ jump: (pos: number) => void, commentOnSelection: () => boolean }>('docEditor')
/** The document's headings and word count, from its editor. */
const stats = ref<DocumentStats>()
const LEVEL_PAD: Record<number, string> = { 1: '', 2: 'pl-4', 3: 'pl-7', 4: 'pl-10', 5: 'pl-12', 6: 'pl-14' }
const outline = computed<DropdownMenuItem[]>(() => (stats.value?.headings ?? []).map(h => ({ label: h.text, class: LEVEL_PAD[h.level], onSelect: () => docEditor.value?.jump(h.from) })))
/** Mark what the version shown changed from the one before it: on by itself when omp's new
 *  version lands while the document is open, off once the user types. */
const showChanges = ref(false)
const previousText = ref<string>()
// Keyed on the newest version, not the count: omp's write can replace a "Changed on disk" one.
watch(() => versions.value.at(-1), (v, was) => {
  if (was && v && v.at !== was.at && (v.tool === 'write' || v.tool === 'edit')) showChanges.value = true
})
watch([showChanges, index], async ([on, i]) => {
  previousText.value = undefined
  const file = props.session.sessionFile.value
  if (!on || i < 1 || !file || kind.value !== 'document') return
  try {
    // Versions before the newest never change, so the cache keeps them.
    const c = cache.get(i - 1) ?? await host.artifactVersion(file, props.name, i - 1)
    cache.set(i - 1, c)
    if (showChanges.value && index.value === i && c.kind === 'text') previousText.value = c.text
  }
  catch (e) {
    report(e)
  }
})

/** Lines the user added that omp's newest version left out (W14 §6 (a): a model can read the
 *  file and still write it back from memory). */
const dropped = ref<string[]>([])
watch(() => versions.value.at(-1)?.at, async () => {
  dropped.value = []
  const v = versions.value
  const n = v.length
  const file = props.session.sessionFile.value
  if (!file || n < 3 || v[n - 2]!.tool !== 'user' || (v[n - 1]!.tool !== 'write' && v[n - 1]!.tool !== 'edit')) return
  try {
    const [a, b, c] = await Promise.all([n - 3, n - 2, n - 1].map(i => host.artifactVersion(file, props.name, i)))
    if (a?.kind === 'text' && b?.kind === 'text' && c?.kind === 'text') dropped.value = droppedLines(a.text, b.text, c.text)
  }
  catch {
    // A version that can't be read: nothing to compare.
  }
})
const stream = useTemplateRef<HTMLElement>('stream')
// Follows the end while the reader is there; scrolling up stops it.
let pinned = true
watch(written, () => {
  const el = stream.value
  if (el && pinned) el.scrollTop = el.scrollHeight
}, { flush: 'post' })
function onStreamScroll(): void {
  const el = stream.value
  if (el) pinned = el.scrollTop + el.clientHeight >= el.scrollHeight - 40
}

/** Code is only ever source. */
const hasPreview = computed(() => kind.value !== 'code')
const mode = ref<'preview' | 'source'>('preview')
// A photo has no source to show.
const showSource = computed(() => !hasPreview.value || (mode.value === 'source' && content.value?.kind !== 'image'))
/** Long lines wrap or scroll sideways: as the file's kind reads best, until the user says. */
const wrap = ref<boolean>()
const wraps = computed(() => wrap.value ?? wrapsByDefault(props.name))
watch(() => props.name, () => (wrap.value = undefined))

// Pages are served on the `artifact:` scheme under a token good for one load (Rust `pages.rs`),
// so every new version, allowed host or reload asks for a new one. The frame exists only while
// this session is in front and the page's tab is shown, so one page runs at a time.
const tabs = useTabs()
const front = computed(() => tabs.activeSession.value === props.session)
const livePage = computed(() => kind.value === 'page' && !showSource.value && front.value && props.active && index.value >= 0 && !writing.value)
/** Hosts the user let each page load from, by session file and artifact (D3). */
const allowedHosts = useLocalStorage<Record<string, string[]>>('ompi:artifact-hosts', {})
const hostsKey = computed(() => `${props.session.sessionFile.value}#${props.name}`)
const hosts = computed(() => allowedHosts.value[hostsKey.value] ?? [])
const reloads = ref(0)
const pageUrl = ref<string>()
const frame = useTemplateRef<HTMLIFrameElement>('frame')
/** What the page reported: its errors and what it wrote to its console, and the hosts it tried
 *  to load from. */
const consoleLines = ref<{ level: 'error' | 'warn' | 'log', text: string }[]>([])
const pageErrors = computed(() => consoleLines.value.filter(l => l.level === 'error').map(l => l.text))
const blocked = ref<string[]>([])
const showConsole = ref(false)
/** Point at…: the next click in the page names an element instead of reaching the page. */
const picking = ref(false)
function pick(on: boolean): void {
  picking.value = on
  frame.value?.contentWindow?.postMessage({ ompi: 'artifact', kind: 'pick', on }, '*')
}
/** A page at a phone's or a tablet's width, or as wide as the stage. */
const PAGE_SIZES = [
  { value: 'phone', label: 'Phone', width: 390 },
  { value: 'tablet', label: 'Tablet', width: 820 },
  { value: 'full', label: 'Full', width: 0 },
] as const
const pageSize = ref<(typeof PAGE_SIZES)[number]['value']>('full')
const pageBox = useTemplateRef<HTMLElement>('pageBox')
const { width: boxW, height: boxH } = useElementSize(pageBox)
/** The frame at its size's width; a stage narrower than that shows it whole, scaled down. */
const frameStyle = computed(() => {
  const w = PAGE_SIZES.find(s => s.value === pageSize.value)!.width
  if (!w || !boxW.value) return undefined
  const scale = Math.min(1, boxW.value / w)
  return { width: `${w}px`, height: `${boxH.value / scale}px`, transform: `scale(${scale})`, transformOrigin: 'top left', marginLeft: `${(boxW.value - w * scale) / 2}px` }
})
/** The version the console's lines are about. */
let shownVersion = -1
watch([livePage, index, hosts, reloads], async () => {
  pageUrl.value = undefined
  picking.value = false
  const file = props.session.sessionFile.value
  const i = index.value
  // A page that stops (its tab hidden, its session behind) keeps what its last run reported, so
  // its errors still mark the tab; a new run, or another version, starts a new console.
  if (livePage.value || i !== shownVersion) {
    consoleLines.value = []
    blocked.value = []
  }
  shownVersion = i
  if (!livePage.value || !file) return
  try {
    const url = await host.artifactPage(file, props.name, i, hosts.value)
    if (livePage.value && index.value === i) pageUrl.value = url
  }
  catch (e) {
    error.value = errorText(e)
  }
}, { immediate: true })

const note = (level: 'error' | 'warn' | 'log', text: string) => (consoleLines.value = [...consoleLines.value, { level, text }].slice(-200))
const noteError = (text: string) => note('error', text)
// The frame's origin is "null", so its messages are known by their window, nothing else.
useEventListener(window, 'message', (e: MessageEvent) => {
  if (!frame.value || e.source !== frame.value.contentWindow) return
  const m = pageMessage(e.data)
  if (m?.kind === 'error') noteError(m.text)
  else if (m?.kind === 'log') note(m.level, m.text)
  else if (m?.kind === 'picked') {
    // Only as the answer to Point at…: a page can't put text in the composer by itself.
    if (!picking.value) return
    picking.value = false
    if (m.element) compose(pointPrompt(url.value, m.element), true)
  }
  else if (m?.kind === 'link') background(() => openLink(m.url), report)
  else if (m?.kind === 'blocked') {
    const h = blockedHost(m.url)
    if (!h) noteError(`Blocked ${m.url || 'a load'} (${m.directive})`)
    else if (!blocked.value.includes(h)) blocked.value = [...blocked.value, h]
  }
})
// A page trying to navigate its frame away is stopped by the app's own CSP, and reported here.
useEventListener(document, 'securitypolicyviolation', (e: SecurityPolicyViolationEvent) => {
  if (pageUrl.value && e.effectiveDirective === 'frame-src') noteError(`The page tried to open ${e.blockedURI}`)
})
async function openLink(url: string): Promise<void> {
  if (await ask(`Open ${url} in your browser?`, { title: 'The page wants to open a link', kind: 'info', okLabel: 'Open', cancelLabel: 'Cancel' })) await openUrl(url)
}
function allow(): void {
  allowedHosts.value = { ...allowedHosts.value, [hostsKey.value]: [...hosts.value, ...blocked.value] }
}

/** Put text in the composer for the user to finish and send: in place of what is there, or
 *  after it. */
function compose(text: string, append = false): void {
  // The composer is in the conversation, which a stage over the whole width hides.
  ui.stageWide.value = false
  ui.composerInsert.value = { text, append, seq: (ui.composerInsert.value?.seq ?? 0) + 1 }
}
const url = computed(() => `local://artifacts/${props.name}`)
// ── Comments (plans/W14-artifacts.md §3.3) ─────────────────────────────────────────────────
const comments = useArtifactComments(props.session, () => props.name)
const showComments = ref(false)
const activeThread = ref<string>()
/** A thread being written, on these words. */
const pending = ref<Pick<Thread, 'quote' | 'prefix' | 'suffix'>>()
const openThreads = computed(() => comments.threads.value.filter(t => !t.resolved).length)
const loadComments = () => background(() => kind.value === 'document' ? comments.load() : undefined, report)
watch(() => props.name, loadComments, { immediate: true })
watch(() => props.session.settled.value, loadComments)
// omp's answers show as each call to its comments tool ends, not only when the turn does.
const commentCalls = computed(() => {
  let n = 0
  for (const c of props.session.live.value.tools.values()) {
    if (c.name === 'artifact_comments' && c.status !== 'running') n++
  }
  return n
})
watch(commentCalls, loadComments)
// Open threads show beside the document by themselves, once.
watch(openThreads, (n, was) => {
  if (n && !was) showComments.value = true
})
// What waits on the user marks the tab (plans/W20-sidebar-tabs.md §3): the page's errors, or a
// thread whose last word is omp's.
const needsUser = computed(() => pageErrors.value.length > 0 || comments.threads.value.some(t => !t.resolved && t.messages.at(-1)?.by !== 'user'))
watch(needsUser, on => emit('needs', on), { immediate: true })

function startComment(anchor: Pick<Thread, 'quote' | 'prefix' | 'suffix'>): void {
  pending.value = anchor
  showComments.value = true
}
function openThread(id: string): void {
  activeThread.value = id
  showComments.value = true
}
/** Bring a thread's words into view. */
function showThread(id: string): void {
  const t = comments.threads.value.find(x => x.id === id)
  const at = t && locate(editorText.value, t)
  if (at) docEditor.value?.jump(at.from)
}
const canAsk = computed(() => props.session.handle.value !== undefined)
const sendComments = () => background(() => props.session.prompt(sendPrompt(url.value, titleOf(props.name), waitingForOmp(comments.threads.value))), report)
const askForComments = () => background(() => props.session.prompt(reviewPrompt(url.value)), report)

const askForChange = () => compose(`Change ${url.value}: `)
const bringBack = () => compose(`Your last change to ${url.value} left out lines I had added. Put them back where they belong:\n\n\`\`\`text\n${dropped.value.join('\n')}\n\`\`\``)
const sendErrors = () => compose(`The page ${url.value} reports these errors. Fix them.\n\n\`\`\`text\n${pageErrors.value.join('\n\n')}\n\`\`\``)

// Keys for the stage the user sees (Settings › Shortcuts); they work while typing in the composer.
function step(by: number): void {
  if (versions.value.length) index.value = Math.max(0, Math.min(versions.value.length - 1, index.value + by))
}
const ui = useUi()
const root = useTemplateRef<HTMLElement>('root')
/** Its session is in front, its tab is the one shown, and the sidebar is open. */
const shown = () => front.value && !!root.value?.offsetParent && !root.value.closest('[inert]')
const whileShown = (fn: () => void) => ({ usingInput: true, handler: () => shown() && fn() })
// Not while the source editor has the keys: there ⌘[ and ⌘] indent.
const outsideEditor = (fn: () => void) => whileShown(() => !document.activeElement?.closest('.cm-editor') && fn())

// Printing a document (§3.2): a copy of it, drawn as a reply draws Markdown, goes in the body,
// where the print stylesheet shows it and hides the app (main.css, `.print-root`). The copy
// stays once made: on macOS the print dialog opens after `print()` returns, and draws then.
const printable = ref(false)
async function print(): Promise<void> {
  printable.value = true
  await nextTick()
  // ponytail: a fixed wait for the copy's code colours, diagrams and maths, which arrive after
  // its text; a document whose diagrams take longer prints without them. Wait on the renderers
  // themselves if that shows.
  await new Promise(resolve => setTimeout(resolve, 600))
  // In the app `print` is Tauri's, and answers with a promise that carries a refusal.
  await (window.print() as void | Promise<void>)
}

defineShortcuts(chordMap('Artifact', {
  stagePrev: outsideEditor(() => step(-1)),
  stageNext: outsideEditor(() => step(1)),
  stageSource: outsideEditor(() => {
    if (hasPreview.value) mode.value = mode.value === 'source' ? 'preview' : 'source'
  }),
  stageChange: outsideEditor(askForChange),
  stageComments: whileShown(() => {
    if (kind.value === 'document' && !showSource.value) showComments.value = !showComments.value
  }),
  stagePrint: whileShown(() => {
    if (kind.value === 'document') background(print, report)
  }),
}))

const text = computed(() => (content.value?.kind === 'text' ? content.value.text : ''))
const isSvg = computed(() => /\.svg$/i.test(props.name))
const image = computed(() => {
  const c = content.value
  if (c?.kind === 'image') return `data:${c.mime};base64,${c.base64}`
  // An SVG as an image: its scripts never run. It follows what the user types, before it is saved.
  return c?.kind === 'text' && isSvg.value ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(typed.value ?? c.text)}` : undefined
})

const version = computed(() => versions.value[index.value])
const when = (ms: number) => new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
const versionLine = computed(() => {
  const v = version.value
  if (!v) return ''
  // A file no write or edit made has only its disk version: nothing "changed" it.
  const how = v.tool === 'disk' ? (versions.value.length > 1 ? 'Changed on disk' : 'On disk') : v.tool === 'user' ? 'Edited by you' : v.tool === 'write' ? 'Written' : 'Edited'
  return `${how}${v.agent && v.agent !== 'Main' ? ` by ${v.agent}` : ''} · ${when(v.at)}`
})

async function saveAs(): Promise<void> {
  const file = props.session.sessionFile.value
  // A document can also go out as a web page, its Markdown drawn (§3.2).
  const filters = kind.value === 'document' ? [{ name: 'Markdown', extensions: ['md'] }, { name: 'Web page', extensions: ['html'] }] : undefined
  const dest = await save({ defaultPath: props.name, title: 'Save artifact', filters })
  if (!file || !dest) return
  const page = kind.value === 'document' && /\.html?$/i.test(dest) ? htmlPage(titleOf(props.name), await documentHtml(text.value)) : undefined
  await host.artifactSave(file, props.name, index.value, dest, page)
  toast.add({ title: 'Saved', description: dest, icon: 'i-lucide-check' })
}
/** An SVG as a PNG, at one, two or four times its own size. */
async function savePng(scale: number): Promise<void> {
  const file = props.session.sessionFile.value
  const src = image.value
  if (!file || !src) return
  const dest = await save({ defaultPath: props.name.replace(/\.svg$/i, scale === 1 ? '.png' : `@${scale}x.png`), title: 'Save as PNG', filters: [{ name: 'PNG', extensions: ['png'] }] })
  if (!dest) return
  await host.artifactSave(file, props.name, index.value, dest, undefined, pngBase64(await rasterize(src, scale)))
  toast.add({ title: 'Saved', description: dest, icon: 'i-lucide-check' })
}

const menu = computed<DropdownMenuItem[][]>(() => [
  [
    { label: 'Copy', icon: 'i-lucide-copy', disabled: content.value?.kind !== 'text', onSelect: () => background(() => writeText(text.value), report) },
    ...(kind.value === 'document' ? [{ label: 'Copy as formatted text', icon: 'i-lucide-clipboard-type', disabled: content.value?.kind !== 'text', onSelect: () => background(async () => writeHtml(await documentHtml(text.value), text.value), report) }] : []),
    ...(kind.value === 'image' && image.value ? [{ label: 'Copy as a picture', icon: 'i-lucide-image', onSelect: () => background(() => copyPicture(image.value!), report) }] : []),
    { label: 'Save as…', icon: 'i-lucide-download', disabled: index.value < 0, onSelect: () => background(saveAs, report) },
    ...(kind.value === 'document' ? [{ label: 'Print…', icon: 'i-lucide-printer', kbds: kbds('stagePrint'), disabled: content.value?.kind !== 'text', onSelect: () => background(print, report) }] : []),
    ...(isSvg.value && image.value ? [{ label: 'Save as PNG', icon: 'i-lucide-image-down', children: [1, 2, 4].map(scale => ({ label: `${scale}×`, onSelect: () => background(() => savePng(scale), report) })) }] : []),
  ],
  [
    { label: `Show in ${fileManager}`, icon: 'i-lucide-folder-search', onSelect: () => background(() => revealItemInDir(props.path), report) },
    { label: 'Open in default app', icon: 'i-lucide-external-link', onSelect: () => background(() => openPath(props.path), report) },
    { label: 'Reload', icon: 'i-lucide-refresh-cw', onSelect: reload },
  ],
])
</script>

<template>
  <section
    ref="root"
    v-menu="() => menu"
    class="stage"
    :aria-label="titleOf(name)"
  >
    <header class="flex items-center gap-1.5 px-2 pb-2">
      <div class="min-w-0 flex-1">
        <h2 class="truncate text-sm font-medium text-highlighted">
          {{ titleOf(name) }}
        </h2>
        <p class="truncate text-xs text-dimmed">
          {{ KIND_LABEL[kind] }}<template v-if="writing">
            · Writing… <span class="num">{{ written.lines.toLocaleString() }}</span> {{ written.lines === 1 ? 'line' : 'lines' }}
          </template><template v-else-if="versionLine">
            · {{ versionLine }}
          </template><template v-if="kind === 'document' && stats && !showSource">
            · <span class="num">{{ stats.words.toLocaleString() }}</span> {{ stats.words === 1 ? 'word' : 'words' }}
          </template>
        </p>
      </div>
      <div
        v-if="versions.length > 1"
        class="flex items-center"
      >
        <UButton
          icon="i-lucide-chevron-left"
          size="xs"
          variant="ghost"
          aria-label="Previous version"
          :disabled="index <= 0"
          @click="index--"
        />
        <span class="num px-0.5 text-xs text-muted">{{ index + 1 }} of {{ versions.length }}</span>
        <UButton
          icon="i-lucide-chevron-right"
          size="xs"
          variant="ghost"
          aria-label="Next version"
          :disabled="index >= versions.length - 1"
          @click="index++"
        />
      </div>
      <UButton
        v-if="showSource && content?.kind === 'text'"
        icon="i-lucide-wrap-text"
        size="xs"
        :variant="wraps ? 'soft' : 'ghost'"
        :aria-pressed="wraps"
        aria-label="Wrap long lines"
        title="Wrap long lines"
        @click="wrap = !wraps"
      />
      <UButton
        v-if="kind === 'document' && !showSource && index > 0"
        icon="i-lucide-diff"
        size="xs"
        :variant="showChanges ? 'soft' : 'ghost'"
        :aria-pressed="showChanges"
        aria-label="Mark what this version changed"
        title="Mark what this version changed"
        @click="showChanges = !showChanges"
      />
      <UDropdownMenu
        v-if="kind === 'document' && !showSource && outline.length"
        :items="outline"
        :content="{ align: 'end', onCloseAutoFocus: (e: Event) => e.preventDefault() }"
      >
        <UButton
          icon="i-lucide-list-tree"
          size="xs"
          variant="ghost"
          aria-label="Outline"
          title="Outline"
        />
      </UDropdownMenu>
      <UButton
        v-if="kind === 'document' && !showSource"
        icon="i-lucide-message-square-text"
        size="xs"
        :variant="showComments ? 'soft' : 'ghost'"
        :label="openThreads ? String(openThreads) : undefined"
        :aria-pressed="showComments"
        :aria-label="`Comments${openThreads ? `, ${openThreads} open` : ''}`"
        title="Comments"
        @click="showComments = !showComments"
      />
      <UButton
        v-if="!newest && index >= 0 && content?.kind === 'text' && !content.truncated && !busy"
        label="Restore"
        icon="i-lucide-history"
        size="xs"
        variant="ghost"
        title="Make this version the newest; the versions after it stay"
        @click="background(restore, report)"
      />
      <UFieldGroup
        v-if="hasPreview && content?.kind !== 'image'"
        size="xs"
      >
        <UButton
          label="Preview"
          :variant="mode === 'preview' ? 'soft' : 'ghost'"
          @click="mode = 'preview'"
        />
        <UButton
          label="Source"
          :variant="mode === 'source' ? 'soft' : 'ghost'"
          @click="mode = 'source'"
        />
      </UFieldGroup>
      <UTooltip
        text="Ask omp to change it"
        :kbds="kbds('stageChange')"
      >
        <UButton
          icon="i-lucide-pencil"
          size="xs"
          variant="ghost"
          aria-label="Ask omp to change it"
          @click="askForChange"
        />
      </UTooltip>
      <UDropdownMenu
        :items="menu"
        :content="{ align: 'end' }"
      >
        <UButton
          icon="i-lucide-ellipsis"
          size="xs"
          variant="ghost"
          aria-label="Artifact actions"
        />
      </UDropdownMenu>
    </header>

    <!-- A page's own tools (W14 §3.5): its width, reload, Point at…, and its console. -->
    <div
      v-if="kind === 'page' && !showSource && !writing"
      class="flex flex-wrap items-center gap-1.5 px-2 pb-2"
    >
      <UFieldGroup size="xs">
        <UButton
          v-for="s in PAGE_SIZES"
          :key="s.value"
          :label="s.label"
          :variant="pageSize === s.value ? 'soft' : 'ghost'"
          :aria-pressed="pageSize === s.value"
          :title="s.width ? `${s.width} px wide` : 'As wide as the stage'"
          @click="pageSize = s.value"
        />
      </UFieldGroup>
      <UButton
        icon="i-lucide-rotate-cw"
        size="xs"
        variant="ghost"
        aria-label="Reload the page"
        title="Reload the page"
        @click="reload"
      />
      <UButton
        icon="i-lucide-mouse-pointer-click"
        label="Point at…"
        size="xs"
        :variant="picking ? 'soft' : 'ghost'"
        :aria-pressed="picking"
        :disabled="!pageUrl"
        title="Click an element of the page to ask omp about it"
        @click="pick(!picking)"
      />
      <span
        v-if="picking"
        class="text-xs text-muted"
      >Click an element. Esc in the page cancels.</span>
      <UButton
        class="ml-auto"
        icon="i-lucide-square-terminal"
        size="xs"
        :color="pageErrors.length ? 'warning' : 'primary'"
        :variant="showConsole || pageErrors.length ? 'soft' : 'ghost'"
        :label="pageErrors.length ? String(pageErrors.length) : undefined"
        :aria-label="`Console: ${pageErrors.length} ${pageErrors.length === 1 ? 'error' : 'errors'}, ${consoleLines.length} ${consoleLines.length === 1 ? 'line' : 'lines'}`"
        title="The page's errors and what it logs"
        :aria-expanded="showConsole"
        @click="showConsole = !showConsole"
      />
    </div>

    <div
      v-if="blocked.length && livePage"
      class="mx-2 mb-2 flex items-center gap-2 rounded-md bg-elevated px-3 py-2 text-xs text-muted"
    >
      <UIcon
        name="i-lucide-globe-lock"
        class="size-4 shrink-0"
      />
      <span class="min-w-0 flex-1">Pages have no network. This one tried to load from <b class="text-default">{{ blocked.join(', ') }}</b>.</span>
      <UButton
        label="Allow"
        size="xs"
        color="neutral"
        variant="outline"
        @click="allow"
      />
    </div>
    <!-- Needs the user (W14 §3): omp's change lost text they wrote. -->
    <div
      v-if="dropped.length && newest"
      class="mx-2 mb-2 flex items-center gap-2 rounded-md bg-elevated px-3 py-2 text-xs text-muted"
    >
      <UIcon
        name="i-lucide-triangle-alert"
        class="size-4 shrink-0 text-warning"
      />
      <span class="min-w-0 flex-1">omp's change left out <span class="num">{{ dropped.length }}</span> {{ dropped.length === 1 ? 'line' : 'lines' }} you added.</span>
      <UButton
        label="Show yours"
        size="xs"
        color="neutral"
        variant="ghost"
        @click="index = versions.length - 2"
      />
      <UButton
        label="Bring them back"
        title="Puts a request in the message box, for you to send"
        size="xs"
        color="neutral"
        variant="outline"
        @click="bringBack"
      />
      <UButton
        icon="i-lucide-x"
        size="xs"
        variant="ghost"
        aria-label="Dismiss"
        @click="dropped = []"
      />
    </div>
    <div
      v-if="keptAt !== undefined && keptAt >= 0"
      class="mx-2 mb-2 flex items-center gap-2 rounded-md bg-elevated px-3 py-2 text-xs text-muted"
    >
      <UIcon
        name="i-lucide-info"
        class="size-4 shrink-0"
      />
      <span class="min-w-0 flex-1">The file changed while you were typing. Your text is kept as version <span class="num">{{ keptAt + 1 }}</span>.</span>
      <UButton
        label="Show it"
        size="xs"
        color="neutral"
        variant="ghost"
        @click="index = keptAt"
      />
      <UButton
        icon="i-lucide-x"
        size="xs"
        variant="ghost"
        aria-label="Dismiss"
        @click="keptAt = undefined"
      />
    </div>
    <div
      v-if="showConsole && kind === 'page' && !showSource"
      class="mx-2 mb-2 rounded-md bg-elevated px-3 py-2 text-xs text-muted"
    >
      <ul
        v-if="consoleLines.length"
        class="max-h-40 overflow-y-auto font-mono"
      >
        <li
          v-for="(l, i) in consoleLines"
          :key="i"
          class="py-0.5 break-words whitespace-pre-wrap"
          :class="l.level === 'error' ? 'text-error' : l.level === 'warn' ? 'text-warning' : ''"
        >
          {{ l.text }}
        </li>
      </ul>
      <p v-else>
        Nothing yet. The page's errors and what it logs show here.
      </p>
      <div class="mt-2 flex justify-end gap-1.5">
        <UButton
          label="Clear"
          size="xs"
          color="neutral"
          variant="ghost"
          :disabled="!consoleLines.length"
          @click="consoleLines = []"
        />
        <UButton
          label="Send errors to omp"
          title="Puts the errors in the message box, for you to send"
          size="xs"
          color="neutral"
          variant="outline"
          :disabled="!pageErrors.length"
          @click="sendErrors"
        />
      </div>
    </div>

    <pre
      v-if="writing"
      ref="stream"
      class="stream"
      @scroll="onStreamScroll"
    >{{ written.text }}</pre>

    <!-- The page in its sandboxed frame. Never add `allow-same-origin`: it would let the page
         reach this document, and with it the app's invoke key (plans/ARTIFACTS.md §4). -->
    <div
      v-else-if="kind === 'page' && !showSource && !error"
      class="min-h-0 flex-1 px-2 pb-2"
    >
      <div
        ref="pageBox"
        class="h-full overflow-hidden"
      >
        <iframe
          v-if="pageUrl"
          ref="frame"
          :key="pageUrl"
          :src="pageUrl"
          sandbox="allow-scripts"
          referrerpolicy="no-referrer"
          :title="titleOf(name)"
          class="page"
          :style="frameStyle"
        />
        <USkeleton
          v-else
          class="h-32 w-full"
        />
      </div>
    </div>
    <div
      v-else-if="(showSource || kind === 'document' || kind === 'table') && content?.kind === 'text' && !error"
      class="flex min-h-0 flex-1 px-2 pb-2"
    >
      <div class="flex min-h-0 min-w-0 flex-1 flex-col">
        <LazyDocumentEditor
          v-if="kind === 'document' && !showSource"
          ref="docEditor"
          class="min-h-0 flex-1 px-2"
          :value="editorText"
          :readonly="!editable"
          :previous="previousText"
          :threads="comments.threads.value"
          :active-thread="activeThread"
          @change="onEdit"
          @stats="stats = $event"
          @comment="startComment"
          @thread="openThread"
        />
        <TableGrid
          v-else-if="kind === 'table' && !showSource"
          class="min-h-0 flex-1"
          :value="editorText"
          :name="name"
          :readonly="!editable"
          @change="onEdit"
        />
        <SourceEditor
          v-else
          class="min-h-0 flex-1"
          :value="editorText"
          :name="name"
          :readonly="!editable"
          :wrap="wraps"
          @change="onEdit"
        />
        <p
          v-if="content.truncated"
          class="px-2 pt-2 text-xs text-muted"
        >
          Showing the first {{ kind === 'table' ? '16 MB' : '512 kB' }}, so it can't be edited here. Save it or open it in its app for the rest.
        </p>
      </div>
      <!-- An SVG's source, with the picture it draws beside it. -->
      <ImageView
        v-if="kind === 'image' && image"
        class="min-w-0 flex-1 pl-2"
        :src="image"
        :alt="titleOf(name)"
        vector
      />
      <CommentsPanel
        v-if="showComments && kind === 'document' && !showSource"
        v-model:active="activeThread"
        v-model:pending="pending"
        :comments="comments"
        :text="editorText"
        :can-ask="canAsk"
        @select="showThread"
        @send="sendComments"
        @review="askForComments"
        @comment-selection="docEditor?.commentOnSelection() || toast.add({ title: 'Select the words to comment on first.', icon: 'i-lucide-text-select' })"
      />
    </div>
    <ImageView
      v-else-if="kind === 'image' && image && !error"
      class="min-h-0 flex-1 px-2 pb-2"
      :src="image"
      :alt="titleOf(name)"
      :vector="isSvg"
    />
    <div
      v-else
      v-fade-edges
      class="min-h-0 flex-1 overflow-y-auto px-4 pb-4"
    >
      <p
        v-if="error"
        class="text-sm text-error"
      >
        {{ error }}
      </p>
      <USkeleton
        v-else-if="!content"
        class="h-32 w-full"
      />
      <p
        v-else-if="content.kind === 'binary'"
        class="text-sm text-muted"
      >
        A binary file. Reveal it in {{ fileManager }} or open it in its app.
      </p>
      <template v-else>
        <OmpMarkdown
          v-if="kind === 'document' && !showSource"
          :value="text"
        />
        <OmpMarkdown
          v-else
          :value="sourceBlock(name, text)"
        />
        <p
          v-if="content.kind === 'text' && content.truncated"
          class="mt-2 text-xs text-muted"
        >
          Showing the first 512 kB. Save it or open it in its app for the rest.
        </p>
      </template>
    </div>
    <!-- The document as it prints: hidden on screen, the only thing on paper. -->
    <Teleport to="body">
      <article
        v-if="printable && kind === 'document'"
        class="print-root light"
      >
        <OmpMarkdown
          :value="typed ?? text"
          eager
        />
      </article>
    </Teleport>
  </section>
</template>

<style scoped>
.stage { display: flex; flex-direction: column; height: 100%; min-height: 0; }
/* Pages are written for a white page; the frame gives them one in every theme. */
.page { display: block; width: 100%; height: 100%; border: 0; border-radius: 8px; background: #fff; }
/* What omp is writing, as it comes: plain text, no highlighting per delta. */
.stream { flex: 1; min-height: 0; overflow: auto; margin: 0 8px 8px; padding: 10px 12px; border-radius: 8px; background: var(--ui-bg-elevated); font-family: var(--font-mono); font-size: 12.5px; line-height: 1.6; white-space: pre; color: var(--ui-text-muted); }
</style>
