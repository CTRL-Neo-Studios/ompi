// The source editor for artifacts (plans/W14-artifacts.md §3.1, W14.D3): CodeMirror in the app's
// colours, which follow the theme through its CSS variables. Imported only where an editor opens,
// so CodeMirror's code loads with the first one; each language loads with its first file.
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { Compartment, EditorState, Transaction } from '@codemirror/state'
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

/** Shared by the two presentations of one version. Never keep a view or its DOM alive. */
export interface EditorPosition {
  selection?: { anchor: number, head: number }
  scroll?: { from: number, offset: number }
  left?: number
}

export function trackEditorPosition(view: EditorView, position?: EditorPosition, scroller = view.scrollDOM) {
  if (!position) return
  const clamp = (pos: number) => Math.max(0, Math.min(pos, view.state.doc.length))
  if (position.selection) {
    const { anchor, head } = position.selection
    view.dispatch({
      selection: { anchor: clamp(anchor), head: clamp(head) },
      annotations: Transaction.addToHistory.of(false),
    })
  }

  // Keep the text at the top, not a pixel count: the same paragraph wraps differently
  // in the sidebar, full view and source. A hidden tab has no usable coordinates.
  let width = 0
  let frame = 0
  const remember = () => {
    if (frame || !scroller.clientHeight || width !== scroller.clientWidth) return
    if (scroller === view.scrollDOM && !view.lineWrapping) position.left = scroller.scrollLeft
    if (!scroller.scrollTop) {
      position.scroll = undefined
      return
    }
    const { left, top } = scroller.getBoundingClientRect()
    const from = view.posAtCoords({ x: left, y: top + 1 }, false)
    const y = view.coordsAtPos(from)?.top ?? view.documentTop + view.lineBlockAt(from).top
    position.scroll = { from, offset: y - top }
  }
  const restore = () => {
    const next = scroller.clientHeight ? scroller.clientWidth : 0
    if (width === next) return
    width = next
    if (!width || (!position.scroll && !position.left)) return
    if (position.scroll) {
      const { from, offset } = position.scroll
      view.dispatch({ effects: EditorView.scrollIntoView(clamp(from), { y: 'start', yMargin: offset }) })
    }
    // CodeMirror measures the target first and may scroll horizontally to reach it.
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      frame = 0
      if (scroller === view.scrollDOM) scroller.scrollLeft = position.left ?? 0
    })
  }
  const resize = new ResizeObserver(restore)
  resize.observe(scroller)
  scroller.addEventListener('scroll', remember)
  restore()
  return () => {
    resize.disconnect()
    scroller.removeEventListener('scroll', remember)
    remember()
    cancelAnimationFrame(frame)
    const { anchor, head } = view.state.selection.main
    position.selection = { anchor, head }
  }
}

export interface SourceEditor {
  view: EditorView
  /** Load new text with a fresh undo history. */
  setDoc(text: string): void
  setReadOnly(on: boolean): void
  /** Wrap long lines, or scroll sideways. */
  setWrap(on: boolean): void
}

/** An editor in `parent` for a file called `name`; `onChange` gets the user's text after each change. */
export async function createEditor(parent: HTMLElement, opts: { doc: string, name: string, readOnly: boolean, wrap: boolean, onChange: (text: string) => void, /** The first and last line the user selected text on. */ onSelect?: (from: number, to: number) => void }): Promise<SourceEditor> {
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
        const { from, to, empty } = u.state.selection.main
        if (!u.selectionSet || empty || !opts.onSelect) return
        // A selection ending at a line's start doesn't take that line.
        const last = u.state.doc.lineAt(to)
        opts.onSelect(u.state.doc.lineAt(from).number, last.number - Number(last.from === to))
      }),
    ],
  })
  let ro = opts.readOnly
  const view = new EditorView({ parent, state: state(opts.doc, ro) })
  return {
    view,
    setDoc(text) {
      view.setState(state(text, ro))
    },
    setReadOnly(on) {
      ro = on
      view.dispatch({ effects: readOnly.reconfigure([EditorState.readOnly.of(on), EditorView.editable.of(!on)]) })
    },
    setWrap(on) {
      wrap = on
      view.dispatch({ effects: wrapping.reconfigure(on ? EditorView.lineWrapping : []) })
    },
  }
}
