<script setup lang="ts">
// A CSV or TSV artifact as a grid (plans/W14-artifacts.md §3.4): cells edit in place; rows and
// columns are added, deleted and moved from the right-click menu; sorting, filters and find change
// the view, never the file. Ranges copy and paste to and from a spreadsheet as tab-separated text.
// Only the rows in view are drawn, so a file of 50,000 rows scrolls like one of fifty. Saving
// writes rows the user didn't touch as they were read (`writeTable`).
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import type { ContextMenuItem } from '@nuxt/ui'
import { tableChart } from '~/utils/markdown-visuals'
import { columnKind, dateOf, rangeText, readTable, valueOf, writeTable } from '~/utils/omp/table'
import type { TableFile } from '~/utils/omp/table'
import type { ArtifactPlace } from '~/utils/side-tabs'

const props = defineProps<{ value: string, name: string, readonly: boolean, place: ArtifactPlace }>()
const place = toRaw(props.place)
const saved = place.grid
const emit = defineEmits<{ change: [text: string], editing: [on: boolean] }>()

const delimiter = () => (/\.tsv$/i.test(props.name) ? '\t' : ',') as ',' | '\t'
const file = shallowRef<TableFile>(readTable(props.value, delimiter()))
/** The text the grid last read or wrote: the same text coming back isn't a new file. */
let last = props.value
watch(() => props.value, (v) => {
  if (v === last) return
  last = v
  file.value = readTable(v, delimiter())
  undos.length = 0
  redos.length = 0
  editing.value = undefined
})

// ── Changes and undo ─────────────────────────────────────────────────────────────────────────
// Rows are never changed in place, only replaced, so a change keeps the rows it replaced.
type Snapshot = { rows: string[][], raws: (string | undefined)[] }
/** The rows a change touched, by index, or the whole table when rows or columns moved. */
type Patch = Snapshot | Map<number, [string[], string | undefined]>
interface Op { before: Patch, after: Patch }
// ponytail: whole-table changes keep a copy of the row list each (8 bytes a row), so a hundred
// on 50,000 rows hold 80 MB at most; keep column moves as their own patch if that shows.
const MAX_UNDO = 100
const undos: Op[] = []
const redos: Op[] = []

function apply(p: Patch): void {
  const f = file.value
  if (p instanceof Map) {
    for (const [i, [row, raw]] of p) {
      f.rows[i] = row
      f.raws[i] = raw
    }
  }
  else {
    f.rows = p.rows.slice()
    f.raws = p.raws.slice()
  }
}
function changed(): void {
  triggerRef(file)
  last = writeTable(file.value)
  emit('change', last)
}
function record(op: Op): void {
  apply(op.after)
  undos.push(op)
  if (undos.length > MAX_UNDO) undos.shift()
  redos.length = 0
  changed()
}
function undo(): void {
  const op = undos.pop()
  if (!op) return
  apply(op.before)
  redos.push(op)
  changed()
}
function redo(): void {
  const op = redos.pop()
  if (!op) return
  apply(op.after)
  undos.push(op)
  changed()
}
const snapshot = (): Snapshot => ({ rows: file.value.rows.slice(), raws: file.value.raws.slice() })
/** A change to the table's shape: rows or columns added, deleted or moved. */
function reshape(change: (rows: string[][]) => void): void {
  if (props.readonly) return
  const before = snapshot()
  const after = snapshot()
  change(after.rows)
  // Every row whose cells moved is written anew.
  after.raws = after.rows.map((r, i) => (before.rows[i] === r ? before.raws[i] : undefined))
  record({ before, after })
}
const withCell = (row: readonly string[], c: number, v: string) => {
  const out = row.slice()
  while (out.length < c) out.push('')
  out[c] = v
  return out
}
/** Set cells, by file row. Rows past the end are added. */
function setCells(cells: { i: number, c: number, v: string }[]): void {
  if (props.readonly) return
  const f = file.value
  if (cells.some(x => x.i >= f.rows.length)) {
    return reshape((rows) => {
      for (const { i, c, v } of cells) {
        while (rows.length <= i) rows.push([])
        rows[i] = withCell(rows[i]!, c, v)
      }
    })
  }
  const before = new Map<number, [string[], string | undefined]>()
  const after = new Map<number, [string[], string | undefined]>()
  for (const { i, c, v } of cells) {
    const row = after.get(i)?.[0] ?? f.rows[i]!
    if ((row[c] ?? '') === v) continue
    if (!before.has(i)) before.set(i, [f.rows[i]!, f.raws[i]])
    after.set(i, [withCell(row, c, v), undefined])
  }
  if (after.size) record({ before, after })
}

