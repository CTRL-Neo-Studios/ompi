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

### 5. Read in the code, not measured yet
Each gets a kill-switch in M2, so its cost is a number before anyone fixes it.
- **The field repaints under the glass.** The canvas redraws at 24 fps (10 fps at rest in
  Technical) beneath the composer's `backdrop-filter` and the six ProgressiveBlur layers, so all
  seven filters re-sample on every field frame, streaming or not (`useField.ts` `paint`,
  `SessionTab.vue` island, `Composer.vue` style).
- **`--rim` restyles the island 24 times a second.** Custom properties inherit, so writing it on
  `.island` invalidates style for the request slot, the composer and its controls every tick.
- **The field forces layout.** Each tick runs `querySelectorAll('.island')`, `offsetParent` and
  3–5 `getBoundingClientRect`. While a reply streams, each tick follows a DOM write, so layout
  runs synchronously over the whole transcript.
- **The composer re-renders per token.** Its `agent` reads `session.agents`, a new array every
  frame (`Composer.vue:46`); RequestSlot rebuilds two call maps from `live`
  (`RequestSlot.vue:57`); the sidebar's `projects` reads `activeAgents` through `tabs.statusOf`.
  This is the likeliest reason typing lags while a reply streams.
- **Hidden tabs keep rendering.** A background session that streams re-renders its whole
  `v-show`n transcript.
- **Per-word fade.** The `fade` effect wraps streamed words in animated spans
  (`OmpMarkdown.vue`): extra nodes and compositing exactly while streaming.
- **Live markdown is quadratic.** The whole live message re-parses per delta, so a long reply
  costs more per token the longer it gets.
- **`cloneLive` copies every part and tool call of the turn per frame** (`session-state.ts`).
- **`tool_execution_update` replaces the whole partial result** (`live.ts`). If omp sends it
  cumulatively, a long-running command's output crosses IPC quadratically. Check on a recording.
- **`v-fade-edges`** observes `childList, subtree` on the sidebar and the details panel and reads
  layout per mutation burst (`fade-edges.client.ts`).
- **Images** travel as base64 in entries, in props and in `src`.

## Reproduce
- **WKWebView (the numbers that count):** `bun run perf:run --build prod --label <name>` builds a
  debug `.app` with the production frontend, runs it against an isolated omp store
  (`$TMPDIR/ompi-perf`) and app identifier (`dev.ompi.perf`), and writes one JSON per run to
  `test/perf/results/<name>/`. `--suite quick|full|paint`, or `--runs` with specs
  `workload@tN[#preset][+switch…]` (e.g. `prose-200@t40,idle-cpu@t200#technical,type@t200+chat`).
  CPU per run comes from cumulative CPU time of the app, WebKit and omp processes over the run's
  wall-clock window. The app is brought to the front at launch; `--background` puts Finder in
  front instead. `idle-cpu` stops the probe's own frame loop for its 30 s and reports what still
  requests frames or animates; `idle-cpu-blur` does the same with nothing focused. The probe is
  `app/utils/perf/probe.ts`; the runs and their names are in `test/perf/run.ts`.
