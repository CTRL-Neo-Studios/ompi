import { describe, expect, test } from 'bun:test'
import { history, redo, undo } from '@codemirror/commands'
import { EditorState } from '@codemirror/state'
import type { Transaction, TransactionSpec } from '@codemirror/state'
import { both, choose, jump, lineRange, mergeDraft, mergeExtensions, mergeField, startMerge, transfer, unresolved } from './merge-editor'
import type { MergeDraft } from './merge-editor'
import type { MergeInput } from './conflicts'
import { aligned, paneLines } from './merge-editor-view'

const prefix = 'clean\r\n'.repeat(2001)
const result = `${prefix}base\r\ngap\nlast`
const input: MergeInput = {
  ours: `${prefix}one\r\ngap\nlocal`, theirs: `${prefix}two\r\ngap\nother`, manual: false, base: result, result,
  regions: [
    { from: prefix.length, to: prefix.length + 6, ours: 'one\r\n', theirs: 'two\r\n', base: 'base\r\n' },
    { from: result.length - 4, to: result.length, ours: 'local', theirs: 'other', base: 'last' },
  ],
}

function editor(source = input, draft?: MergeDraft) {
  const cm = {
    state: EditorState.create({
      doc: draft?.text ?? source.result, selection: draft?.selection,
      extensions: [history(), mergeExtensions(draft?.merge ?? startMerge(source), draft)],
    }),
    dispatch: (tr: Transaction) => { cm.state = tr.state },
    run: (spec: TransactionSpec) => { cm.state = cm.state.update(spec).state },
    get merge() { return cm.state.field(mergeField) },
    get text() { return mergeDraft(cm.state).text },
  }
  return cm
}

describe('merge result', () => {
  test('matching lines stay level across overlapping insertions, removals and no final newline', () => {
    const left = paneLines('clean\none\nshared\nend')
    const center = paneLines('clean\nend')
    const right = paneLines('clean\nshared\ntwo\nend')
    expect([...aligned(left, center, right)]).toEqual([
      [0, 0, 0], [1, undefined, undefined], [2, undefined, 1], [undefined, undefined, 2], [3, 1, 3],
    ])
    expect([...aligned(paneLines('a\nb\n'), paneLines('b\n'))]).toEqual([
      [0, undefined, undefined], [1, 0, undefined], [2, 1, undefined],
    ])
  })

  test('decisions after line 2000, replayed local, clean edits and mixed separators survive history and remount', () => {
    const cm = editor()
    cm.run(choose(cm.state, input, 'theirs', 'both'))
    expect(cm.text).toBe(`${prefix}two\r\none\r\ngap\nlast`)
    expect(unresolved(cm.merge, -1)).toBe(1)
    cm.run(jump(cm.merge, 1))
    cm.run(choose(cm.state, input, 'theirs', 'theirs'))
    expect(cm.text).toBe(`${prefix}two\r\none\r\ngap\nother`)
    expect(unresolved(cm.merge, 1)).toBeUndefined()
    const restored = editor(input, mergeDraft(cm.state))
    undo(restored)
    expect(restored.text).toBe(`${prefix}two\r\none\r\ngap\nlast`)
    expect(unresolved(restored.merge, 1)).toBe(1)
    undo(restored)
    expect(restored.text).toBe(result)
    expect(restored.merge.regions).toEqual(startMerge(input).regions)
    redo(restored)
    redo(restored)
    expect(restored.text).toBe(cm.text)
    expect(restored.merge).toEqual(cm.merge)
  })

  test('line transfers and typing do not resolve a block; undo restores a grouped edit and its anchors', () => {
    const cm = editor()
    const range = lineRange(cm.state.doc, cm.state.doc.line(2002).from, cm.state.doc.line(2003).from)
    cm.run({ selection: { anchor: range.from, head: range.to } })
    cm.run(transfer(cm.state, 'one\r\n'))
    cm.run(transfer(cm.state, 'two\n'))
    const before = cm.merge
    for (const insert of ['x', 'y']) cm.run({ changes: { from: range.from, insert }, userEvent: 'input.type' })
    expect(cm.text).toBe(`${prefix}yxone\r\ntwo\ngap\nlast`)
    undo(cm)
    expect(cm.merge).toEqual(before)
    expect(cm.text).toBe(`${prefix}one\r\ntwo\ngap\nlast`)
    expect(cm.merge.regions[0]!.resolved).toBe(false)
    cm.run(choose(cm.state, input, 'ours', 'base'))
    expect(cm.text).toBe(result)
    expect(cm.merge.regions[0]!.resolved).toBe(true)
    undo(cm)
    expect(cm.merge).toEqual(before)
  })

  test('manual working text needs review even after choosing a side, and an empty result is valid', () => {
    const source = { ...input, manual: true, result: '<<<<<<< deliberate', regions: [{ ...input.regions[0]!, from: 0, to: 18 }] }
    const cm = editor(source)
    expect(cm.text).toBe(source.result)
    cm.run(choose(cm.state, source, 'ours', 'ours'))
    expect(cm.merge.regions[0]!.resolved).toBe(false)
    cm.run({ changes: { from: 0, to: cm.state.doc.length } })
    cm.run(choose(cm.state, source, 'ours', 'mark'))
    expect(cm.text).toBe('')
    expect(unresolved(cm.merge, 1)).toBeUndefined()
    undo(cm)
    expect(unresolved(cm.merge, 1)).toBe(0)
    undo(cm)
    expect(cm.text).toBe('one\r\n')
  })

  test('ignoring one side never silently accepts the other', () => {
    const cm = editor()
    cm.run(choose(cm.state, input, 'ours', 'ignore', 'theirs'))
    expect(cm.merge.regions[0]).toMatchObject({ ignored: 'theirs', resolved: false })
    expect(cm.text).toBe(result)
    undo(cm)
    expect(cm.merge.regions[0]!.ignored).toBeUndefined()
  })

  test('Both keeps shared lines once and identical edits in distinct base positions twice', () => {
    expect(both('head\na\nmid\nb\ntail', 'head\nc\nmid\nd\ntail', 'head\nmid\ntail', '\n')).toBe('head\na\nc\nmid\nb\nd\ntail')
    expect(both('b\r\nx', 'a\r\nx', '', '\r\n')).toBe('b\r\na\r\nx')
    expect(both('second', 'first', '', '\r\n')).toBe('second\r\nfirst')
    expect(both('x\nb', 'a\nx', 'a\nb', '\n')).toBe('x\nb\na\nx')
    expect(both('a\na\nb', 'a\nb', '', '\n')).toBe('a\na\nb')
  })
})
