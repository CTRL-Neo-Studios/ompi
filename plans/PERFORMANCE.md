# Performance: measurements and hot spots

Measured 2026-12-05 in the built-in browser (Chromium, `nuxt dev`, Vue dev build), against the e2e
host with an isolated omp store and `ollama/gemma4:latest`. Two synthetic sessions were generated
into the test store (`test/perf/gen-session.ts`): each turn is a user prompt, six tool calls (read,
bash, edit, grep) with 90–180-line outputs, thinking, and markdown with a code block and a table.

| Session | Entries | File | Items |
| --- | --- | --- | --- |
| Perf medium | 800 | 4 MB | 320 |
| Perf large | 4,000 | 21 MB | 1,600 |

Not measured: WebKit (WKWebView, what the Tauri app runs on), whose `backdrop-filter` and
large-layer costs are higher than Chromium's; and a production build (Vue's dev build costs
roughly 2–3× per render). Both would shift the numbers, not the ranking.

## Numbers

| What | Medium (40 turns) | Large (200 turns) | Empty session |
| --- | --- | --- | --- |
| Open the session, until the DOM settles | 3.0 s | 36 s | — |
| Longest freeze while opening | 1.65 s | 32.7 s | — |
| DOM nodes | 31k | 154k | ~300 |
| JS heap | 355 MB | 1.6 GB | — |
| Scroll, frame time p50 / p95 | 8 / 10 ms | 44 / 78 ms (every frame > 33 ms) | — |
| Typing, input → next frame p50 | 8 ms | 8 ms | — |
| **Streaming a reply: frame rate** | **7.8 fps** (p50 frame 126 ms) | page froze for minutes | **120 fps** |
| Streaming: main thread busy | 59–92 % | 100 % | 0 % |

- Parsing is not the cost: JSON + zod + `buildTree` + `buildItems` for the 4,000-entry file take
  ~30 ms (Bun). The 33 s freeze on opening is mounting and rendering.
- Streaming cost grows with the history on screen: the same reply streams at 120 fps in an empty
  session and 8 fps in a 40-turn one, about 57 ms of work per update. In the 200-turn session the
  page froze for several minutes after the reply had already finished on omp's side, working
  through queued frames (renderer at ~350 % CPU, 3 GB).