// ── The view: header, columns, sorting, filters ─────────────────────────────────────────────
const header = ref(saved?.header ?? true)
const first = computed(() => (header.value && file.value.rows.length ? 1 : 0))
const width = computed(() => file.value.rows.reduce((n, r) => Math.max(n, r.length), 0))
const cols = computed(() => Array.from({ length: width.value }, (_, c) => c))
const letter = (c: number): string => (c >= 26 ? letter(Math.floor(c / 26) - 1) : '') + String.fromCharCode(65 + (c % 26))
const names = computed(() => cols.value.map(c => (header.value ? file.value.rows[0]?.[c] ?? '' : letter(c))))
const kinds = computed(() => {
  const body = file.value.rows.slice(first.value)
  return cols.value.map(c => columnKind(body, c))
})
const sort = ref(saved?.sort && saved.sort.col < width.value ? saved.sort : undefined)
const filters = ref<Record<number, string>>(saved?.filters ?? {})
const showFilters = ref(Object.values(filters.value).some(Boolean))
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** The file rows the grid shows, in the order it shows them. */
const order = computed(() => {
  const { rows } = file.value
  let idx = Array.from({ length: Math.max(0, rows.length - first.value) }, (_, k) => k + first.value)
  for (const [c, q] of Object.entries(filters.value)) {
    const t = q.trim().toLowerCase()
    if (t) idx = idx.filter(i => (rows[i]![+c] ?? '').toLowerCase().includes(t))
  }
  const s = sort.value
  if (!s) return idx
  const kind = kinds.value[s.col]
  const read = kind === 'number' ? valueOf : kind === 'date' ? dateOf : undefined
  if (read) {
    const key = new Map(idx.map(i => [i, read(rows[i]![s.col] ?? '') ?? Number.NEGATIVE_INFINITY]))
    return idx.sort((a, b) => s.dir * (key.get(a)! - key.get(b)!))
  }
  return idx.sort((a, b) => s.dir * collator.compare(rows[a]![s.col] ?? '', rows[b]![s.col] ?? ''))
})
/** Sorted or filtered: rows can't be moved, the view isn't the file's order. */
const reordered = computed(() => !!sort.value || Object.values(filters.value).some(q => q.trim()))
function sortBy(col: number, dir?: 1 | -1): void {
  const s = sort.value
  sort.value = dir ? { col, dir } : s?.col !== col ? { col, dir: 1 } : s.dir === 1 ? { col, dir: -1 } : undefined
}
const cell = (vr: number, c: number) => file.value.rows[order.value[vr]!]?.[c] ?? ''

/** Under each column of numbers, its sum and average over the rows shown. */
const fmt = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })
const totals = computed(() => cols.value.map((c) => {
  if (kinds.value[c] !== 'number') return undefined
  let sum = 0
  let n = 0
  for (const i of order.value) {
    const v = valueOf(file.value.rows[i]![c] ?? '')
    if (v === undefined) continue
    sum += v
    n++
  }
  return n ? { sum: fmt.format(sum), avg: fmt.format(sum / n) } : undefined
}))

// ── Sizes and the rows in view ──────────────────────────────────────────────────────────────
const ROW = 28
const GUTTER = 52
const widths = ref<number[]>([])
watch(width, (n) => {
  // A new column is as wide as its first cells, within reason.
  const rows = file.value.rows.slice(0, 100)
  for (let c = widths.value.length; c < n; c++)
    widths.value.push(Math.min(320, Math.max(88, 40 + 8 * Math.max(...rows.map(r => (r[c] ?? '').length)))))
}, { immediate: true })
const template = computed(() => `${GUTTER}px ${cols.value.map(c => `${widths.value[c] ?? 140}px`).join(' ')}`)

