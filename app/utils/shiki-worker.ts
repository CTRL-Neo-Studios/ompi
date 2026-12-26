// Syntax highlighting off the main thread (plans/PERFORMANCE-2.md). Shiki compiles each language's
// grammar on first use (the first one ~0.9 s in WKWebView) and tokenizes every code block: in the
// built app every frame over 150 ms was that. This comark plugin takes the in-thread `shiki()`
// plugin's place. A source with no code never leaves the thread; otherwise the parse's new nodes go
// to the worker (`workers/shiki.ts`), which runs the same highlighter, and come back highlighted.
// Until then the code shows plain, as it already did until a block came near the viewport.
import type { ComarkPlugin, Node } from 'comark'
import { shallowRef } from 'vue'
import type { CodeTheme } from './palettes'
import { perfEnabled } from './perf'

/** The code themes of the day palette (`light`) and the night palette (`dark`), when they aren't
 *  Shiki's default pair (W31 §3.6). Code is highlighted in both; the stylesheet shows the night's
 *  at night (`html[data-time]`). Changing them re-highlights what is on screen (`OmpMarkdown`). */
export const codeThemes = shallowRef<{ light: CodeTheme, dark: CodeTheme }>()

export interface ShikiRequest { id: number, nodes: Node[], themes?: { light: CodeTheme, dark: CodeTheme } }
export type ShikiReply = { id: number, nodes: Node[], ms: number } | { id: number, error: string }
export type Highlight = (nodes: Node[]) => Promise<Node[]>

/** Code worth highlighting: a fence, or inline code that names its language (`{lang="ts"}`). */
const CODE = /^ {0,3}(?:```|~~~)|\{[^}\n]*\blang(?:uage)?=/m

/** Requests to `worker` by id; its replies settle them. A worker that fails fails them all. */
export function viaWorker(worker: Worker): Highlight {
  let next = 0
  const pending = new Map<number, PromiseWithResolvers<Node[]>>()
  worker.addEventListener('message', ({ data }: MessageEvent<ShikiReply>) => {
    const request = pending.get(data.id)
    if (!request) return
    pending.delete(data.id)
    if ('error' in data) return request.reject(new Error(data.error))
    if (perfEnabled()) {
      const end = performance.now()
      performance.measure('shiki:worker', { start: end - data.ms, end })
    }
    request.resolve(data.nodes)
  })
  let failed: Error | undefined
  worker.addEventListener('error', (e) => {
    failed = new Error(`the Shiki worker failed: ${e.message}`)
    for (const request of pending.values()) request.reject(failed)
    pending.clear()
  })
  return (nodes) => {
    if (failed) return Promise.reject(failed)
    const id = next++
    const request = Promise.withResolvers<Node[]>()
    pending.set(id, request)
    worker.postMessage({ id, nodes, themes: codeThemes.value } satisfies ShikiRequest)
    return request.promise
  }
}

let shared: Highlight | undefined
/** The app's one worker, started on first call; `OmpMarkdown` calls this at load, so the worker
 *  warms its grammars from launch (D1). */
export const startShiki = (): Highlight =>
  (shared ??= viaWorker(new Worker(new URL('../workers/shiki.ts', import.meta.url), { type: 'module' })))

let reported = false
// Don't hold the answer behind a multi-second tokenization or send tens of thousands of
// spans through the Markdown renderer. OmpPre shows the source first and colours visible lines.
function deferLargeFences(node: Node) {
  if (!Array.isArray(node)) return
  if (node[0] === 'pre') {
    const code = node[2]
    const language = node[1].language
    if (!Array.isArray(code) || code[0] !== 'code' || code.length !== 3 || typeof code[2] !== 'string'
      || code[2].length < 32_768 || language === 'svg' || language === 'mermaid') return
    node[1].deferredCode = code[2]
    node.length = 2
    return
  }
  for (let i = 2; i < node.length; i++) deferLargeFences(node[i] as Node)
}

/** The `shiki` plugin, highlighting through `highlight` (the app's worker unless given). A failure
 *  leaves the code plain and is logged once (D2): falling back to the main thread would bring
 *  back the freezes. */
export function shikiPlugin(highlight: Highlight = nodes => startShiki()(nodes)): ComarkPlugin {
  return {
    name: 'shiki',
    async post(state) {
      if (!CODE.test(state.markdown)) return
      // On a streaming parse the first nodes are the earlier parse's, already highlighted.
      const kept = state.reusableNodes?.length ?? 0
      const fresh = state.tree.nodes.slice(kept)
      if (!fresh.length) return
      if (state.markdown.length >= 32_768) {
        for (const node of fresh) deferLargeFences(node)
        if (fresh.every(n => Array.isArray(n) && n[1].deferredCode)) return
      }
      try {
        state.tree = { ...state.tree, nodes: [...state.tree.nodes.slice(0, kept), ...await highlight(fresh)] }
      }
      catch (e) {
        if (!reported) console.error('[shiki]', e)
        reported = true
      }
    },
  }
}
