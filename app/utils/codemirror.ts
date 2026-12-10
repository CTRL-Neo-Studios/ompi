// The source editor for artifacts (plans/W14-artifacts.md §3.1, W14.D3): CodeMirror in the app's
// colours, which follow the theme through its CSS variables. Imported only where an editor opens,
// so CodeMirror's code loads with the first one; each language loads with its first file.
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { Compartment, EditorState } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'
import { basicSetup } from 'codemirror'

const LANGUAGES: Record<string, () => Promise<Extension>> = {
  md: () => import('@codemirror/lang-markdown').then(m => m.markdown()),
  markdown: () => import('@codemirror/lang-markdown').then(m => m.markdown()),
  html: () => import('@codemirror/lang-html').then(m => m.html()),
  htm: () => import('@codemirror/lang-html').then(m => m.html()),
  svg: () => import('@codemirror/lang-html').then(m => m.html()),
  css: () => import('@codemirror/lang-css').then(m => m.css()),
  js: () => import('@codemirror/lang-javascript').then(m => m.javascript()),
  mjs: () => import('@codemirror/lang-javascript').then(m => m.javascript()),
  jsx: () => import('@codemirror/lang-javascript').then(m => m.javascript({ jsx: true })),
  ts: () => import('@codemirror/lang-javascript').then(m => m.javascript({ typescript: true })),
  tsx: () => import('@codemirror/lang-javascript').then(m => m.javascript({ typescript: true, jsx: true })),
  json: () => import('@codemirror/lang-json').then(m => m.json()),
}

const extOf = (name: string) => name.split('.').pop()?.toLowerCase() ?? ''

const theme = EditorView.theme({
  '&': { height: '100%', fontSize: '12.5px', color: 'var(--ui-text)', backgroundColor: 'transparent' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.6' },
  '.cm-content': { caretColor: 'var(--ui-text-highlighted)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--ui-text-highlighted)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': { backgroundColor: 'var(--ui-bg-accented)' },
  '.cm-gutters': { backgroundColor: 'transparent', color: 'var(--ui-text-dimmed)', border: 'none' },
  '.cm-activeLine': { backgroundColor: 'var(--ui-bg-muted)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--ui-text-muted)' },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--ui-bg-elevated)', border: 'none', color: 'var(--ui-text-muted)' },
})

/** Search, its panel and tooltips in the app's colours; the document editor uses them too. */
export const panels = EditorView.theme({
  '.cm-selectionMatch, .cm-searchMatch': { backgroundColor: 'var(--ui-bg-accented)' },
  '.cm-searchMatch-selected': { backgroundColor: 'color-mix(in oklab, var(--ui-primary) 30%, transparent)' },
  '.cm-panels': { backgroundColor: 'var(--ui-bg)', color: 'var(--ui-text)', fontFamily: 'var(--font-sans)', fontSize: '12px' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--ui-border)' },
  '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--ui-border)' },
  '.cm-panel.cm-search input, .cm-panel.cm-search button': { font: 'inherit', color: 'inherit', borderRadius: '6px' },
  '.cm-textfield': { backgroundColor: 'var(--ui-bg)', border: '1px solid var(--ui-border-accented)' },
  '.cm-button': { backgroundImage: 'none', backgroundColor: 'var(--ui-bg)', border: '1px solid var(--ui-border-accented)' },
  '.cm-tooltip': { backgroundColor: 'var(--ui-bg)', border: '1px solid var(--ui-border)' },
})

const colours = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.controlKeyword, t.definitionKeyword], color: 'var(--ui-primary)' },
  { tag: [t.string, t.special(t.string), t.regexp, t.inserted], color: 'var(--ui-success)' },
  { tag: [t.number, t.bool, t.null, t.atom, t.attributeName], color: 'var(--ui-warning)' },
  { tag: [t.comment, t.meta, t.processingInstruction], color: 'var(--ui-text-dimmed)' },
  { tag: t.comment, fontStyle: 'italic' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.propertyName, t.link, t.url], color: 'var(--ui-info)' },
  { tag: [t.typeName, t.className, t.tagName, t.deleted, t.invalid], color: 'var(--ui-error)' },
  { tag: t.heading, fontWeight: '600', color: 'var(--ui-text-highlighted)' },
  { tag: t.strong, fontWeight: '600' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: t.monospace, color: 'var(--ui-text-toned)' },
])

export interface SourceEditor {
  /** Show `text`, unless the editor already does; its undo history starts again. */
  setDoc(text: string): void
  setReadOnly(on: boolean): void
  /** Wrap long lines, or scroll sideways. */
  setWrap(on: boolean): void
  destroy(): void
}

/** An editor in `parent` for a file called `name`; `onChange` gets the user's text after each change. */
export async function createEditor(parent: HTMLElement, opts: { doc: string, name: string, readOnly: boolean, wrap: boolean, onChange: (text: string) => void }): Promise<SourceEditor> {
  const language = await LANGUAGES[extOf(opts.name)]?.()
  const readOnly = new Compartment()
  const wrapping = new Compartment()
  let wrap = opts.wrap
  const state = (doc: string, ro: boolean) => EditorState.create({
    doc,
    extensions: [
      basicSetup,
      theme,
      panels,
      syntaxHighlighting(colours),
      wrapping.of(wrap ? EditorView.lineWrapping : []),
      ...(language ? [language] : []),
      readOnly.of([EditorState.readOnly.of(ro), EditorView.editable.of(!ro)]),
      // Only the user's changes: `setDoc` replaces the state, which tells no listener.
      EditorView.updateListener.of((u) => {
        if (u.docChanged) opts.onChange(u.state.doc.toString())
      }),
    ],
  })
  let ro = opts.readOnly
  const view = new EditorView({ parent, state: state(opts.doc, ro) })
  return {
    setDoc(text) {
      if (view.state.doc.toString() !== text) view.setState(state(text, ro))
    },
    setReadOnly(on) {
      ro = on
      view.dispatch({ effects: readOnly.reconfigure([EditorState.readOnly.of(on), EditorView.editable.of(!on)]) })
    },
    setWrap(on) {
      wrap = on
      view.dispatch({ effects: wrapping.reconfigure(on ? EditorView.lineWrapping : []) })
    },
    destroy: () => view.destroy(),
  }
}