const scroller = useTemplateRef<HTMLElement>('scroller')
const head = useTemplateRef<HTMLElement>('head')
const foot = useTemplateRef<HTMLElement>('foot')
const { x: scrollLeft, y: scrollTop } = useScroll(scroller)
const { height: viewHeight } = useElementSize(scroller)
const span = computed(() => {
  const start = Math.max(0, Math.floor(scrollTop.value / ROW) - 4)
  return { start, end: Math.min(order.value.length, start + Math.ceil(viewHeight.value / ROW) + 8) }
})
const shown = computed(() => Array.from({ length: Math.max(0, span.value.end - span.value.start) }, (_, k) => span.value.start + k))

function resize(e: PointerEvent, c: number): void {
  const el = e.currentTarget as HTMLElement
  el.setPointerCapture(e.pointerId)
  const x = e.clientX
  const w = widths.value[c] ?? 140
  const move = (m: PointerEvent) => (widths.value[c] = Math.max(48, w + m.clientX - x))
  el.addEventListener('pointermove', move)
  el.addEventListener('pointerup', () => el.removeEventListener('pointermove', move), { once: true })
}

// ── Selection ──────────────────────────────────────────────────────────────────────────────
interface Cell { r: number, c: number }
const anchor = ref<Cell>(saved?.anchor ?? { r: 0, c: 0 })
const focus = ref<Cell>(saved?.focus ?? { r: 0, c: 0 })
onMounted(() => {
  if (saved) scroller.value?.scrollTo(saved.x, saved.y)
})
onBeforeUnmount(() => {
  // A parked tab is already display:none. Its DOM reports zero, unlike the last scroll event.
  place.grid = { x: scrollLeft.value, y: scrollTop.value, anchor: anchor.value, focus: focus.value, header: header.value, filters: filters.value, sort: sort.value }
})
const sel = computed(() => ({
  top: Math.min(anchor.value.r, focus.value.r),
  bottom: Math.max(anchor.value.r, focus.value.r),
  left: Math.min(anchor.value.c, focus.value.c),
  right: Math.max(anchor.value.c, focus.value.c),
}))
const inSel = (r: number, c: number) => r >= sel.value.top && r <= sel.value.bottom && c >= sel.value.left && c <= sel.value.right
const selRows = () => Array.from({ length: sel.value.bottom - sel.value.top + 1 }, (_, k) => sel.value.top + k).filter(r => r < order.value.length)
const selCols = () => Array.from({ length: sel.value.right - sel.value.left + 1 }, (_, k) => sel.value.left + k)
const selection = () => selRows().map(r => selCols().map(c => cell(r, c)))

function select(r: number, c: number, extend = false): void {
  const at = { r: Math.max(0, Math.min(r, order.value.length - 1)), c: Math.max(0, Math.min(c, width.value - 1)) }
  focus.value = at
  if (!extend) anchor.value = at
  reveal(at.r, at.c)
}
function reveal(r: number, c: number): void {
  const el = scroller.value
  if (!el) return
  const h = head.value?.offsetHeight ?? ROW
  const f = foot.value?.offsetHeight ?? 0
  const y = r * ROW
  if (y < el.scrollTop) el.scrollTop = y
  else if (h + y + ROW > el.scrollTop + el.clientHeight - f) el.scrollTop = h + y + ROW - el.clientHeight + f
  let x = 0
  for (let k = 0; k < c; k++) x += widths.value[k] ?? 140
  const w = widths.value[c] ?? 140
  if (x < el.scrollLeft) el.scrollLeft = x
  else if (GUTTER + x + w > el.scrollLeft + el.clientWidth) el.scrollLeft = GUTTER + x + w - el.clientWidth
}
// Filters and new files shorten the view: the selection stays inside it.
watch([() => order.value.length, width], () => {
  const clamp = (p: Cell) => ({ r: Math.max(0, Math.min(p.r, order.value.length - 1)), c: Math.max(0, Math.min(p.c, width.value - 1)) })
  anchor.value = clamp(anchor.value)
  focus.value = clamp(focus.value)
}, { immediate: true })

