# Performance 2 — syntax highlighting off the main thread — plan

Written 6 December 2026. Status: P1 done. It follows `PERFORMANCE.md` and the long-frame
trace taken after `QOL1-PATCH1.md` (`test/perf/results/trace-1`, `trace-2`).

## 1. What was asked

1. Find out what the long frames are (100–900 ms in the built app), and whether any of it can go to
   another thread.
2. Then: **step 1, Shiki in a worker**, written up as a plan first.

Later steps, not in this plan: comark resolving prose components without Nuxt's async wrappers,
lighter transcript icons, no idle `ThinkingIndicator` per settled thought (§2, second table).

## 2. What was found

The probe's new trace mode (`--runs 'open@t40~trace'`) breaks each frame over 50 ms into its style
and layout (forced at the frame callback), the rest of the rendering step, when Vue mounted or
updated components, and every timed span inside it, comark's parse phases included (its `tracer`
option, `perfTracer` in `utils/perf.ts`). Built app, WKWebView:

| Run | Long frame | Inside it | Layout / paint |
|---|---|---|---|
| `open@t40`, first after launch | **875 ms** | `comark:post:shiki` the whole frame, 218 Vue hooks | 5 / 15 ms |
| `open@t40` | 109 ms | 8,840 Vue mount/update hooks (~4,400 components); parsing ~2 ms | ≤ 7 ms |
| `open@t200` | 96 ms | 9,354 Vue hooks | ≤ 5 ms |
| `prose-200@t40`, ~1 s into the stream | **294 ms** | `comark:post:shiki` | — |
| `tools-200@t40` | **246, 185 ms** | `comark:post:shiki` | ≤ 5 ms |

The whole transcript's style and layout from scratch: 19 ms (40 turns), 33 ms (200).

- **Every frame over 150 ms is Shiki.** The first highlight after launch loads its themes and
  compiles grammars (875 ms); each language after that, 50–250 ms. comark's plugin runs Shiki's
  JavaScript regex engine (no WebAssembly) on strings and returns plain arrays: nothing in it needs
  the DOM.
- **The warm-up misfires.** `OmpMarkdown.vue` compiles languages "when idle": no input, no long
  task, and no *Markdown* streaming. A stream of tool calls has no streaming Markdown, so the
  warm-up runs during it (`tools-200`); and a warm-up step that has begun can't stop when a text
  stream starts (`prose-200`).
- **Opening's ~100 ms is Vue** putting ~6,500 components on screen, which can't leave the main thread.
  Mounted per 40-turn open: icons 2,373 (three components each), Nuxt's async wrappers around prose
  components 1,079, the prose components ~1,079, collapsibles and Reka primitives ~1,000. Later
  steps (§1).
- **Layout and paint are not the cost**, and Markdown parsing alone is a few ms per frame.

## 3. Design

### 3.1 The worker

`app/workers/shiki.ts`, a module worker:

- Takes `{ id, nodes }`, runs `@comark/plugin-shiki`'s own exported `highlightCodeBlocks` on
  `{ nodes }` with its default themes and languages, and posts back `{ id, nodes, ms }`. Same
  function, same options as today's in-thread plugin, so the output is the same nodes.
- **Warms itself** as soon as it starts: the seven samples now in `OmpMarkdown.vue` (`WARM`), one
  after another. A request that arrives meanwhile waits at most for the sample in hand. Nothing
  on the main thread waits on it, so the idle detection goes.
- Errors per request come back as `{ id, error }`.

### 3.2 The plugin

`app/utils/shiki-worker.ts`, a comark plugin named `shiki` (so spans stay `comark:post:shiki`):

- `post(state)` returns at once unless the source has a fence or an inline `{lang=…}`
  (`state.markdown`); most replies and every streamed prose block never leave the thread.