- **Interactions and the app** (in `full`): `tabs-8` opens seven more 40-turn sessions beside the
  first and, once they settle, streams prose-200 into the two newest hidden ones while typing in
  front, then switches views ten times (`switch`). `paste-50k` pastes 50,000 characters five
  times (`paste`, the frames of the 2 s after, `clear`). `slash-menu` types `/` and two letters,
  arrows through the menu and presses Esc (`key`; `escCloses` says whether Esc closed it).
  `overlays` opens and closes the palette, the model picker and the usage dialog five times each
  (trigger → the frame that shows it; closing → the frame it starts to leave, and → the frame
  without it, exit animation included; the longest frame of each phase). `resize` jumps the
  window between 900×700, 1600×1000 and 1280×820 every 300 ms for half the run (across the
  layout breakpoints; also the time to the window's `resize` event), then drags the width
  between 1288 and 1528 in 8 px steps, one per frame (`perf_resize`). `startup-5000` gets a launch and
  an omp store of its own with 5,000 small sessions in one workspace
  (`$TMPDIR/ompi-perf/startup-5000`): first rows in the sidebar and the DOM quiet, both since the
  page started (`registered: true` on the first run, when the probe had to add the workspace and
  counts from there), `session_list` as a span, then one "Show more" and a scroll through the rows.
  `home-60` (QoL1 P2) gets a launch and a store of its own too: 60 project folders of 20 sessions
  each spread over twelve weeks (`$TMPDIR/ompi-perf/home-60`); it adds the folders, opens
  Settings and Home twice each (longest frame of each opening), filters Home's projects as typed,
  and counts the sidebar's projects with and without a session open in the oldest project.
  `artifact-pages` (a safety check more than a measure, plans/ARTIFACTS.md A3) loads
  `test/perf/pages/` from the fixture session's artifact folder into sandboxed frames and keeps
  what each reports; the runner fails the run if the hostile page's guessed-key `perf_report`
  ever wrote its file. `artifact-open` opens a page and a document from that folder on the
  stage twice each (time until it shows, longest frame opening and closing), then types with
  the page open. `artifact-stream` opens the stage on an artifact and streams a 2,000-line
  `write` into it as tool-call deltas. A run's own measures are under `detail` in its JSON and
  in the table's notes column.
- **Soak:** `--suite soak [--soak-minutes N]` (default 30) streams prose-200 for 20 s and idles
  10 s, over and over, into 40 turns. The report has frame p95, the longest frame and DOM nodes per
  cycle; the runner adds WebContent RSS over the run (start, end, peak, growth per minute).
- **Chromium:** `bun run e2e`, open the printed URL with `&perf` (or `&perf=hud`), then
  `__ompiPerf.run({...})` or `__ompiPerf.stream('prose-200', 10)` and `__ompiPerf.report()`.

## Results, M0 + P1 (2026-12-05)
WKWebView, production frontend, 1280×820, 60 Hz. Baseline is HEAD `7691156` with only the probe
added; P1 is batching, structural sharing, `Transcript`/`LiveTurn` and block-split live markdown.

| Run | Baseline | P1 |
| --- | --- | --- |
| Stream prose-200 into an empty session | 4.8 fps, longest frame 12 s | 56 fps |
| Stream into 40 turns | 0 fps (one 58 s frame) | 59.8 fps, p95 21 ms, longest 46 ms |
| Stream into 200 turns | 0 fps (one 340 s frame) | 14.7 fps, p95 89 ms |
| Type while streaming into 40 turns, key → paint p95 | 125 s | 30 ms |
| Type at 40 turns, p95 | 107 ms | 19 ms |
| Type at 200 turns, p95 | 34 ms | 28 ms |
| Scroll 200 turns | 56.6 fps | 27.5–52 fps (noisy, see below) |
| Open 200 turns: first content / settled | 21.7 s / 32 s | 23 s / 34 s |
| WebContent RSS, peak over the run set | 10.7 GB | 6.6 GB |

- A text delta no longer re-renders settled messages: over a 20 s stream into 40 turns,
  `MessageItem` updates went from 821,120 to 0. `reduce` + `flush` cost under 1 ms per frame.
- 200 turns still streams at 15 fps: every frame lays out the 153k-node transcript. Opening it is
  unchanged at ~33 s. Both are P2.
- Paint, by kill-switch: no switch moves streaming or typing at 40 turns (all at the display rate),
  and the Technical and Minimal presets match Default. Scrolling 200 turns: only `field` (58 fps)
  and `chat` (60 fps) clearly help; the other runs spread from 33 to 52 fps with nothing changed in
  between, so scroll numbers need repeats before they rank anything.
- Chromium (dev) ranks paint differently: streaming into 40 turns runs at 2.7 fps, 15 with the
  field off, 30 with the field and the `.view-in` layer off, 97 with all paint switches off. The
  field's per-tick layout reads after each patch are the cost there; WKWebView doesn't show it.
- Not settled: `open@t40` once failed to settle within 180 s (the probe's quiet check), and the
  open runs' frame stats include the probe's own wait.

## Results, P2 + field (2026-12-05)
Same setup. P2 is the windowed transcript (newest 30 blocks, more mounted on the way up, the view
anchored on the first step in view), action rows mounted on hover, code highlighted near the
viewport, stable items and groups across syncs, one-pass `rewindable`, and hidden tabs unmounting
their transcript. The field reads layout only when its geometry changed, writes `--rim` only when
it changed, and idles at 10 fps.

| Run | P1 | P2 |
| --- | --- | --- |
| Open 40 turns: first content / settled | 1.4 s / 3.2 s | 0.48 s / 0.58 s |
| Open 200 turns | 23 s / 34 s | 0.96 s / 1.0 s |
| Open 1,000 turns | not measured | 1.0 s / 1.1 s |
| Stream into 40 turns | 59.8 fps | 56.8 fps (one 843 ms frame at the stream's start) |
| Stream into 200 turns | 14.7 fps, p95 89 ms | 60 fps, p95 19 ms |
| Stream into 1,000 turns | not measured | 59.8 fps, p95 19 ms |
| Type at 200 turns, key → paint p95 | 28 ms | 18 ms |
| Type while streaming into 200 turns, p95 | not measured | 22 ms |
| Scroll 200 turns | 27.5–52 fps | 60 fps, p95 19 ms |
| Switch tabs, click → painted p95 | not measured | 150 ms |
| DOM nodes, 200 turns | 153k | 4.9k (10k while streaming) |
| WebContent RSS, peak over the run set | 6.6 GB | 1.3 GB |

- Opening is now flat in the session's length: the ~1 s at 200 and 1,000 turns is omp starting
  and `get_entries`, not rendering.
- `content-visibility` was tried and dropped: until a block first rendered, its placeholder
  height was a guess (off by a third of a reply in the fixture), and the view jumped by the
  difference when it rendered. With the window, it had nothing left to save.
- Checked in the browser (e2e, real omp): open at the end; scroll from end to top through all
  403 blocks without the view moving; stick to the end while streaming, let go on scrolling up,
  the scroll-to-end button; a new prompt below the header with the Thinking line; tooltips and
  the More menu on first click; rewind marker, dimming and confirm; Show in the chat from the
  tree for turn 3; tab switching back to the same step (1 px) or the end; an approval on a call
  after a reload; edit and resend making a 2/2 branch; an opened agent and Esc back; Technical.
- Left: tab switching at 150 ms (target < 100 ms), and the first content at ~1 s (P4).

## Results, P4 + tab switching (2026-12-06)
Opening a resumed session shows the newest 400 entries read from its file (`session_tail` now
seeks from the end) while omp starts; `get_entries` replaces them when it lands. The start steps
after `attach` run in parallel, and actions sent while starting wait for it. A hidden tab keeps its
transcript mounted (`display: none`) and puts the view back where it was when shown.
`session_list` caches by length and mtime and reads changed files on up to 8 threads. Nuxt
DevTools are off unless `NUXT_DEVTOOLS=1`.

| Run | P2 | P4 |
| --- | --- | --- |
| Open 40 turns: first content / settled | 0.48 s / 0.58 s | 0.15 s / 0.41 s |
| Open 200 turns | 0.96 s / 1.0 s | 0.14 s / 0.92 s |
| Open 1,000 turns | 1.0 s / 1.1 s | 0.15 s / 1.6 s |
| Switch tabs, click → painted p95 | 150 ms | 67 ms |
| `session_list`, 500 sessions (Rust, release) | 25–28 ms each call | 11 ms first, 1.5 ms after |

- First content no longer depends on omp: the file's tail is on screen before the process is up.
  "Settled" is the full history from omp; at 200 turns that is still one 21 MB `get_entries`
  reply (630 ms `entries:ipc`), and past 64 MiB the counted tail read. Open 1,000 turns settles
  later than before (1.6 s vs 1.1 s) with the start steps now competing; nothing is waiting on it.
- Tab switching was the transcript remounting (P2.6): keeping it mounted removed that. What is
  left is the shown pane's layout after `display: none` (about 45 ms with `content-visibility:
  hidden` instead, in Chromium); not worth replacing the pane cross-fade for.
- Checked in the browser: a fresh 200-turn session showed its tail at 89 ms and the full history
  at 481 ms, held at the end throughout; switching away from and back to a scrolled-up tab
  returns to the same step.

## Results, paged history + idle CPU (2026-12-06)
omp's `get_entries` has no paging (only `{since}`, checked in 19.4.5), so the history now comes
from the session file: `session_page` returns complete entry lines read backwards from a byte
offset (raw, not parsed in Rust). The newest 512 KiB shows first, `get_entries {since}` adds what
the file doesn't have yet and the real leaf, and older 4 MiB pages are prepended one per frame
until the start of the file or 64 MiB. A full `get_entries` is only the fallback.

| Run | P4 | Paged |
| --- | --- | --- |
| Open 40 turns: first content / settled | 0.15 s / 0.41 s | 0.09 s / 0.40 s |
| Open 200 turns | 0.14 s / 0.92 s | 0.04 s / 0.41 s |
| Open 1,000 turns | 0.15 s / 1.6 s | 0.03 s / 1.3 s |
| `session_page`, one 4 MiB page (Rust, release) | — | 2.2 ms; a 103 MB file walks in 53 ms |

- Whole history at 200 turns: 5 pages, 226 ms of IPC in all, spread over frames, against one
  630 ms `get_entries` reply before. Streaming at 200 turns is unchanged (57 fps).
- Each page re-renders the mounted groups once (their `start` index shifts; 137 `MessageGroup`
  updates at 200 turns, 471 at 1,000); their messages don't re-render.
- Checked in the browser: a fresh 200-turn session held the end while pages arrived, and
  scrolling from the end to turn 0 through all 400 groups moved the view by 0 px.

Idle CPU, one 200-turn session open and nothing happening, % of one core:

| State | app | WebKit content | WebKit GPU | omp | Total |
| --- | --- | --- | --- | --- | --- |
| Default, window in front | 3.6 | 5.6 | 6.1 | 0.7 | 16 |
| Technical, in front | 3.6 | 8.2 | 4.9 | 0.7 | 17.4 |
| Minimal, in front | 1.4 | 1.4 | 1.0 | 0.7 | 4.5 |
| Empty session, Default, in front | 3.3 | 5.1 | 6.1 | 0.6 | 15.1 |
| Default, another app in front | 0.1 | 0.1 | 0 | 0.6 | 0.8 |
| Technical, another app in front | 0 | 0.4 | 0 | 0.7 | 1.1 |

- In the background the app is at rest (under 1 % with omp). In front it isn't: the field's
  drift at 10 fps costs about 11 points of the 16 in Default and Technical (Minimal has no
  field).

### Drift stopped at rest, and what is left (2026-12-06)
The drift now stops 5 s after the last pointer, key, wheel or scroll input and comes back on the
next one; streaming and its fade-out always move it. Throttled frames wait on a timer, not a
chain of animation frames (that woke the webview 60 times a second to draw 10).

| In front, at rest | Before | After | With nothing focused |
| --- | --- | --- | --- |
| Default | 16 | 6.4 | 3.1 |
| Technical | 17.4 | 5.4 | — |
| Minimal | 4.5 | 4.9 | 1.5 |

- The ~4 % in Minimal is the composer's caret: the composer has focus, and its blink is a paint
  in the WebKit content, GPU and app processes about twice a second (about 3 points; blurring it
  takes app and GPU to 0). The rest is WebKit at rest (0.9) and omp's own process (0.6–0.8),
  which ompi doesn't control. No animation runs and nothing else asks for frames in Minimal
  (`idle-cpu` reports both).
- Default and Technical still wake the field about once a second at rest (35 frame requests in
  30 s, all from the field's own timer path), about 1 point. Its trigger isn't identified: it
  doesn't happen in Chromium.
- Streaming at 200 turns is unchanged (56.7 fps).

## Results, full suite (2026-12-06)
`--suite full`, WKWebView, production frontend, 21 runs (`test/perf/results/full-1/`). CPU is % of
one core for app / WebKit content / WebKit GPU / omp over the workload.

| Run | fps | p95 frame | Longest | Other | CPU |
| --- | --- | --- | --- | --- | --- |
| prose-50 into 40 turns | 60 | 18 ms | 23 ms | | 9 / 32 / 20 / 0 |
| prose-200 into 0 / 40 / 200 / 1,000 turns | 57 / 60 / 60 / 59 | 18–19 ms | 536 / 27 / 24 / 365 ms | | 15 / 51 / 28 / 0 |
| prose-1000 into 40 turns | 57 | 22 ms | 267 ms | | 25 / 90 / 33 / 1 |
| long-reply (100k chars, 40 fences) | 60 | 18 ms | 73 ms | | 20 / 49 / 32 / 0 |
| **code-5000 (one 5,000-line block)** | **1.4** | **2,458 ms** | **2,778 ms** | 93k DOM nodes | 1 / 101 / 1 / 0 |
| table-200 | 56 | 23 ms | 89 ms | | 9 / 79 / 18 / 0 |
| thinking into 40 turns | 60 | 18 ms | 27 ms | | 6 / 45 / 12 / 0 |
| tools-200 (200 calls in one turn) | 60 | 19 ms | 28 ms | | 5 / 20 / 21 / 1 |
| bash-1mb (output grows to 1 MB) | 60 | 19 ms | 25 ms | | 4 / 15 / 14 / 1 |
| agents-8 / agents-32 | 60 / 60 | 19 ms | 19 ms | | 3 / 26–34 / 15–19 / 0 |
| type at 200 turns | 60 | 18 ms | 25 ms | key p95 17 ms | 4 / 12 / 7 / 1 |
| type while streaming into 40 turns | 60 | 18 ms | 26 ms | key p95 21 ms | 11 / 51 / 24 / 0 |
| scroll 200 turns | 60 | 18 ms | 34 ms | | 4 / 17 / 9 / 1 |
| open 40 / 200 / 1,000 turns: first content / settled | | | | 87 / 490, 36 / 411, 34 / 1,349 ms | |

- Everything holds the display rate except **code-5000**: 1.4 fps, frames growing from 2.1 to
  2.8 s as the block grows. `reduce` and `flush` are 3 ms and 17 ms over the whole run; the cost
  is the open code block in the streaming tail being
  parsed, highlighted and rebuilt in full on every delta (93k nodes by the end). Closed blocks
  don't re-parse (P1.8), so only a block that stays open this long shows it. A fix: render the
  open fence as plain text while it streams (append-only), highlight it once it closes.
- table-200 holds 56 fps but re-renders every row of the open table per delta (981k `ProseTd`
  updates); the same open-block cost, smaller.
- Peak WebKit content memory over the run set: 3.1 GB, with code-5000 in it.
- Not in the suite yet (M1 list): 5,000 session files at start, 8 open sessions with two
  streaming in the background, pasting 50k characters, the `/` menu, the palette, model picker
  and usage dialog, window resize, and the 30-minute soak.

## Results, full suite with the new workloads (2026-12-06)
`test/perf/results/full-2/`. An open fence now streams as plain text inside the same `pre`
(comark renders the block once per opening line; deltas only change its text, in 64-line
pieces) and highlights when it closes. Shiki is warmed once after launch.

| Run | fps | p95 frame | Longest | Measures |
| --- | --- | --- | --- | --- |
| code-5000 | 1.4 → 40 | 2,458 → 48 ms | 2,778 → 130 ms | 195 DOM nodes (93k before) |
| tabs-8 (8 sessions, 2 streaming behind, typing in front) | 56.6 | 19 ms | 116 ms | key p95 18 ms, switch p95 115 ms, 8 opened in 2.9 s |
| paste-50k | 59.9 | 19 ms | 65 ms | paste → frame p95 14 ms |
| slash-menu | 60 | 19 ms | 31 ms | key p95 16 ms; Esc doesn't close the menu |
| overlays | 55.4 | 19 ms | 158 ms | open / gone p95: palette 155 / 274, model picker 103 / 171, usage 79 / 297 ms (see below) |
| resize (41 jumps in 15 s) | 51.3 | 59 ms | 92 ms | (see below) |
| **startup-5000** | | | **15.7 s** | first rows 482 ms; **"Show more" with 5,000 rows 14.8 s, collapsing it 15.7 s** (30k nodes) |
| soak, 2 min (in `--suite soak`) | 59.9 | 19 ms | 92 ms | DOM 4,950 → 4,950; WebContent RSS +11 MB/min (too short to call) |

Everything else in the suite matches the first run, except:
- **Shiki's warm-up is one ~0.9 s task about 2 s after launch.** WebKit has no
  `requestIdleCallback`, so it runs on a timer; in this run it landed in the first workload
  (`open@t40`, one 943 ms frame). Before, the same cost came with the first code block streamed
  (536 ms in run 1, ~1 s once the streaming path parsed per block).
- **prose-1000** (1,000 deltas a second) dropped from 57 to 51 fps, with 712 / 436 / 341 ms
  frames (267 / 211 / 170 ms in run 1). Not traced; the likely cause is the full parse of the
  tail each time a fence closes, which at that rate happens more often.
- code-5000 still costs ~48 ms frames: laying out the growing `pre`, not the text update
  (splitting the text into pieces didn't change it).
- The sidebar's "Show more" mounts every row with its tooltip and menu (5,028 `Teleport`s): the
  one interaction measured here that freezes the app.

### Fixes after run 2 (`test/perf/results/fix-3/`)
- **Sidebar:** "Show more" adds 100 sessions at a time, and each row's "…" menu and copies
  tooltip mount when the row is first hovered or focused. startup-5000: expand 14.8 s → 23 ms
  (100 rows), collapse 15.7 s → 17 ms, 807 DOM nodes expanded.
- **Shiki warm-up** waits until the app is idle: no input, nothing streaming and no late timer
  for 2 s. `open@t40` as the first run: longest frame 943 → 126 ms; the warm-up landed in the
  following `idle@t40` (920 ms, then 248 and 198 ms for the next languages); `long-reply@t0`
  after it: longest 135 ms.
- **Esc closes the `/` menu** (slash-menu `escCloses true`); editing the text reopens it.

### Overlays and resize, taken apart (`ov-1`…`ov-5`, `pal-1`…`pal-13`)
The two rows above measured something else than they seemed to.
- **The first run after launch is slow, whatever it is.** The same overlays run measures twice as
  slow first as in any later run of the same launch (palette p50 63–76 vs 31–35 ms), with or
  without an `idle` run before it, the preset or a kill-switch; not yet pinned down. Comparisons
  in this file whose baseline was the first run overstate the switches: the blur's "25–30 ms"
  (`ov-1`) was this, and so may be some of the `ov-2`/`ov-3` resize numbers below. Put a
  throwaway run first when comparing.
- **Overlays close at once.** Close → the frame the dialog starts to leave: palette 20 ms, model
  picker 12, usage 15 (p95); no frame over 34 ms while closing. The rest of the 160–290 ms is the
  exit animation (Nuxt UI's modal overlay fades out over 200 ms, the popover 100 ms).
- **Opening the palette: 77 → 36 ms p95** in a warm run (106 → ~80 in the first). Two causes,
  fixed: Reka puts `pointer-events: none` on the body under any modal, an inherited change that
  restyles the whole window (~55 ms to open, ~25 to close in WebKit); while a dialog's scrim is
  up, the body keeps `auto` (`main.css`), since the scrim already covers the page and takes the
  outside clicks. And the command, skill and extension groups (half the rows, ~1.5 ms each to
  mount) show only once there is a query. The scrim's blur costs nothing measurable (warm runs
  with and without: 31 ms p50 both). The model picker's 55 ms is its own mount (`modelMounted`).
- **A dragged window edge holds 60 fps** (drag p95 19 ms at 40 turns, the transcript reflowing
  every frame). The 59 ms p95 came from the workload: every step jumped across layout
  breakpoints, and each jump costs one 70–90 ms frame at 40 turns (18–35 ms empty), most of it
  before the `resize` event fires (WebKit restyles, lays out and paints the new size; 65 ms at
  40 turns vs 16 ms empty). Not JS: observer callbacks total 21 ms over the run (now timed as
  `observer:*` spans), no Vue updates. `content-visibility: auto` on messages cut a jump to
  ~67 ms and `text-wrap: pretty` off to ~74, both against a first-run baseline; neither ships.

# Plan

Next, from the results: the model picker's mount (55 ms), the first-run slowness after launch,
the field's once-a-second wake at rest, and a 30-minute soak (`--suite soak`). A breakpoint jump
on resize stays one ~85 ms frame.
P3's glass and word fade showed no cost in WKWebView; they stay parked unless a run says so.

Two stages. **Measure** (M0–M3) turns the lists above into numbers on the engine the app ships
on. **Fix** (P1–P5) runs in the order those numbers give; until M3 is in, Chromium's ranking
above is the working order. P1 can start alongside M0–M2: its cost is already measured.

## Decisions

- **No Pinia and no Pinia Colada for this.** State already lives in module singletons
  (`useTabs`, `createSession`) over a pure, tested reducer. A Pinia store is the same Vue refs
  behind `defineStore`: a write invalidates the same readers. The fan-out in §1 comes from
  derived values that get a new identity every frame (`approvals`, `messages`, `agents`), which
  a store doesn't change and P1 does. Colada caches request/response data (dedupe,
  stale-while-revalidate, invalidation); the hot path here is pushed frames. Its candidates are
  all cold: `session_list`, `omp_models`, `omp_usage`, `mcp_servers`, and `get_state`, which
  `refreshState` already merges by hand. Revisit Colada when hub and collab add remote resources
  that need cache invalidation; revisit Pinia for devtools or plugins, not for speed.
- **The render contract.** A text delta re-renders the live turn and nothing else. A tool update
  re-renders its own row. Settled messages, the composer, the header and both sidebars don't
  update while a reply streams unless their own data changed. Every P1 item serves this; the
  probe's update counts and the identity tests enforce it.
- **Judged on WKWebView, production build.** Chromium and dev numbers are for attribution only.

## Targets

| What | Now (Chromium, dev) | Target (WKWebView, production) |
| --- | --- | --- |
| Streaming into 40 turns | 7.8 fps | display rate, no frame > 33 ms |
| Streaming into 200 turns | frozen for minutes | same as 40 turns |
| Main-thread work per streamed frame, p95 | ~57 ms | ≤ 8 ms |
| Settled MessageItem and Composer updates during a stream | all, every frame | 0 |
| Typing while streaming into 200 turns, key → paint p95 | not measured | ≤ 16 ms |
| Open 200 turns: first content / settled | 36 s | < 0.5 s / < 2 s |
| DOM nodes, 200 turns | 154k | < 15k |
| JS heap, 200 turns | 1.6 GB | < 300 MB |
| Scroll p95, 200 turns | 78 ms | < 16 ms |
| Switch tabs, click → painted | not measured | < 100 ms |
| Idle CPU | ~8 % | < 1 % |

## M0. The probe (small)
`app/utils/perf.ts`, on with `?perf`, in dev, in e2e and in the Tauri debug window.
1. **Frame times** from rAF deltas: p50, p95, p99, share over 16.7 / 33 / 50 ms, longest. This is
   the one measure both engines have; `longtask` and long-animation-frame entries are added
   where the engine has them.
2. **Input latency:** `keydown` on the composer to the frame after it.
3. **Spans** (User Timing): `reduce`, `flush` (assigning `core` to `nextTick`), `entries:ipc`,
   `entries:parse`, `items:build`, `open:first-content`, `open:settled`.
4. **Update counts per component name** (a global `updated` hook, only with `?perf`). "What
   re-rendered during this stream" becomes a table instead of a profile to read.
5. **Counters:** frames and bytes in per second, DOM nodes, heap where exposed.
6. `__ompiPerf.report()` returns JSON. One file per run in `test/perf/results/`, named by
   engine, build, preset and workload; summary rows go into this document.
7. **Rust:** frames, bytes and time under the `procs` lock per second at `debug` level; CPU and
   RSS of the webview, the host and omp sampled with `ps` by the run script.
8. e2e mode runs against a production build behind an env flag. `bun run perf:gen` wraps
   `test/perf/gen-session.ts`.

## M1. Workloads, the same every run
- **Histories** (`gen-session.ts`): 0, 40, 200 and 1,000 turns; one file over 64 MiB (the tail
  path); one with ten 2 MB images; one with 30 branches and labels.
- **Streams** without a model: `__ompiPerf.stream(shape)` (dev only) feeds synthetic frames into
  the session's own `enqueue`, so the reducer and the render run exactly as with omp.
  - Prose at 50, 200 and 1,000 frames/s for 60 s.
  - One 100k-character reply with 40 fenced blocks; one 5,000-line code block; a 200-row table.
  - Thinking only. 200 tool calls in one turn. One bash call whose partial output grows to 1 MB.
  - 1, 8 and 32 agents at 10 progress frames/s each.
  - Injection skips IPC, so one run per engine uses real omp (Ollama), and a recorded turn
    (`test/recordings/`) is replayed through the host for bytes and messages per second.
- **Interactions**, scripted in the probe: type 200 characters at 12 per second; paste 50k
  characters; open the `/` menu; scroll end to end; switch tabs ten times; toggle each sidebar;
  resize the window; open the palette, the model picker and the usage dialog. Each one idle and
  again during prose-200.
- **App:** cold start with 50, 500 and 5,000 session files. 1, 4 and 8 open sessions, two
  streaming in the background while typing in the front one. A 30-minute stream loop, comparing
  heap, node and listener counts at the start and the end.

## M2. Kill-switches
`?perf=off:<name>` turns one suspect off: `blur` (every `backdrop-filter`), `field` (the canvas
loop), `rim` (the `--rim` write), `fade` (word fade), `hl` (shiki), `acts` (message action
rows), `layer` (`will-change` on the transcript), `chat` (history hidden with
`content-visibility: hidden`). Run prose-200 into 40 turns, typing, and scroll-200 with each
off, one at a time, in WKWebView. The frames gained are that item's cost. This is how paint
gets attributed: Web Inspector shows that compositing is slow, not which layer.

## M3. Baseline

| | dev | production |
| --- | --- | --- |
| Chromium (e2e) | measured above | M3 |
| WKWebView (Tauri window) | M3 | M3, the numbers the targets use |

- First row: an empty session streaming in WKWebView. That is the ceiling; check whether rAF is
  capped at 60 Hz there.
- Paint workloads (typing, scroll, stream into 40) also per preset (Default, Technical, Minimal)
  and theme, at 1280×820 and full screen on a Retina display. Minimal has no field, so the gap
  to Default is the field's and the glass's cost.
- Once, in Web Inspector on the debug window: Timelines for stream-into-40 and scroll-200
  (script, layout, paint, composite per frame), and Layers (count, memory, reason).
- **Exit:** the results table, and §1–§5 re-ranked by share of frame time in WKWebView
  production. Anything under 5 % there drops off the plan.

## P1. Streaming touches only the live turn (largest win)
1. **Batch frames.** Queue frames in `useSession` and apply them once per animation frame: run
   the reducer over the batch, assign `core` once. Effects still run in order, after the batch
   they belong to. rAF stops in a hidden window, so a 50 ms timer flushes too; without it the
   queue grows without bound.
2. **Split settled from live.** `messages` in `SessionTab` must not read live state. Settled
   groups come from `items` alone and keep their identity between frames; the live turn renders
   as its own component after the list and is the only subscriber to `live`.
3. **Replace `UChatMessages`** with our own list (`session/Transcript.vue`). That removes the
   forced re-render of every message, the deep watch and the MutationObserver. Auto-scroll is
   reimplemented: stick to the end unless the user scrolled up, driven by a ResizeObserver on
   the live turn only.
4. **Approvals per row.** Stop passing a new Map to every item. Provide a lookup; each ToolCard
   reads its own call id, so only the affected row updates.
5. **Agents off the token path.** The reducer keeps `agents` identical when a frame doesn't
   touch them; `agents`, `activeAgents` and `agentMail` derive from that slice, not from `core`.
6. **Composer, RequestSlot and sidebar off the token path.** The composer looks up its one open
   agent, RequestSlot reads tool calls only while a dialog is open, `statusOf` reads a count.
7. **`cloneLive` shares structure:** copy only the message and the part that changed.
8. **Live markdown in blocks.** Split the live text at the last blank line outside a fence.
   Closed blocks are memoised and never re-parse; only the open one does, so the cost per token
   stops growing with the reply. Highlighted code is cached by (language, text).
9. **Coalescing in Rust**, only if M3 shows IPC messages costing main-thread time in WKWebView:
   one Channel message per 8 ms carrying an array of frames.

Check: identity tests (a text delta leaves `items`, settled groups and `agents` referentially
equal); update counts of 0 for MessageItem and Composer over prose-200.

## P2. Render only what's near the viewport
1. ~~**`content-visibility: auto`**~~ Dropped: see "Results, P2".
2. **Window the transcript.** Mount the newest ~30 groups; extend upward in chunks when the user
   scrolls near the top (scroll position anchored), and on demand for jumps (Show in tree,
   rewind, search). Chosen over a full virtual list: heights vary widely and change while
   streaming, and the tail is what's read.
3. **Action rows on demand.** Mount a message's tooltips and menu on hover or focus.
4. **Highlight when visible.** Code blocks render plain first and highlight when they enter the
   viewport.
5. **`canRewind` once.** Compute rewindable indices in one pass per `items` change.
6. **Hidden tabs.** Keep a background session's state, unmount its transcript; remount on show
   (cheap once windowed).
7. **Stable items across syncs.** `buildItems` reuses the previous Item for an unchanged entry,
   so `turn_end` doesn't re-render the history.

## P3. Paint (order set by M2)
1. **`--rim`:** done. Registered with `inherits: false`; written only when it changes.
2. **Field:** done. Geometry cached from ResizeObserver, scroll and resize; read at most once a
   frame when dirty; 10 fps at rest, stopped while hidden or unfocused at rest.
3. **Glass:** one `backdrop-filter` on the composer; ProgressiveBlur from six layers to two, or
   a mask and a tint. If the field under the glass is the cost, draw the composer's patch
   already softened, above the filter instead of under it. Each option is checked against the
   mockups and picked on M2's numbers.
4. **Layers:** done for `.view-in` (no `will-change`). The tab cross-fade's `filter: blur` is
   the next suspect for tab switching.
5. **Word fade:** the open block only, or off above a token rate.

## P4. Loading
1. Done: the start sequence runs in parallel after `attach`; actions wait for the start.
2. Done: `session_list` caches by mtime and size, reads in parallel.
3. Done: `devtools` off unless `NUXT_DEVTOOLS=1`. Icons were already client-bundled (45 icons).
4. Done: the history pages backwards from the session file (`session_page`); see "Results, paged
   history".

## P5. Extremes (only what M3 shows failing)
- Tool partial output: keep the last N lines live; ask omp for deltas if it sends cumulatively.
- Images: object URLs made once per image instead of base64 in `src`.
- Many agents: progress applied at most a few times a second per agent, inside the batch.
- Thousands of sessions in the sidebar; leaks found by the soak run.

## Order, gates and risk
- M0 → M1 → M2 → M3, with P1 in parallel. Then P2, then P3 and P4 in the order M3 gives; P3
  moves ahead of P2 if WKWebView shows paint as the larger share.
- **Gates.** In `bun run test`: the identity tests, and `reduce` over 10,000 delta frames under
  a time ceiling. After each phase: stream prose-200 into 40 and 200 turns, open 200, scroll
  200, and type while streaming, in WKWebView production, with a new row in the results table.
  A phase isn't done until its targets hold.
- No frame-rate gate in CI: shared runners make it flaky. Add one if a regression gets through
  twice.
- Riskiest changes: replacing `UChatMessages` (scroll-to-end, the scroll button, the live
  indicator) and windowing (anything that addresses a message by index or scrolls to it). Both
  get checked in the app against: stick-to-end while streaming, scrolling up mid-stream, edit
  and rewind, Show in tree, approvals on an old call, an opened agent.
- Each phase is its own commit-sized change and leaves the app working.