let dragging = false
function down(e: PointerEvent, r: number, c: number): void {
  if (e.button === 2 && inSel(r, c)) return
  if (e.button !== 0 && e.button !== 2) return
  select(r, c, e.shiftKey)
  dragging = e.button === 0
  if (editing.value) endEdit(true)
  sinkFocus(e)
}
function enter(r: number, c: number): void {
  if (dragging) select(r, c, true)
}
useEventListener('pointerup', () => (dragging = false))
function pickRow(e: PointerEvent, r: number): void {
  if (e.button === 2 && r >= sel.value.top && r <= sel.value.bottom) return
  anchor.value = { r: e.shiftKey ? anchor.value.r : r, c: 0 }
  focus.value = { r, c: Math.max(0, width.value - 1) }
  sinkFocus(e)
}
function pickColumn(e: PointerEvent, c: number): void {
  if (e.button === 2 && c >= sel.value.left && c <= sel.value.right && sel.value.top === 0 && sel.value.bottom >= order.value.length - 1) return
  anchor.value = { r: 0, c: e.shiftKey ? anchor.value.c : c }
  focus.value = { r: Math.max(0, order.value.length - 1), c }
  sinkFocus(e)
}

// ── Editing a cell ─────────────────────────────────────────────────────────────────────────
/** The cell being edited; row -1 is the header. */
const editing = ref<Cell & { text: string }>()
watch(editing, cell => emit('editing', !!cell), { flush: 'sync' })
defineExpose({ commit: () => endEdit(true) })
const box = useTemplateRef<HTMLTextAreaElement>('box')
function startEdit(text?: string, at: Cell = focus.value): void {
  if (props.readonly || !width.value) return
  const i = at.r < 0 ? 0 : order.value[at.r]
  if (i === undefined) return
  editing.value = { ...at, text: text ?? file.value.rows[i]?.[at.c] ?? '' }
  void nextTick(() => {
    const el = Array.isArray(box.value) ? box.value[0] as HTMLTextAreaElement : box.value
    el?.focus()
    el?.setSelectionRange(el.value.length, el.value.length)
  })
}
function endEdit(save: boolean, move?: [number, number]): void {
  const e = editing.value
  if (!e) return
  editing.value = undefined
  const i = e.r < 0 ? 0 : order.value[e.r]
  if (save && i !== undefined) setCells([{ i, c: e.c, v: e.text }])
  if (move && e.r >= 0) select(e.r + move[0], e.c + move[1])
  if (move || !save) sink.value?.focus()
}
function editKey(e: KeyboardEvent): void {
  // Enter ends the edit and goes down, Tab across; Alt+Enter is a line break in the cell.
  if (e.key === 'Enter' && !e.altKey && !e.shiftKey) {
    e.preventDefault()
    endEdit(true, [1, 0])
  }
  else if (e.key === 'Tab') {
    e.preventDefault()
    endEdit(true, [0, e.shiftKey ? -1 : 1])
  }
  else if (e.key === 'Escape') {
    e.preventDefault()
    endEdit(false)
  }
}
function renameColumn(c: number): void {
  if (header.value) startEdit(undefined, { r: -1, c })
}

// ── Keys, copy and paste ───────────────────────────────────────────────────────────────────
// Keys go to a hidden text box that holds the focus, so copy, cut and paste arrive as the
// webview's own events, from the keyboard or the Edit menu.
const sink = useTemplateRef<HTMLTextAreaElement>('sink')
function sinkFocus(e?: Event): void {
  e?.preventDefault()
  const s = sink.value
  if (!s) return
  s.value = ' '
  s.focus({ preventScroll: true })
  s.select()
}
function clearSelection(): void {
  setCells(selRows().flatMap(r => selCols().map(c => ({ i: order.value[r]!, c, v: '' }))))
}
function onKey(e: KeyboardEvent): void {
  const mod = e.metaKey || e.ctrlKey
  const moves: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }
  if (mod) {
    const k = e.key.toLowerCase()
    if (k === 'z' && e.shiftKey) redo()
    else if (k === 'z') undo()
    else if (k === 'y') redo()
    else if (k === 'a') {
      anchor.value = { r: 0, c: 0 }
      focus.value = { r: Math.max(0, order.value.length - 1), c: Math.max(0, width.value - 1) }
    }
    else if (k === 'f') findBox.value?.inputRef?.focus()
    else return
    e.preventDefault()
  }
  else if (moves[e.key]) {
    e.preventDefault()
    const [dr, dc] = moves[e.key]!
    select(focus.value.r + dr, focus.value.c + dc, e.shiftKey)
  }
  else if (e.key === 'Tab') {
    e.preventDefault()
    select(focus.value.r, focus.value.c + (e.shiftKey ? -1 : 1))
  }
  else if (e.key === 'Enter' || e.key === 'F2') {
    e.preventDefault()
    startEdit()
  }
  else if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault()
    clearSelection()
  }
  else if (e.key.length === 1 && !e.altKey) {
    e.preventDefault()
    startEdit(e.key)
  }
}
function onCopy(e: ClipboardEvent, cut = false): void {
  e.preventDefault()
  e.clipboardData?.setData('text/plain', rangeText(selection()))
  if (cut) clearSelection()
}
function onPaste(e: ClipboardEvent): void {
  e.preventDefault()
  const text = e.clipboardData?.getData('text/plain')
  if (text) paste(text)
}
/** A range pasted at the selection's corner; one value fills the whole selection. Rows past the
 *  end are added at the end of the file. */
