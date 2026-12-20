// W71.2. CodeMirror offsets count each line ending once. Keep the actual separators beside
// the document, in the same undo history as the conflict anchors and decisions.
import { historyField, invertedEffects, isolateHistory } from '@codemirror/commands'
import { Facet, StateEffect, StateField } from '@codemirror/state'
import type { EditorState, Text, TransactionSpec } from '@codemirror/state'
import { diffArrays } from 'diff'
import type { MergeInput } from './conflicts'

export type Side = 'ours' | 'theirs'
type Choice = Side | 'base' | 'both' | 'reverse' | 'mark' | 'ignore'
interface Region {
  from: number
  to: number
  resolved: boolean
  ignored?: Side
}
interface MergeState {
  regions: Region[]
  current: number
  endings: string[]
  eol: string
}
export interface MergeDraft {
  text: string
  merge: MergeState
  selection: { anchor: number, head: number }
  history: unknown
}

const separators = (s: string) => s.match(/\r\n?|\n/g) ?? []

export function startMerge(input: MergeInput): MergeState {
  const endings = separators(input.result)
  const eol = endings[0] ?? /\r\n?|\n/.exec(input.ours)?.[0] ?? /\r\n?|\n/.exec(input.theirs)?.[0] ?? '\n'
  let offset = 0
  let removed = 0
  const position = (to: number) => {
    for (; offset < to; offset++) {
      if (input.result[offset] === '\r' && input.result[offset + 1] === '\n') removed++
    }
    return to - removed
  }
  const regions = input.regions.map(r => ({ from: position(r.from), to: position(r.to), resolved: false }))
  return { regions, current: 0, endings, eol }
}

const initial = Facet.define<MergeState>()
const restore = StateEffect.define<MergeState>()
const decide = StateEffect.define<Pick<Region, 'resolved' | 'ignored'>>()
const exact = StateEffect.define<string>()
const focus = StateEffect.define<number>()

export const mergeField = StateField.define<MergeState>({
  create: state => state.facet(initial)[0]!,
  update(value, tr) {
    // A grouped typing undo carries several snapshots, in reverse chronological order.
    const snapshot = tr.effects.findLast(e => e.is(restore))
    if (snapshot) return snapshot.value
    let { regions, endings, current } = value
    const decision = tr.effects.find(e => e.is(decide))?.value
    if (tr.docChanged) {
      const insert = tr.effects.find(e => e.is(exact))?.value
      let shift = 0
      tr.changes.iterChanges((from, to, _a, _b, added) => {
        const line = tr.startState.doc.lineAt(from).number
        const count = tr.startState.doc.lineAt(to).number - line
        if (!count && added.lines === 1) return
        const next = insert === undefined ? Array<string>(added.lines - 1).fill(value.eol) : separators(insert)
        const start = line - 1 + shift
        endings = endings.slice(0, start).concat(next, endings.slice(start + count))
        shift += next.length - count
      })
      // Never let a replacement spanning multiple conflicts give two blocks ownership
      // of the same text, including when adjacent anchors have collapsed to one point.
      let end = 0
      regions = regions.map((r, i) => {
        const from = Math.max(end, tr.changes.mapPos(r.from, i > current ? 1 : -1))
        const to = Math.max(from, tr.changes.mapPos(r.to, i < current ? -1 : 1))
        end = to
        return { ...r, from, to }
      })
    }
    if (decision) regions = regions.map((r, i) => i === current ? { ...r, ...decision } : r)
    const target = tr.effects.find(e => e.is(focus))?.value
    if (target !== undefined) current = target
    else if (tr.selection && !tr.docChanged && !decision) {
      const pos = tr.selection.main.from
      const index = regions.findIndex(r => pos >= r.from && (pos < r.to || pos === r.from))
      if (index >= 0) current = index
    }
    return regions === value.regions && current === value.current ? value : { ...value, regions, endings, current }
  },
})

export function mergeExtensions(start: MergeState, draft?: MergeDraft) {
  return [
    initial.of(start), mergeField,
    ...(draft ? [historyField.init(() => draft.history)] : []),
    invertedEffects.of(tr => tr.docChanged || tr.effects.some(e => e.is(decide) || e.is(restore))
      ? [restore.of(tr.startState.field(mergeField))]
      : []),
  ]
}

export function mergeDraft(state: EditorState): MergeDraft {
  const merge = state.field(mergeField)
  const { anchor, head } = state.selection.main
  let line = 0
  const text = state.doc.toString().replace(/\n/g, () => merge.endings[line++]!)
  return { text, merge, history: state.field(historyField), selection: { anchor, head } }
}

export function unresolved(merge: MergeState, direction: -1 | 1) {
  const { regions, current } = merge
  for (let i = 1; i <= regions.length; i++) {
    const index = (current + direction * i + regions.length) % regions.length
    if (!regions[index]!.resolved) return index
  }
}