- Otherwise it sends the **new** top-level nodes only: on a streaming parse, the first
  `state.reusableNodes.length` nodes were already highlighted on the earlier parse and are kept
  as they are (comark's contract for post plugins). It awaits the worker's nodes and puts them in
  `state.tree.nodes`.
- One worker for the app, created when the plugin module loads (app start, since `OmpMarkdown`
  imports it), so the warm-up starts at launch. Requests by id in a `Map` of
  `Promise.withResolvers`.
- If the worker fails (fails to start, or `error` for a request), the code stays plain, and the
  failure is logged once (D2).

### 3.3 What changes elsewhere

- `OmpMarkdown.vue`: `shiki()` → the worker plugin in `plugins`; `WARM`, `QUIET_MS`, `streams`
  and their listeners deleted. Highlighting near the viewport stays (D3).
- `nuxt.config.ts`: `vite.worker.format: 'es'`. The worker imports themes and grammars
  dynamically, which Vite's default `iife` worker format can't split.
- The probe: `comark:post:shiki` is a wait now (`ASYNC_SPAN`); the worker's own time comes back
  as a `shiki:worker` measure, reported but not counted against any frame.
- CSP: the worker is a script from `'self'` (`worker-src` falls back to `script-src 'self'`).
  Nothing to add; P1 checks it in the built app.

### 3.4 What stays on the main thread

- Structured-cloning the code nodes both ways (strings and small arrays).
- Vue rendering the highlighted code when it lands (a span per token). That's DOM work and
  stays; if a trace shows it as a long frame, highlighting near the viewport already bounds it,
  and splitting the swap is a later step.

## 4. Decisions

- **D1. When the worker warms up.** Default: at launch, on its own thread. The alternative waits
  for the first code block, which then shows plain about a second longer the first time.
- **D2. When the worker fails.** Default: code stays plain and readable, one console error.
  The alternative falls back to highlighting on the main thread, which brings back the freezes
  this removes.
- **D3. Highlighting near the viewport.** Default: kept. It saves the worker's time and,
  more, the main thread's rendering of spans nobody sees.

## 5. Phases

Ends with typecheck, eslint, `bun test ./app ./test`, a look in the e2e harness (Minimal, Default,
Technical; light and dark) and the production build.

**P1 — Shiki in a worker.** §3.1–3.3 in one change.
- Test (`app/utils/shiki-worker.test.ts`): through a real worker under Bun, a tree with a fenced
  block, an inline `{lang=…}` code span and a fence in a list item comes back with the same nodes
  as `highlightCodeBlocks` in-thread; a source without code never posts; reused nodes are not
  sent; a worker error leaves the nodes plain.
- Harness: code highlighted after opening a session and in a streamed reply (a fence streaming,
  then closing), in all three presets, light and dark.
- Built app, `~trace` runs with a throwaway run first: `open@t40`, `open@t200`, `prose-200@t40`,
  `tools-200@t40`, `long-reply@t0`, `code-5000@t0`, plus `idle-cpu@t40`.
- Exit: no frame with `comark:post:shiki` as synchronous work; the longest frame of each run
  under 150 ms, the opening Vue frame aside; idle CPU unchanged; highlighted code looks the same.
- **Done 6 December 2026.**
  - `app/workers/shiki.ts` and `app/utils/shiki-worker.ts` as in §3; `OmpMarkdown.vue` lost the
    in-thread warm-up (`WARM`, `QUIET_MS`, the `streams` count and its listeners); the main thread
    loads no Shiki module at all (the harness page's resource list has none).
  - Tests (`shiki-worker.test.ts`): through a real worker under Bun, a source with inline
    `{lang}` code, a fence and a fence in a list item comes back with the same nodes as the
    in-thread plugin; no request for a source without code; reused nodes not sent; a failed
    highlight leaves the code plain. With `registerDefaultPlugins: false` comark doesn't parse
    `{lang}` attributes, so inline code isn't highlighted either way.
  - Harness: "Perf medium" opened with its code highlighted; a streamed TypeScript block plain
    while its fence was open, highlighted once it closed; the same block in Minimal, Default and
    Technical, light and dark.
  - Built app (`perf2-p1`, `open@t40` first after launch), longest frame before → after:

    | Run | Before | After | What the longest frame is now |
    |---|---|---|---|
    | `open@t40`, first after launch | 875 ms | 104 ms | Vue mounting (8,820 hooks) |
    | `open@t200` | 246 ms | 101 ms | Vue mounting |
    | `prose-200@t40` | 137–294 ms | 87 ms | the stream's first frames (as before Shiki's) |
    | `tools-200@t40` | 84–246 ms | 28 ms | — |
    | `long-reply@t0` | 135 ms | 36 ms | — |
    | `code-5000@t0` | 53–130 ms | 107 ms | p95 47 ms as before: the growing `pre`, not Shiki |

    `idle-cpu@t40` web CPU 2.7% (4.4%). While the first session opens, the web process uses more
    than one core (102%): the worker warming grammars on its own thread.

## 6. Risks

- **Vite 8 module workers in Nuxt 4:** dev and build both have to resolve `@comark/plugin-shiki`
  inside the worker. If the dev server won't, the worker imports Shiki directly.
- **Shiki's dual themes** come out as CSS variables on the spans; the worker produces the same
  strings, so the theme switch needs nothing new. Checked by the test's node equality.
- **No token cache across parses in the worker** (in-thread, the plugin cached tokens per node
  object, which a copy never matches). Sending only new nodes covers streaming; if `prose-1000`
  or a long streamed code block shows the worker falling behind, a cache keyed by language and
  code goes in the worker.
- **A first highlight still waits for the warm-up's sample in hand** (up to ~0.4 s for the first
  grammar). The code shows plain meanwhile; nothing freezes.