function paste(text: string): void {
  if (props.readonly) return
  const data = readTable(text.replace(/\r?\n$/, ''), '\t').rows
  const { top, left } = sel.value
  const fill = data.length === 1 && data[0]!.length === 1
  const rows = fill ? selRows().length : data.length
  const cols = fill ? selCols().length : Math.max(...data.map(r => r.length))
  const cells: { i: number, c: number, v: string }[] = []
  let extra = file.value.rows.length
  for (let r = 0; r < rows; r++) {
    const i = order.value[top + r] ?? extra++
    for (let c = 0; c < cols; c++) cells.push({ i, c: left + c, v: fill ? data[0]![0]! : data[r]![c] ?? '' })
  }
  setCells(cells)
  anchor.value = { r: top, c: left }
  focus.value = { r: top + rows - 1, c: left + cols - 1 }
}

// ── Find ───────────────────────────────────────────────────────────────────────────────────
const query = ref('')
const findBox = useTemplateRef<{ inputRef?: HTMLInputElement }>('findBox')
const MAX_HITS = 10_000
const hits = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return []
  const out: Cell[] = []
  for (let r = 0; r < order.value.length && out.length < MAX_HITS; r++) {
    const row = file.value.rows[order.value[r]!]!
    for (let c = 0; c < row.length; c++) if (row[c]!.toLowerCase().includes(q)) out.push({ r, c })
  }
  return out
})
const hitAt = ref(-1)
watch(hits, () => (hitAt.value = -1))
function findNext(dir: 1 | -1): void {
  const n = hits.value.length
  if (!n) return
  hitAt.value = (hitAt.value + dir + n) % n
  const h = hits.value[hitAt.value]!
  select(h.r, h.c)
}
const isHit = (r: number, c: number) => !!query.value.trim() && cell(r, c).toLowerCase().includes(query.value.trim().toLowerCase())

// ── Rows and columns ───────────────────────────────────────────────────────────────────────
const blank = () => Array.from({ length: width.value }, () => '')
function insertRow(after: boolean): void {
  const i = order.value[after ? sel.value.bottom : sel.value.top] ?? file.value.rows.length - 1
  reshape(rows => rows.splice(after ? i + 1 : i, 0, blank()))
}
function deleteRows(): void {
  const drop = new Set(selRows().map(r => order.value[r]!))
  reshape(rows => rows.splice(0, rows.length, ...rows.filter((_, i) => !drop.has(i))))
}
function moveRows(dir: 1 | -1): void {
  const { top, bottom } = sel.value
  const from = order.value[top]!
  const to = order.value[bottom]!
  if (dir === -1 ? from <= first.value : to >= file.value.rows.length - 1) return
  reshape((rows) => {
    const block = rows.splice(from, to - from + 1)
    rows.splice(from + dir, 0, ...block)
  })
  anchor.value = { ...anchor.value, r: anchor.value.r + dir }
  focus.value = { ...focus.value, r: focus.value.r + dir }
}
const eachRow = (rows: string[][], change: (r: string[]) => void) => {
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!.slice()
    while (r.length < width.value) r.push('')
    change(r)
    rows[i] = r
  }
}
function insertColumn(after: boolean): void {
  const c = after ? sel.value.right + 1 : sel.value.left
  widths.value.splice(c, 0, 120)
  reshape(rows => eachRow(rows, r => r.splice(c, 0, '')))
}
function deleteColumns(): void {
  const { left, right } = sel.value
  widths.value.splice(left, right - left + 1)
  reshape(rows => eachRow(rows, r => r.splice(left, right - left + 1)))
}
function moveColumns(dir: 1 | -1): void {
  const { left, right } = sel.value
  if (dir === -1 ? left === 0 : right >= width.value - 1) return
  const n = right - left + 1
  widths.value.splice(left + dir, 0, ...widths.value.splice(left, n))
  reshape(rows => eachRow(rows, r => r.splice(left + dir, 0, ...r.splice(left, n))))
  anchor.value = { ...anchor.value, c: anchor.value.c + dir }
  focus.value = { ...focus.value, c: focus.value.c + dir }
}
function toggleFilters(): void {
  showFilters.value = !showFilters.value
  if (!showFilters.value) filters.value = {}
}
function filterColumn(c: number): void {
  showFilters.value = true
  void nextTick(() => scroller.value?.querySelector<HTMLInputElement>(`[data-filter="${c}"]`)?.focus())
}