export function jump(merge: MergeState, index: number): TransactionSpec {
  return { selection: { anchor: merge.regions[index]!.from }, effects: focus.of(index) }
}

// Lines include their own separator. An unterminated last line is not an empty trailing line.
export const mergeLines = (s: string) => s.match(/[^\r\n]*(?:\r\n?|\n)|[^\r\n]+$/g) ?? []
const body = (s: string) => s.replace(/(?:\r\n?|\n)$/, '')

/** Matched anchors, with a linear ordered fallback for files with huge unrelated sections. */
export function matches(a: string[], b: string[], same?: (i: number, j: number) => boolean) {
  const pairs: [number, number][] = []
  const maxEditLength = 1024
  const diff = same
    ? diffArrays(a.map((_, i) => i), b.map((_, i) => i), {
        comparator: (i, j) => a[i] === b[j] && same(i, j), maxEditLength,
      })
    : diffArrays(a, b, { maxEditLength })
  let j = 0
  if (diff) {
    let i = 0
    for (const part of diff) {
      if (part.added) j += part.count
      else if (part.removed) i += part.count
      else for (let n = 0; n < part.count; n++) pairs.push([i++, j++])
    }
  }
  else {
    const positions = new Map<string, number[]>()
    for (let i = b.length - 1; i >= 0; i--) {
      const line = b[i]!
      if (!positions.has(line)) positions.set(line, [])
      positions.get(line)!.push(i)
    }
    a.forEach((line, i) => {
      const indexes = positions.get(line)
      while (indexes?.length && indexes.at(-1)! < j) indexes.pop()
      if (indexes?.length && (!same || same(i, indexes.at(-1)!))) {
        j = indexes.pop()!
        pairs.push([i, j++])
      }
    })
  }
  return pairs
}

// Equal text replacing different base lines is two edits, not shared context. Identify
// unchanged lines by their base index and changes by the base span they replace.
function origins(base: string[], lines: string[]) {
  const spans: { from: number, to: number, unchanged: boolean }[] = []
  let from = 0
  for (const [i, j] of [...matches(base, lines), [base.length, lines.length] as const]) {
    while (spans.length < j) spans.push({ from, to: i, unchanged: false })
    if (j < lines.length) spans.push({ from: i, to: i + 1, unchanged: true })
    from = i + 1
  }
  return spans
}

export function both(first: string, second: string, base: string, eol: string) {
  const a = mergeLines(first)
  const b = mergeLines(second)
  const aa = a.map(body)
  const bb = b.map(body)
  const original = mergeLines(base).map(body)
  const left = origins(original, aa)
  const right = origins(original, bb)
  const shared = matches(aa, bb, (i, j) => {
    const x = left[i]!
    const y = right[j]!
    return x.unchanged === y.unchanged && (x.from === y.from || (x.from < y.to && y.from < x.to))
  })
  let result = ''
  let x = 0
  let y = 0
  const add = (line: string) => {
    if (result && !/[\r\n]$/.test(result)) result += eol
    result += line
  }
  shared.push([a.length, b.length])
  for (const [i, j] of shared) {
    while (x < i) add(a[x++]!)
    while (y < j) add(b[y++]!)
    if (i < a.length) add(a[i]!)
    x++
    y++
  }
  return result
}

export function choose(state: EditorState, input: MergeInput, local: Side, choice: Choice, ignore?: Side): TransactionSpec {
  const { current, regions, eol } = state.field(mergeField)
  const { from, to, ignored } = regions[current]!
  const source = input.regions[current]!
  const incoming = local === 'ours' ? 'theirs' : 'ours'
  const annotations = isolateHistory.of('full')
  if (choice === 'ignore') {
    return { effects: decide.of({ ignored: ignored === ignore ? undefined : ignore, resolved: false }), annotations }
  }
  if (choice === 'mark') return { effects: decide.of({ resolved: true, ignored }), annotations }
  const text = choice === 'both'
    ? both(source[local], source[incoming], source.base, eol)
    : choice === 'reverse' ? both(source[incoming], source[local], source.base, eol) : source[choice]
  return {
    changes: { from, to, insert: text }, selection: { anchor: from }, annotations,
    effects: [exact.of(text), decide.of({ resolved: !input.manual, ignored: undefined })],
  }
}

export function lineRange(doc: Text, from: number, to: number) {
  const first = doc.lineAt(from).number
  const last = doc.lineAt(Math.max(from, to - 1)).number
  return { first, last, from: doc.line(first).from, to: last === doc.lines ? doc.length : doc.line(last + 1).from }
}

export function transfer(state: EditorState, text: string): TransactionSpec {
  const { from, to } = state.selection.main
  if (to < state.doc.length && !/[\r\n]$/.test(text)) text += state.field(mergeField).eol
  return {
    changes: { from, to, insert: text }, effects: exact.of(text),
    selection: { anchor: from + text.replace(/\r\n?/g, '\n').length }, scrollIntoView: true,
    annotations: isolateHistory.of('full'),
  }
}
