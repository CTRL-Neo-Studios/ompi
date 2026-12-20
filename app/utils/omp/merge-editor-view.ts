// Only decorations and block spacers align the three documents. None of the padding,
// gutter controls or conflict markers can be copied into the result.
import { StateEffect, StateField } from '@codemirror/state'
import type { Range } from '@codemirror/state'
import { Decoration, EditorView, GutterMarker, WidgetType, gutter, lineNumbers } from '@codemirror/view'
import type { DecorationSet } from '@codemirror/view'
import { diffWordsWithSpace } from 'diff'
import { lineRange, matches, mergeField, mergeLines } from './merge-editor'

export type Pane = 'local' | 'result' | 'incoming' | 'base'
export interface DocumentPane {
  view: EditorView
  lines: string[]
  name: Pane
}

// The final cursor line in CodeMirror also needs a row, even when there is no final text.
export function paneLines(text: string) {
  const lines: string[] = mergeLines(text)
  if (!text || /[\r\n]$/.test(text)) lines.push('')
  return lines
}

type Row = [number | undefined, number | undefined, number | undefined]

function align(source: string[], result: string[]) {
  const at: number[] = []
  const before = new Map<number, number[]>()
  const anchors = matches(source, result)
  anchors.push([source.length, result.length])
  let x = 0
  let y = 0
  for (const [i, j] of anchors) {
    while (x < i && y < j) at[y++] = x++
    if (x < i) {
      const extra = []
      while (x < i) extra.push(x++)
      before.set(j, extra)
    }
    if (i < source.length) at[j] = i
    x = i + 1
    y = j + 1
  }
  return { at, before }
}

/** Keep matching lines across all three panes, including shared insertions at an empty base. */
export function* aligned(left: string[], result: string[], right?: string[]): Generator<Row> {
  const a = align(left, result)
  const b = right && align(right, result)
  for (let i = 0; i <= result.length; i++) {
    const x = a.before.get(i)
    const y = b?.before.get(i)
    if (x && y && right) {
      const extra = align(x.map(n => left[n]!), y.map(n => right[n]!))
      for (let j = 0; j <= y.length; j++) {
        for (const n of extra.before.get(j) ?? []) yield [x[n], undefined, undefined]
        if (j < y.length) yield [x[extra.at[j]!], undefined, y[j]]
      }
    }
    else if (x) for (const n of x) yield [n, undefined, undefined]
    else if (y) for (const n of y) yield [undefined, undefined, n]
    if (i < result.length) yield [a.at[i], i, b?.at[i]]
  }
}

class Spacer extends WidgetType {
  constructor(readonly lines: number, readonly active: boolean) { super() }
  override get estimatedHeight() { return this.lines * 20 }
  override eq(other: Spacer) { return other.lines === this.lines && other.active === this.active }
  toDOM() {
    const el = document.createElement('div')
    el.className = this.active ? 'merge-space merge-conflict' : 'merge-space'
    el.style.height = `${this.estimatedHeight}px`
    return el
  }
}

class Sign extends GutterMarker {
  constructor(readonly sign: string, readonly arrow: string) { super() }
  override eq(other: Sign) { return other.sign === this.sign && other.arrow === this.arrow }
  override toDOM() {
    const el = document.createElement('span')
    el.textContent = this.sign + this.arrow
    el.className = this.sign === '!' ? 'text-warning' : this.sign === '+' ? 'text-success' : this.sign === '−' ? 'text-error' : ''
    if (this.arrow) el.title = 'Apply line or selected lines to Result'
    return el
  }
}

interface Paint { decorations: DecorationSet, signs: Map<number, string>, arrow: string }
const paint = StateEffect.define<Paint>()
const painted = StateField.define<Paint>({
  create: () => ({ decorations: Decoration.none, signs: new Map(), arrow: '' }),
  update(value, tr) {
    const effect = tr.effects.find(e => e.is(paint))
    if (effect) return effect.value
    return tr.docChanged ? { ...value, decorations: value.decorations.map(tr.changes) } : value
  },
  provide: field => EditorView.decorations.from(field, value => value.decorations),
})