// ── Charting a selection ───────────────────────────────────────────────────────────────────
/** The selection as ompi's bar chart: its first column labels, the others numbers. */
const chart = computed(() => {
  const data = selection()
  return data.length >= 2 && sel.value.right > sel.value.left ? tableChart(selCols().map(c => names.value[c] ?? ''), data) : undefined
})
const charting = ref(false)

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
const menu = computed<ContextMenuItem[][]>(() => {
  const rows = selRows().length
  const columns = selCols().length
  const ro = props.readonly
  return [
    [
      { label: 'Insert row above', icon: 'i-lucide-arrow-up-to-line', disabled: ro, onSelect: () => insertRow(false) },
      { label: 'Insert row below', icon: 'i-lucide-arrow-down-to-line', disabled: ro, onSelect: () => insertRow(true) },
      { label: `Delete ${count(rows, 'row')}`, icon: 'i-lucide-trash-2', disabled: ro || !order.value.length, onSelect: deleteRows },
      { label: 'Move up', icon: 'i-lucide-arrow-up', disabled: ro || reordered.value, onSelect: () => moveRows(-1) },
      { label: 'Move down', icon: 'i-lucide-arrow-down', disabled: ro || reordered.value, onSelect: () => moveRows(1) },
    ],
    [
      { label: 'Insert column left', icon: 'i-lucide-arrow-left-to-line', disabled: ro, onSelect: () => insertColumn(false) },
      { label: 'Insert column right', icon: 'i-lucide-arrow-right-to-line', disabled: ro, onSelect: () => insertColumn(true) },
      { label: `Delete ${count(columns, 'column')}`, icon: 'i-lucide-trash-2', disabled: ro || !width.value, onSelect: deleteColumns },
      { label: 'Move left', icon: 'i-lucide-arrow-left', disabled: ro, onSelect: () => moveColumns(-1) },
      { label: 'Move right', icon: 'i-lucide-arrow-right', disabled: ro, onSelect: () => moveColumns(1) },
    ],
    [
      { label: 'Sort ascending', icon: 'i-lucide-arrow-up-narrow-wide', onSelect: () => sortBy(focus.value.c, 1) },
      { label: 'Sort descending', icon: 'i-lucide-arrow-down-wide-narrow', onSelect: () => sortBy(focus.value.c, -1) },
      { label: 'Filter this column', icon: 'i-lucide-filter', onSelect: () => filterColumn(focus.value.c) },
    ],
    [
      { label: 'Copy', icon: 'i-lucide-copy', kbds: ['meta', 'c'], onSelect: () => void writeText(rangeText(selection())) },
      { label: 'Chart the selection', icon: 'i-lucide-chart-bar', disabled: !chart.value, onSelect: () => (charting.value = true) },
    ],
  ]
})
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col gap-2">
    <div class="flex flex-wrap items-center gap-1.5 px-2">
      <UInput
        ref="findBox"
        v-model="query"
        size="sm"
        icon="i-lucide-search"
        placeholder="Find"
        aria-label="Find in the table"
        class="w-44"
        @keydown.enter.prevent="findNext($event.shiftKey ? -1 : 1)"
        @keydown.escape="query = ''"
      />
      <span
        v-if="query.trim()"
        class="num text-xs text-muted"
      >{{ hits.length ? `${hitAt + 1 || '–'} of ${hits.length >= MAX_HITS ? `${MAX_HITS}+` : hits.length}` : 'None' }}</span>
      <UButton
        size="sm"
        variant="ghost"
        color="neutral"
        icon="i-lucide-filter"
        label="Filter"
        :aria-pressed="showFilters"
        :class="{ 'bg-elevated': showFilters }"
        @click="toggleFilters"
      />
      <UButton
        size="sm"
        variant="ghost"
        color="neutral"
        icon="i-lucide-heading"
        label="Header row"
        :aria-pressed="header"
        :class="{ 'bg-elevated': header }"
        @click="header = !header"
      />
      <UButton
        size="sm"
        variant="ghost"
        color="neutral"
        icon="i-lucide-chart-bar"
        label="Chart"
        :disabled="!chart"
        :title="chart ? 'Chart the selected rows' : 'Select a column of labels and columns of numbers, 2 to 30 rows'"
        @click="charting = true"
      />
      <span class="ml-auto text-xs text-muted">
        <span class="num">{{ order.length.toLocaleString() }}</span>
        <template v-if="reordered"> of <span class="num">{{ (file.rows.length - first).toLocaleString() }}</span></template>
        {{ order.length === 1 && !reordered ? 'row' : 'rows' }}
      </span>
    </div>

    <UContextMenu :items="menu">
      <div
        ref="scroller"
        class="grid-scroll"
        role="grid"
        :aria-label="`${name}, ${order.length} rows`"
        :aria-readonly="readonly"
        :aria-rowcount="order.length + 1"
        :aria-colcount="width"
      >
        <textarea
          ref="sink"
          class="sink"
          aria-label="Table cells: arrows move, Enter edits, Delete clears"
          @keydown="onKey"
          @copy="onCopy"
          @cut="onCopy($event, true)"
          @paste="onPaste"
        />
        <div
          ref="head"
          class="head"
        >
          <div
            class="line"
            :style="{ gridTemplateColumns: template }"
            role="row"
          >
            <div class="gutter corner" />
            <div
              v-for="c in cols"
              :key="c"
              class="th"
              :class="{ sel: c >= sel.left && c <= sel.right, num: kinds[c] !== 'text' }"
              role="columnheader"
              :aria-sort="sort?.col === c ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined"
              @pointerdown="pickColumn($event, c)"
              @dblclick="renameColumn(c)"
            >
              <textarea
                v-if="editing && editing.r === -1 && editing.c === c"
                ref="box"
                v-model="editing.text"
                rows="1"
                class="edit"
                aria-label="Column name"
                @keydown="editKey"
                @blur="endEdit(true)"
                @pointerdown.stop
              />
              <span
                v-else
                class="truncate"
              >{{ names[c] }}</span>
              <button
                type="button"
                class="sort"
                :class="{ on: sort?.col === c }"
                :aria-label="`Sort by ${names[c] || letter(c)}`"
                @pointerdown.stop
                @click="sortBy(c)"
              >
                <UIcon
                  :name="sort?.col === c && sort.dir === -1 ? 'i-lucide-arrow-down' : 'i-lucide-arrow-up'"
                  class="size-3"
                />
              </button>
              <span
                class="grip"
                aria-hidden="true"
                @pointerdown.stop="resize($event, c)"
              />
            </div>
          </div>
          <div
            v-if="showFilters"
            class="line"
            :style="{ gridTemplateColumns: template }"
          >
            <div class="gutter corner" />
            <div
              v-for="c in cols"
              :key="c"
              class="td filter"
            >
              <input
                v-model="filters[c]"
                :data-filter="c"
                :aria-label="`Filter ${names[c] || letter(c)}`"
                placeholder="Contains…"
              >
            </div>
          </div>
        </div>

        <div
          class="body"
          :style="{ height: `${order.length * ROW}px` }"
        >
          <div :style="{ transform: `translateY(${span.start * ROW}px)` }">
            <div
              v-for="r in shown"
              :key="order[r]"
              class="line"
              :style="{ gridTemplateColumns: template }"
              role="row"
              :aria-rowindex="r + 2"
            >
              <div
                class="gutter num"
                :class="{ sel: r >= sel.top && r <= sel.bottom }"
                @pointerdown="pickRow($event, r)"
              >
                {{ order[r]! - first + 1 }}
              </div>
              <div
                v-for="c in cols"
                :key="c"
                class="td"
                :class="{ sel: inSel(r, c), focus: focus.r === r && focus.c === c, num: kinds[c] !== 'text', hit: isHit(r, c) }"
                role="gridcell"
                :aria-selected="inSel(r, c)"
                @pointerdown="down($event, r, c)"
                @pointerenter="enter(r, c)"
                @dblclick="startEdit()"
              >
                <textarea
                  v-if="editing && editing.r === r && editing.c === c"
                  ref="box"
                  v-model="editing.text"
                  rows="1"
                  class="edit"
                  aria-label="Cell"
                  @keydown="editKey"
                  @blur="endEdit(true)"
                  @pointerdown.stop
                />
                <template v-else>
                  {{ cell(r, c) }}
                </template>
              </div>
            </div>
          </div>
        </div>

        <div
          v-if="totals.some(Boolean)"
          ref="foot"
          class="foot line"
          :style="{ gridTemplateColumns: template }"
        >
          <div class="gutter corner" />
          <div
            v-for="c in cols"
            :key="c"
            class="td num total"
            :title="totals[c] ? `Sum ${totals[c]!.sum}, average ${totals[c]!.avg}` : undefined"
          >
            <template v-if="totals[c]">
              <span>Σ {{ totals[c]!.sum }}</span>
              <span>avg {{ totals[c]!.avg }}</span>
            </template>
          </div>
        </div>
      </div>
    </UContextMenu>

    <UModal
      v-model:open="charting"
      title="Chart"
      :description="chart ? `${chart.series.map(s => s.name).join(', ')} by ${names[sel.left] || 'row'}, ${chart.labels.length} rows` : undefined"
    >
      <template #body>
        <OmpChart
          v-if="chart"
          :chart="chart"
        />
      </template>
    </UModal>
  </div>