- Typing itself is cheap when nothing streams; it lags because streaming holds the main thread.
- Of the large session's 154k nodes, 107k are highlight spans in 720 code blocks; there are 12.5k
  buttons and 1,680 tooltip triggers (each message's hidden action row mounts its menus/tooltips).
- Hidden tabs stay mounted (`v-show`): with both perf tabs open the page held 185k nodes.
- Reloading reopens the last tab, so a large session costs its full open time at every start.
- Idle: ~8 % renderer CPU with the medium session open (the field's rAF loop).

## Hot spots, by impact

### 1. Every streamed token re-renders the whole transcript
- One IPC message, one `dispatch`, one `core.value =` per omp frame, no batching
  (`src-tauri/src/host.rs:566`, `useSession.ts:256`).
- `cloneLive` deep-copies the live message per frame (`session-state.ts:194`).
- `messages` (`SessionTab.vue:115`) rebuilds every group's `metadata` object per frame, since it
  reads `liveParts`; `approvals` (`SessionTab.vue:35`) is a new Map per frame and is passed to
  every MessageItem and TurnParts.
- `UChatMessages` forwards slots dynamically (`ChatMessages.vue:270`), so every message
  re-renders whenever `messages` changes; it also deep-watches all messages
  (`watchThrottled`, `ChatMessages.vue:94`) and runs a subtree MutationObserver that reads
  `scrollHeight` (`:206`).
- `agents`, `activeAgents`, `agentMail` read `core.value`, so they recompute per frame and fan out
  to the sidebar, the crew line, the composer and every AgentsBlock (`useSession.ts:301`).
- Markdown re-parses the whole live message per delta; shiki's token cache misses because nodes
  are new each parse (`@comark/vue` Markdown, plugin-shiki). Cheap on its own (empty session runs
  at 120 fps), but it scales with the live message's length.

### 2. Nothing is virtualized
- All items mount at once; each message mounts its action row (4–6 UTooltip, a UDropdownMenu,
  a `menu` computed) even while it's invisible (`MessageItem.vue:233`).
- `canRewind(i)` runs `rewindPlan` (slice + filter over all items) per item per render
  (`SessionTab.vue:300`), O(n²).
- No `content-visibility` on off-screen messages, so style and layout cover all 150k nodes.

### 3. Paint and compositing
- Six stacked `backdrop-filter` layers with masks over the scroll container, plus the composer's
  `blur(24px) saturate()` (`ProgressiveBlur.vue`, `Composer.vue:338`). All re-sample every scroll
  frame; likely worse in WebKit than measured here.
- `.view-in { will-change: opacity, filter }` stays on the transcript (`main.css:296`), promoting
  the whole transcript to one huge layer.
- The field's rAF loop never idles (`useField.ts:86`); each paint reads layout
  (`getBoundingClientRect`) and writes `--rim` on the composer.

### 4. Loading
- `get_entries` sends the whole history in one reply (up to 64 MiB) before anything shows.
- About nine sequential round trips on session start (`useSession.ts:491`).
- `session_tail` reads the file forwards rather than seeking from the end (`sessions.rs:260`);
  `session_list` reads every file's head and tail serially at startup (`sessions.rs:49`).
- Every `turn_end` rebuilds `buildTree`/`buildItems`, giving every item a new identity, and
  `syncEntries` builds a Set of all ids.
- `devtools: { enabled: true }` in `nuxt.config.ts` adds hooks in `tauri dev`.

## Reproduce
`cargo build --features e2e --bin ompi-e2e` in `src-tauri`, run it, start the `nuxt-dev` preview
(`.claude/launch.json`), open `http://localhost:3000/?e2e=ws://127.0.0.1:<port>/<token>`. Generate
sessions with `bun test/perf/gen-session.ts <turns> <sessions dir> <stamp> <workspace> <title>` (the title record is
padded to 255 bytes or omp refuses the file).

# Plan

Order follows measured impact. Each phase ends by re-running the benchmarks above and recording
the numbers in a results table here; a phase isn't done until its target holds.

## Targets

| What | Now | Target |
| --- | --- | --- |
| Streaming into 40 turns | 7.8 fps | ≥ 60 fps, no long task > 50 ms |
| Streaming into 200 turns | frozen for minutes | same as 40 turns |
| Open 200 turns: first content / settled | 36 s | < 0.5 s / < 2 s |
| DOM nodes, 200 turns | 154k | < 15k |
| Scroll p95, 200 turns | 78 ms | < 16 ms |
| Idle CPU | ~8 % | < 1 % |

## P0. Make measuring repeatable (small)
1. A dev-only probe inside the app (`app/utils/perf.ts`, on with `?perf` or a Settings toggle in
   dev): frame times, long tasks, node count, and per-frame reducer/render time, logged and shown
   in a small HUD. It runs in the Tauri window too, which gives WebKit numbers without Safari's
   WebDriver.
2. Let the e2e mode run in a production build behind an env flag, so dev-build overhead can be
   separated out.
3. `bun run perf:gen` wraps `test/perf/gen-session.ts`.

## P1. Streaming touches only the live turn (largest win)
1. **Batch frames.** Queue frames in `useSession` and apply them once per animation frame: run the
   reducer over the batch, assign `core` once. Effects still run in order. (Rust-side batching is
   optional afterwards; the count of IPC messages is not the measured cost.)
2. **Split settled from live.** `messages` in `SessionTab` must not read live state. Settled
   groups come from `items` alone and keep their identity between frames; the live turn renders as
   its own component after the list and is the only subscriber to `live`.
3. **Replace `UChatMessages`** with our own list (`session/Transcript.vue`). That removes the
   forced re-render of every message, the deep watch and the MutationObserver. Auto-scroll is
   reimplemented: stick to the end unless the user scrolled up, driven by a ResizeObserver on the
   live turn only.
4. **Approvals per row.** Stop passing a new Map to every item. Provide a lookup; each ToolCard
   reads its own call id, so only the affected row updates.
5. **Agents off the token path.** The reducer keeps `agents` identical when a frame doesn't touch
   them; `agents`, `activeAgents`, `agentMail` derive from that slice, not from `core`. Same check
   for anything else the sidebar reads.
6. **`cloneLive` shares structure:** copy only the message and part that changed.
7. **Live markdown:** re-parse at most once per frame, and cache highlighted code by
   (language, text) so finished blocks aren't re-tokenised.

Check: unit tests for identity (a text delta leaves `items`, settled groups and `agents`
referentially equal); the probe shows no settled MessageItem updates during a stream.

## P2. Render only what's near the viewport
1. **Window the transcript.** Mount the newest ~30 groups; extend upward in chunks when the user
   scrolls near the top (scroll position anchored), and on demand for jumps (Show in tree, rewind,
   search). Chosen over a full virtual list: heights vary widely and change while streaming, and
   the tail is what's read. `content-visibility: auto` with an intrinsic size on mounted groups
   keeps the rest cheap.
2. **Action rows on demand.** Mount a message's tooltips and menu on hover/focus, not always.
3. **Highlight when visible.** Code blocks render plain first and highlight when they enter the
   viewport.
4. **`canRewind` once.** Compute rewindable indices in one pass per `items` change.
5. **Hidden tabs.** Keep a background session's state, unmount its transcript; remount on show
   (cheap once windowed).
6. **Stable items across syncs.** `buildItems` reuses the previous Item for an unchanged entry, so
   `turn_end` doesn't re-render the history.

## P3. Paint
1. Progressive blur: from six `backdrop-filter` layers to one or two, or a masked gradient;
   decide from WebKit numbers (P0 probe in the Tauri window), keeping the look.
2. Drop `will-change` from the transcript once its entry animation ends.
3. Field: stop the loop when nothing changes (no pointer, no live turn), cache rects with a
   ResizeObserver, and don't write `--rim` when the value is unchanged.

## P4. Loading
1. Show the tail first: `session_tail` seeks from the end of the file and the transcript paints
   from it, while `get_entries` completes in the background and fills in.
2. Parallelise the start sequence (commands, subagent subscription and status alongside the
   bridge steps).
3. `session_list`: read files in parallel and cache by mtime and size.
4. `devtools` off unless asked for; bundle the icons used (`icon.clientBundle`).

## Order and risk
- P0 → P1 → P2 → P4.1 → P3 → rest of P4. P1 and P2 are the two that fix what was reported;
  P3 is ordered late because Chromium showed paint as the smaller cost, and moves up if the
  WebKit numbers from P0 say otherwise.
- Riskiest change: replacing `UChatMessages` (scroll-to-end, the scroll button, the live
  indicator) and windowing (anything that addresses a message by index or scrolls to it). Both
  get checked in the browser against: stick-to-end while streaming, scrolling up mid-stream, edit
  and rewind, Show in tree, approvals on an old call, an opened agent.
- Each phase is its own commit-sized change and leaves the app working.