export function mergePane(name: Pane, label: string, apply: (line: number) => void) {
  let anchor = 0
  return [
    painted,
    EditorView.contentAttributes.of({ 'aria-label': label, 'tabindex': '0' }),
    lineNumbers({ domEventHandlers: {
      mousedown(view, line, event) {
        const doc = view.state.doc
        const n = doc.lineAt(line.from).number
        if (!(event as MouseEvent).shiftKey || !anchor) anchor = n
        anchor = Math.min(anchor, doc.lines)
        const first = doc.line(Math.min(anchor, n))
        const last = doc.line(Math.max(anchor, n))
        view.dispatch({ selection: { anchor: first.from, head: Math.min(doc.length, last.to + 1) } })
        view.focus()
        return true
      },
    } }),
    gutter({
      class: 'merge-gutter', side: name === 'local' || name === 'base' ? 'after' : 'before',
      lineMarker(view, line) {
        const { signs, arrow } = view.state.field(painted)
        return new Sign(signs.get(line.from) ?? ' ', arrow)
      },
      lineMarkerChange: u => u.startState.field(painted, false) !== u.state.field(painted),
      domEventHandlers: {
        mousedown(view, line) {
          if (!view.state.field(painted).arrow) return false
          apply(view.state.doc.lineAt(line.from).number)
          return true
        },
      },
    }),
    EditorView.decorations.compute(['selection', 'doc'], (state) => {
      const { from, to } = state.selection.main
      if (name !== 'result') {
        const range = lineRange(state.doc, from, to)
        if (range.from === range.to) return Decoration.none
        return Decoration.set([Decoration.mark({ class: 'merge-selection' }).range(range.from, range.to)])
      }
      return from === to
        ? Decoration.set([Decoration.line({ class: 'merge-destination' }).range(state.doc.lineAt(from).from)])
        : Decoration.set([Decoration.mark({ class: 'merge-selection' }).range(from, to)])
    }),
  ]
}

function words(a: string, b: string, start: number, marks: Range<Decoration>[]) {
  const diff = diffWordsWithSpace(a, b, { maxEditLength: 128 })
  if (!diff) {
    if (a.length) marks.push(Decoration.mark({ class: 'merge-word' }).range(start, start + a.length))
    return
  }
  for (const part of diff) {
    if (part.added) continue
    const end = start + part.value.length
    if (part.removed && end > start) marks.push(Decoration.mark({ class: 'merge-word' }).range(start, end))
    start = end
  }
}

export function paintMerge(result: DocumentPane, left: DocumentPane, right?: DocumentPane) {
  const panes = [left, result, right]
  const { regions, current } = result.view.state.field(mergeField)
  const marks: Range<Decoration>[][] = [[], [], []]
  const signs: Map<number, string>[] = [new Map(), new Map(), new Map()]
  const gaps = [0, 0, 0]
  const active = [false, false, false]
  function space(p: number, at: number, side: number) {
    if (gaps[p]) {
      marks[p]!.push(Decoration.widget({ widget: new Spacer(gaps[p]!, active[p]!), block: true, side }).range(at))
      gaps[p] = 0
      active[p] = false
    }
  }
  let index = 0
  let at = 0
  const target = regions[current]!.from
  let local: number | undefined
  let incoming: number | undefined
  for (const row of aligned(left.lines, result.lines, right?.lines)) {
    const center = row[1] === undefined ? undefined : result.view.state.doc.line(row[1] + 1)
    if (center) at = center.from
    if ((center?.to ?? at) >= target) {
      local ??= row[0]
      incoming ??= row[2]
    }
    while (regions[index] && regions[index]!.to <= at && regions[index]!.from < at) index++
    const region = regions[index]
    const conflict = right && region && region.from <= (center?.to ?? at) && !region.resolved
    for (let p = 0; p < panes.length; p++) {
      const pane = panes[p]
      if (!pane) continue
      const n = row[p]
      if (n === undefined) {
        gaps[p]!++
        if (conflict) active[p] = true
        continue
      }
      const line = p === 1 ? center! : pane.view.state.doc.line(n + 1)
      space(p, line.from, -1)
      const text = pane.lines[n]!
      const other = (q: number) => row[q] === undefined ? undefined : panes[q]!.lines[row[q]!]
      const against = p === 1 ? other(0) === text && right ? other(2) : other(0) : other(1)
      if (!conflict && text === against) continue
      const kind = conflict ? 'conflict' : p === 1 ? 'added' : 'removed'
      const selected = conflict && index === current ? ' merge-current' : ''
      const peer = against ?? (p === 1 ? other(2) : other(2 - p))
      const next = peer?.replace(/(?:\r\n?|\n)$/, '')
      const attributes: Record<string, string> = { class: `merge-${kind}${selected}` }
      if (next !== undefined && text !== peer) {
        if (line.text === next) attributes['data-eol'] = text.endsWith('\r\n') ? 'CRLF' : text.endsWith('\n') ? 'LF' : text.endsWith('\r') ? 'CR' : 'No newline'
        else words(line.text, next, line.from, marks[p]!)
      }
      marks[p]!.push(Decoration.line({ attributes }).range(line.from))
      signs[p]!.set(line.from, conflict ? '!' : p === 1 ? '+' : '−')
    }
    if (center) at = Math.min(result.view.state.doc.length, center.to + 1)
  }
  panes.forEach((pane, p) => {
    if (!pane) return
    space(p, pane.view.state.doc.length, 1)
    const arrow = !right || p === 1 ? '' : p === 0 ? '→' : '←'
    pane.view.dispatch({ effects: paint.of({ decorations: Decoration.set(marks[p]!, true), signs: signs[p]!, arrow }) })
  })
  return { local, incoming }
}