</template>

<style scoped>
.grid-scroll { position: relative; flex: 1; min-height: 0; overflow: auto; font-size: 13px; border-top: 1px solid var(--ui-border); outline: none; }
.sink { position: absolute; width: 1px; height: 1px; padding: 0; opacity: 0; pointer-events: none; resize: none; }
.head { position: sticky; top: 0; z-index: 2; background: var(--ui-bg); }
.line.foot { position: sticky; bottom: 0; z-index: 2; height: 44px; background: var(--ui-bg); border-top: 1px solid var(--ui-border); color: var(--ui-text-muted); }
.td.total { display: flex; flex-direction: column; justify-content: center; align-items: flex-end; height: 44px; font-size: 12px; line-height: 18px; }
.td.total span { max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
.line { display: grid; width: max-content; min-width: 100%; height: 28px; }
.body { position: relative; }
.th, .td, .gutter { display: flex; align-items: center; min-width: 0; height: 28px; padding: 0 8px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; border-right: 1px solid var(--ui-border); border-bottom: 1px solid var(--ui-border); }
.th { position: relative; gap: 4px; font-weight: 500; color: var(--ui-text-highlighted); background: var(--ui-bg-muted); cursor: default; user-select: none; }
.td { display: block; line-height: 27px; user-select: none; }
.num { justify-content: flex-end; text-align: right; font-variant-numeric: tabular-nums; }
.gutter { position: sticky; left: 0; z-index: 1; justify-content: flex-end; color: var(--ui-text-dimmed); background: var(--ui-bg-muted); font-size: 11px; user-select: none; }
.corner { z-index: 3; }
.sel { background: color-mix(in oklab, var(--ui-primary) 12%, transparent); }
.th.sel, .gutter.sel { color: var(--ui-text-highlighted); background: color-mix(in oklab, var(--ui-primary) 18%, var(--ui-bg-muted)); }
.focus { box-shadow: inset 0 0 0 2px var(--ui-primary); }
.hit { background: color-mix(in oklab, var(--ui-warning) 22%, transparent); }
.sort { flex: none; margin-left: auto; padding: 2px; border-radius: 4px; color: var(--ui-text-dimmed); opacity: 0; }
.th:hover .sort, .sort.on { opacity: 1; }
.sort.on { color: var(--ui-text-highlighted); }
.grip { position: absolute; top: 0; right: -3px; z-index: 1; width: 6px; height: 100%; cursor: col-resize; }
.edit { width: 100%; height: 100%; padding: 0; font: inherit; line-height: 27px; text-align: inherit; background: transparent; outline: none; resize: none; overflow: hidden; }
.filter { padding: 0 4px; }
.filter input { width: 100%; padding: 2px 4px; font: inherit; font-size: 12px; background: transparent; border-radius: 4px; outline: none; }
.filter input:focus { box-shadow: inset 0 0 0 1px var(--ui-border-accented); }
</style>
