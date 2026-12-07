# Performance 2 — syntax highlighting off the main thread, prose without async wrappers — plan

Written 6 December 2026. Status: P1 and P2 done. It follows `PERFORMANCE.md` and the long-frame
trace taken after `QOL1-PATCH1.md` (`test/perf/results/trace-1`, `trace-2`).

## 1. What was asked

1. Find out what the long frames are (100–900 ms in the built app), and whether any of it can go to
   another thread.
2. Then: **step 1, Shiki in a worker**, written up as a plan first.
3. Then: **step 2, the prose map**: comark resolving prose components without Nuxt's async
   wrappers (§3.5).

Later steps, not in this plan: no collapsible or idle `ThinkingIndicator` per settled thought
(§2, second table). Lighter transcript icons: dropped at the user's word, 6 December 2026.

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

### 3.5 Step 2: prose components without Nuxt's async wrappers

**What happens now.** `@comark/vue`'s Nuxt module turns Nuxt UI's `prose` option on, which adds
Nuxt UI's `Prose*` components as *global* components. Nuxt registers a global component as
`defineAsyncComponent(() => import(chunk))` (seen in the built bundle). comark's renderer
(`MarkdownDocument`, `resolveComponent`) looks each Markdown element up by name: first in the
`components` prop, then `Prose<Tag>` among the app's components. ompi passes no `components`,
so every `p`, `li`, `td`, `pre`… renders as an `AsyncComponentWrapper` around its prose component.

- Opening a 40-turn session: 1,079 wrappers mounted of ~6,500 components (§2).
- Streaming: `prose-200@t40` updates wrappers 28,018 times in 20 s, `long-reply@t0` 46,880
  (`updates` in the reports); each wrapper update re-renders the component inside it too.
- An element whose prose chunk hasn't loaded yet renders after the chunk does (one more task).

**The change.** `OmpMarkdown.vue` imports the prose components it can meet from `#components`
(the components themselves, not the `Lazy…` ones) and passes them to both `<Markdown>`s as
`components`. comark finds them in the first place it looks, so there is no wrapper and no chunk
to wait for; the components, and so the look, are the same ones.

**The map**, keyed by what comark looks up (`Prose` + the tag in PascalCase, or the alert's `as`):

| Markdown | Component |
|---|---|
| paragraphs, links, bold, italic, inline code | `ProseP`, `ProseA`, `ProseStrong`, `ProseEm`, `ProseCode` |
| headings 1–4 (Nuxt UI has none for 5–6) | `ProseH1`…`ProseH4` |
| lists | `ProseUl`, `ProseOl`, `ProseLi` |
| code blocks | `ProsePre` (its `code` and Shiki's spans are never looked up: comark skips a `pre`'s children) |
| tables | `ProseTable`, `ProseThead`, `ProseTbody`, `ProseTr`, `ProseTh`, `ProseTd` |
| quotes, rules, images | `ProseBlockquote`, `ProseHr`, `ProseImg` |
| alerts (`> [!NOTE]`…) | none: they never render as alerts in ompi (below) |

Found while checking: comark's `alert` plugin only turns a quote into an alert when `[!NOTE]`
was parsed as a span, which takes comark's default plugins; ompi turns those off
(`registerDefaultPlugins: false`), so `> [!NOTE]` shows as a plain quote with the marker in it,
before this change as after. So the map has no `ProseNote`…`ProseCaution`.

The rest of Nuxt UI's prose set (tabs, steps, cards, code groups…) is for MDC components that
ompi's parser options never produce; they stay global and unused.

## 4. Decisions

- **D1. When the worker warms up.** Default: at launch, on its own thread. The alternative waits
  for the first code block, which then shows plain about a second longer the first time.
- **D2. When the worker fails.** Default: code stays plain and readable, one console error.
  The alternative falls back to highlighting on the main thread, which brings back the freezes
  this removes.
- **D3. Highlighting near the viewport.** Default: kept. It saves the worker's time and,
  more, the main thread's rendering of spans nobody sees.
- **D4. How far step 2 goes.** Default: the map above, so the same components render without
  the wrapper. The alternative turns Nuxt UI's prose off (`ui.prose: false`) and styles plain
  `p`/`li`/`td` with CSS: about 2,150 fewer components on a 40-turn open instead of 1,079, but the
  Markdown's look has to be rebuilt by hand. Worth it only if the trace after P2 still shows the
  prose components themselves.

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

**P2 — The prose map.** §3.5.
- Harness: a reply with every row of the map (headings, lists, a table, a quote, an alert, a code
  block with its copy button, a link, an image) looks the same before and after, in Minimal,
  Default and Technical, light and dark.
- Built app, `~trace` runs as in P1: `open@t40`, `open@t200`, `prose-200@t40`, `long-reply@t0`.
- Exit: no `AsyncComponentWrapper` mounted or updated in any of them; the opening Vue frame
  shorter than P1's (104 ms at `open@t40`), or the reason it isn't.
- **Done 6 December 2026.**
  - `OmpMarkdown.vue` imports the 22 components of the map from `#components` and passes them
    to both `<Markdown>`s as `components`.
  - Harness: a session written for it ("Markdown showcase": headings 1–4, a paragraph with a link,
    bold, italic and inline code, nested lists, a quote with alert markers, a table, a rule, an
    image and a code block), shot at the top, the table and the end in all six looks before and
    after. The same but for one pixel of scroll (Technical's field animates).
  - Built app (`perf2-p2` against `perf2-p1`):

    | Run | Wrappers mounted | Wrapper updates | All components mounted | Longest frame |
    |---|---|---|---|---|
    | `open@t40`, first after launch | 1,079 → 1 | — | 6,504 → 5,426 | 104 → 114 ms |
    | `open@t200` | 1,101 → 1 | — | 6,657 → 5,557 | 101 → 101 ms |
    | `prose-200@t40` | 1,835 → 0 | 28,018 → 0 | 4,748 → 2,915 | 87 → 84 ms |
    | `long-reply@t0` | 3,605 → 0 | 46,880 → 0 | 8,785 → 5,185 | 36 → 20 ms |

  - **The opening frame didn't get shorter.** Its Vue hooks fell 8,820 → 7,370, but the frame
    stayed at 100–115 ms, within one run's noise. A wrapper renders nothing of its own, so it was
    cheap; the time is in the components that make DOM. D4's alternative (prose off) would cut
    those, but the trace can't yet say how much of the frame they are: it counts components, not
    time per kind. That's the next measurement before more cutting.
  - One wrapper is still mounted when a session opens; which component it wraps isn't
    identified (one instance, not chased).

**After P2: where the opening frame goes** (6 December 2026, `test/perf/results/kinds-2`, `kinds-3`).
The trace now also times, inside each slow frame, every component's own `setup` and `render` by
kind (each kind's definition wrapped on its first instance, so the first of each is untimed) and
the DOM calls Vue's renderer makes (`createElement`, `insertBefore`, `setAttribute`, `className`
and the rest). WKWebView's clock steps in whole milliseconds (`clockStep` 1), so a single call
reads 0 or 1 ms; summed over thousands of calls the totals still estimate the time, roughly.

| `open@t40` opening frame, 125 ms traced (~104 ms untraced) | ms |
|---|---|
| script, first to last known work | 92 |
| components' own setup and render, all kinds | 27 |
| DOM calls (27,971 of them) | 3 |
| synchronous spans (entries parsed 5, comark ~2) | 7 |
| **the rest: Vue's own work per component** (instances, props, effects, patching) plus the trace's own hooks (~20 ms) | **~55** |

- Building the DOM is cheap; the components' own code is about a quarter. Most of the frame is
  Vue's fixed cost per component instance, about 3,800 of them in that frame: roughly 10 µs each.
  So the number of components is what to cut, not DOM nodes.
- The largest own costs: `MessageItem` render 7 ms (88), `NuxtIcon` + `NuxtIconCss` 5 ms (571
  each), `ThoughtFold` setup 3 ms (77), `ProsePre` 3 ms (33). Prose rows (`ProseTd`, `ProseLi`)
  are about 1 ms each kind: turning prose off (D4) would mostly save their instance cost.
- Where the instances are (whole run, 5,426): `UIcon` → `NuxtIcon` → `NuxtIconCss` 2,373 (three
  per icon), Reka's `Primitive`/`PrimitiveSlot`/`Presence` 649, the four `Collapsible*` parts and
  `ThinkingIndicator` 107 each (one set per settled thought), prose rows ~500.
- So the next steps, largest first: icons as one element each (−1,582 instances at `open@t40`;
  dropped, see §1),
  a settled thought without a collapsible or an idle indicator (−535: four collapsible parts and
  the indicator per thought, more with the Reka primitives under them), then prose (D4).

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
- **A tag missing from the map** isn't a bug anyone sees: it renders through the wrapper as
  today. The exit's wrapper count of zero is what catches one.
