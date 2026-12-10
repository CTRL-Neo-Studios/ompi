# W25 — Another optimization pass — plan

Written 9 December 2026. Status: done 9 December 2026 (§6); what is left is in the backlog
(`sidenotes/missing-features.md` §9). The decisions as proposed (§4), the user's word given
9 December 2026.
The roadmap's words: "Another optimization pass, as `plans/PERFORMANCE-2.md` was: measure first.
Includes scrolling a long conversation, which lagged in the test harness's dev build and hasn't
been measured in the built app."
It follows `plans/PERFORMANCE.md` and `plans/PERFORMANCE-2.md` and uses their harness
(`test/perf/run.ts`, the probe in `app/utils/perf/probe.ts`). Their standing decision holds:
**judged on WKWebView, production build**; Chromium and dev numbers only explain.

## 1. What it is for

1. Find out why scrolling a long conversation lags, in the built app, and fix it.
2. Find out what three days of features cost: nothing built since 6 December has been measured.
3. Fix what the numbers rank first. No fix is chosen before its number.

## 2. What is known, and what isn't

### 2.1 Where the last pass ended (6 December, built app)

| What | Last number | Target (`PERFORMANCE.md`) |
|---|---|---|
| Streaming into 0 / 40 / 200 / 1,000 turns | 57–60 fps, p95 18–19 ms | display rate, no frame over 33 ms |
| Open 40 / 200 / 1,000 turns: first content / settled | 0.09 / 0.40, 0.04 / 0.41, 0.03 / 1.3 s | under 0.5 / 2 s |
| The opening frame, 40 turns | 100–115 ms, Vue mounting ~3,800 components | — |
| Typing at 200 turns, key → frame p95 | 17 ms; 21 ms while streaming | 16 ms |
| Switch tabs | 67 ms p95 | under 100 ms |
| Scroll 200 turns | 60 fps, p95 18 ms, longest 34 ms | p95 under 16 ms |
| DOM nodes, 200 turns | 4.9k | under 15k |
| Idle, in front (Default / Technical / Minimal) | 6.4 / 5.4 / 4.9 % of a core | under 1 % |

### 2.2 The scroll number measured something else

- The `scroll` workload moves 60 px a frame for ten seconds up and ten back: 36,000 px at most.
- Its report for 200 turns (`results/full-2/scroll@t200.json`) shows no component updating but
  the scroll-to-end button, and ends at 4,951 DOM nodes, which is the count of the first 30
  blocks. It never reached the top of those 30 blocks, so no older block was mounted in any
  measured run.
- It scrolls with `scrollTo` once a frame. A trackpad scrolls on WebKit's own thread; frame
  times taken on the main thread don't say what the eye sees then.

So "scroll 200 turns: 60 fps" is true of the newest 15 turns. Scrolling back through a long
conversation has not been measured at all.

### 2.3 What scrolling up does (read in `Transcript.vue`, not measured)

- The newest 30 blocks are mounted. When the top of them comes within 1,500 px of the view, the
  next 30 mount, all in one go. Opening 30 blocks is the 100–115 ms opening frame, so each step
  up is likely a frame of that size. An estimate.
- A flick covers 1,500 px in less time than that mount takes. The view then reaches the top of
  what is mounted and waits there.
- Nothing unmounts while the view is away from the end. At the top of a long conversation every
  block is mounted: on the order of 60k DOM nodes at 200 turns and 300k at 1,000, by the last
  report's ~160 nodes a block. An estimate. Before the window existed, 153k nodes scrolled at
  27–52 fps.
- Every scroll event finds the first step in view by measuring blocks, and every block's size
  change runs the same check (WebKit has no CSS scroll anchoring).

### 2.4 What was built since and never measured

- 165 files and about 15,600 lines under `app` and `src-tauri/src` since the last measured
  commit (`df4d736`), 33 new components.
- On the conversation's hot path: `MessageItem` (+160 lines), `MessageGroup` (+112), `ToolCard`
  (+92), `Composer` (+127), `SessionTab` (+235), `useSession.ts` (+246), `transcript.ts` (+125).
  New in a conversation: mentions, images, review blocks, folded work, artifact cards, charts
  and tables drawn from Markdown, commits, the line by the composer.
- New views with no workload: the Git view, the Memory view, sidebar tabs, plugin views,
  Settings › Plugins and Memory, conversations without a project.
- The generated histories hold only prompts, thinking, tool calls and Markdown with a code block
  and a table. None of the new kinds.
- The probe's selectors may no longer match after W20 moved the sidebar. Not known until it runs.

### 2.5 Left open by the earlier passes

| What | Last number | State |
|---|---|---|
| A settled thought still mounts a collapsible and an idle indicator | −535 component instances at 40 turns if removed | Named next in `PERFORMANCE-2.md`, not done |
| Prose components (`ProseP`, `ProseLi`, `ProseTd`…) as components at all | ~500 instances at 40 turns | `PERFORMANCE-2.md` D4, waits for a number |
| `prose-1000` | 51 fps, frames of 341–712 ms | Not traced |
| The first run after launch is slow, whatever it is | twice as slow as later runs | Cause not found |
| The field wakes about once a second at rest | ~1 point of CPU | Trigger not found |
| The model picker's mount | 55 ms | Not done |
| A layout breakpoint crossed while resizing | one ~85 ms frame | Accepted |
| A 30-minute soak | 2 minutes run, +11 MB a minute, too short to call | Never run |

## 3. How it is measured

### 3.1 The same runs again

`--suite full` on the built app with a throwaway run first, then the traced runs of
`PERFORMANCE-2.md` (`open@t40`, `open@t200`, `prose-200@t40`, `long-reply@t0`, with `~trace`).
One table: each run on 6 December against now. A run worse by more than the spread between two
runs of the same build gets a trace.
The update counts of a stream are read against the render contract: settled messages, the
composer, the header and both sidebars don't update while a reply streams.

### 3.2 Scrolling

New workloads, at 200 and 1,000 turns:

| Workload | What it does |
|---|---|
| `scroll-all` | From the end to the first turn and back, at 60 px a frame (reading) and at 400 px a frame (fast) |
| `scroll-jump` | The scrollbar dragged: to the top at once, to the middle, to the end |
| `scroll-hand` | The probe records for 20 s while the user scrolls with the trackpad (D2) |

Each reports, besides frame times:

- every mount of older blocks: how long its frame took, and how many components it mounted;
- how often the view reached the top of the mounted blocks with older ones still to come, and
  how long it waited there;
- how far the step being read moved when blocks mounted above it (it should be 0 px);
- DOM nodes, components and memory at the top, and frame times on the way back down with
  everything mounted.

`scroll-all` also runs once in the dev build, where the lag was seen. That says how much of it
is the dev build's own cost.

### 3.3 Histories

- A generated **mixed** history beside the plain one: the same turns, plus an image, mentions, a
  review, folded work with an artifact card, a chart, a large table and a commit, each every few
  turns.
- One copy of a real long conversation, if the user picks one (D3).

### 3.4 What was built since

One sweep workload, as `overlays` is: it opens each sidebar view and each Settings section in
turn, against a repository fixture with a few hundred changed files, and records click → painted
and the longest frame of each. A view that takes over 100 ms gets its own trace. Nothing more
is built for a view the sweep finds fast.

### 3.5 The fixes

Written after W25.0 (§6), as `PERFORMANCE-2.md` §3 was written after its trace. The candidates
for scrolling, what would pick each, and what the numbers said:

| Candidate | Picked if | Picked? |
|---|---|---|
| Unmount blocks far from the view, their measured height kept as a spacer | Frame times fall as more is mounted, or memory at the top is large | **Yes.** Frame p95 goes from 19 ms to 33 and 75 ms as 90, 400 and 790 blocks are mounted. WebKit's memory goes from 0.6 to 1.8 and 3.2 GB. The 1–3 s frames run no script at all |
| Mount fewer blocks at a time, over several frames | A mount of 30 is a long frame | **Yes.** A mount is a frame of 89–440 ms |
| Mount farther ahead of the view, and while the app is idle | The view waits at the top of the mounted blocks | **Partly.** Scrolling by hand in the dev build waited 10 times, 208 ms at most. Synthetic scrolling never waited. Done as part of the smaller mounts, with no lead of its own |
| Cheaper blocks: the settled thought (§2.5), then prose | The time is in the number of components, as it was on opening | **Later.** It comes after the two above, and only if a mount is still over 33 ms. A real block holds about 200 components, a generated one about 120 |
| Less measuring per scroll event | The scroll handler or the size observer shows in the trace | **No.** Neither shows in the traces |

**W25.1 — the window both ways.**
- Today the transcript keeps every block from the oldest it has mounted down to the end. It
  will keep a band of blocks around the view mounted instead.
- Blocks that leave the band are replaced by one spacer above the band and one below it. Each
  spacer is as tall as the blocks it stands for, using heights measured while those blocks were
  mounted. A height is only measured, never guessed: blocks never mounted stay out of the
  document, as they are now.
- Scrolling into a spacer mounts its blocks back. Leaving the end still puts the window back on
  the newest blocks.
- Mounting goes by time, not by count: blocks mount one after another until about 8 ms of the
  frame is spent, and the rest follow in the next frames. They start farther ahead of the view
  than the 1,500 px now, so a fast flick finds them there.
- A spacer has no look of its own and shows nothing. It is not on any level of "What earns
  space": the scrollbar stays where the blocks were.
- The same anchoring keeps the step being read where it is. The view is held at the end in the
  same way, and Show in the chat, rewind and tab switching mount what they need first, as they
  do now.

**W25.2 — the three other findings** (§6, ranked):
1. An artifact being written with its stage open re-renders the stage, the reply's live
   artifact card and its tooltip on every delta. The fix: they update when what they show
   changes, not on every delta.
2. Opening the palette and the model picker. Their own trace says where the 114–121 ms mount
   goes. The model picker's list is already virtualized.
3. WebKit's memory across a launch. The soak (W25.3) says whether ompi holds what closed
   sessions used. If it does, that is fixed; if it doesn't, the finding is recorded and nothing
   changes.

## 4. Decisions (taken as proposed, 9 December 2026; D5 and D6 confirmed by W25.0)

| # | Question | Proposed |
|---|---|---|
| W25.D1 | How wide the pass is | The conversation in full (open, stream, type, scroll), and one sweep over what was built since (§3.4). The other ways: the conversation only; or a set of workloads with extremes for every new view |
| W25.D2 | Real scrolling | The user scrolls by hand for one recorded 20 s run in the built app and one in the dev build. The other ways: synthetic scrolling only, which can't see WebKit's scrolling thread; or wheel events sent by the runner, which needs Accessibility permission and takes the pointer |
| W25.D3 | Histories | Generated ones, plus a copy of one real long conversation the user picks: copied into the perf store, read there, deleted after, and only counts written to the results. The other way: generated only |
| W25.D4 | The dev build | Measured for scrolling, to explain the report. Fixes are judged on the built app; if only the dev build lags, the finding says so and nothing in the app changes. The other way: the dev build gets its own targets, since features are checked in it |
| W25.D5 | What gets fixed | Everything in scrolling that misses D6, and the three most costly other findings. The rest goes to the backlog with its number. The other ways: scrolling only; or everything found |
| W25.D6 | Scrolling's targets, built app, 200 and 1,000 turns | At reading speed no frame over 33 ms; fast, no frame over 50 ms; the view never waits at the top of the mounted blocks for more than 100 ms; the step being read doesn't move; DOM nodes under 15k wherever the view is. Confirmed or changed once W25.0's numbers are in |
| W25.D7 | The soak | 10 minutes, once, at the end. The other ways: the 30 minutes first planned; or none |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W25.0 | Measure, nothing fixed. (a) The suite runs again; workloads whose selectors moved are repaired. (b) §3.1's table. (c) §3.2's workloads and reports; the hand runs. (d) §3.3's histories. (e) §3.4's sweep. (f) Idle CPU in the three looks | Findings in §6: then against now; scrolling taken apart; one list ranked by cost. D5 and D6 confirmed. §3.5 written |
| W25.1 | Scrolling: the fixes W25.0 picks, one change each | Each change: its workloads again, before against after. By hand in the harness: the view holds at the end while streaming; the step being read stays put while older turns mount; Show in the chat from the tree; rewind; a tab switched away from and back; all three looks |
| W25.2 | The three most costly other findings, one change each | Each: its run again, before against after; the full checks |
| W25.3 | The full suite once more and the soak. Numbers into §6; what is left goes to the backlog | Every target of §2.1 and D6 met, or the reason it isn't |

Each phase ends with typecheck, eslint, `bun test ./app ./test`, and the production build.

**What a run costs.** The app has to be in front while it measures: frames aren't drawn behind
another window. The full suite is about 30 runs of 15 to 30 seconds after a production build,
and the computer works hard throughout. Runs are started when the user says, not in between
other work.

## 6. Findings

W25.0, 9 December 2026. Built app (`tauri build --debug`, WKWebView) unless a row says dev.
Results are in `test/perf/results/`:
- `w25-full`: the old suite again;
- `w25-scroll`, `w25-scroll2` and `w25-drift`: scrolling;
- `w25-trace`: traced runs;
- `w25-dev` and `w25-hand-dev`: the dev build;
- `w25-hand`: scrolling by hand;
- `w25-real`: the user's conversation.

**What changed in the harness.**
- New workloads:
  - `scroll-read`: 60 px a frame, up for 40 s, then back.
  - `scroll-fast`: 400 px a frame, to the first turn, then back.
  - `scroll-jump`, `scroll-hand` and `sweep`.
- New suites: `scroll` and `since`.
- A mixed history (`@mN`), a repository with 300 changed files for `sweep`, a copied real
  conversation (`@r1`), and peak WebKit memory per run.
- `artifact-open` waited for an `h1` that the CodeMirror document editor (W14) doesn't draw. It
  now waits for the editor's lines.
- `scroll-read` and `scroll-fast` are the plan's `scroll-all` at its two speeds.
- How far the step being read moves isn't read by the probe. Blocks fill in over later tasks,
  and the transcript corrects in its resize observer. Every reading the probe took between the
  two saw a state that never reaches the screen: one block's full height (48,000 px), undone in
  the same frame. Whether the view jumps is checked by eye (W25.1).

### 6.1 Then against now

The newest earlier result of each run against `w25-full`:

| Run | Then | Now |
|---|---|---|
| Open 40 / 200 / 1,000 turns: first content / settled | 90 / 400, 40 / 410, 30 / 1,300 ms | 62 / 393, 49 / 391, 69 / 1,507 ms |
| The opening frame, 40 turns, traced | 104–114 ms | 75 ms |
| Streaming into 0 / 40 / 200 / 1,000 turns | 57–60 fps, p95 18–19 ms | 60 fps, p95 19 ms; longest 33 / 34 / 30 / **165** ms |
| `prose-1000` | 51 fps, longest 712 ms | 53.5 fps, longest 425 ms |
| `long-reply` | longest 36 ms | longest 94 ms |
| `code-5000` | 40 fps, p95 48 ms | 41 fps, p95 47 ms |
| Typing at 200 turns / while streaming, key p95 | 17 / 21 ms | 17 / 12 ms |
| Switching among 8 sessions, p95 | 115 ms | **153 ms** |
| `agents-32` | longest 32 ms | **136 ms** |
| Palette open, p95 | 36 ms warm, 80 first | **145 ms** |
| Model picker open, p95 (its own mount) | 103 ms (55) | **223 ms (121)** |
| Resize, a jump across breakpoints, p95 | ~85 ms frame | 130–221 ms |
| **`artifact-stream`** | **59.5 fps, p95 19 ms** | **42.6 fps, p95 25 ms, WebKit at 100 % of a core** |
| Idle in front, Default / Technical / Minimal, all processes | 6.4 / 5.4 / 4.9 % | 6.2 / 5.7 / 4.9 % |
| WebKit memory over the launch: peak / at its end | 2.7 / 1.5 GB | **3.9 / 3.9 GB** |

- Opening, streaming, typing, `code-5000` and idle held or improved.
- `artifact-stream` regressed most. Every delta re-renders `ArtifactStage`, `ArtifactCard`,
  `UTooltip`, `TurnParts` and `LiveTurn` (about 840 times each in 20 s). The long frames are
  WebKit drawing (183 ms before the frame's script).
- The palette and the model picker open slower; their mounts are 33 and 114 ms in the trace.
- WebKit's memory now grows across the launch and is not given back. Then, it fell back to
  1.5 GB by the end; the run lists differ, so the soak decides.

### 6.2 Scrolling

| Run | fps | p95 | Longest | Mounts, frame p95 | Mounted at the turn: blocks, DOM nodes, components | WebKit peak |
|---|---|---|---|---|---|---|
| `scroll-read@t200` | 59.9 | 19 | 89 | 2, 89 | 90, 26k, 11k | 0.6 GB |
| `scroll-fast@t200` | 47–50 | 32–37 | 1,147–1,714 | 13, 172–186 | 400 (all), 128k, 47k | 1.8 GB |
| `scroll-jump@t200` | 42 | 40 | 291 | 13, 291 | 400; the top in 2.0–2.2 s | 2.2 GB |
| `scroll-read@t1000` | 59.6 | 19 | 312 | 3, 88 | 100, 27k, — | — |
| `scroll-fast@t1000` | 24 | 75–79 | 3,232–3,319 | 25–26, 381–397 | 760–790 (the top not reached in 120 s), 238–248k, 88k | 3.0–3.2 GB |
| `scroll-jump@t1000` | 15.5 | 492 | 1,208 | 44, 713 | 1,307 (all); **the top in 14 s** | 3.7 GB |
| `scroll-fast@m200` (mixed) | 38.6 | 35 | 1,360 | 13, 297 | 400, 144k | — |
| The user's conversation, read / fast / jump | 59 / 40 / 45 | 18 / 38 / 25 | 377 / 440 / 388 | 3–8, 377–440 | 262 (all), 39k, 53k; the top in 1.6 s | 2.0 GB |
| By hand, built app, 200 turns | 58.9 | 19 | 99 | 3, 99 | 150; no waits | 0.8 GB |
| By hand, dev build, 200 turns | 49.3 | 28 | 209 | 13, 209 | 400; **10 waits at the top, 1.4 s in all, 208 ms the longest** | 1.4 GB |
| `scroll-read` / `scroll-fast@t200`, dev build | 59.9 / 38.9 | 18 / 36 | 114 / 1,764 | 2, 114 / 13, 198 | as built | 2.0 GB |

- **At reading speed it holds the display rate, except at each mount.** Every 30 blocks cost one
  frame of 89 ms (generated), 151 ms (mixed) or 377 ms (the user's conversation). That is the
  lag that can be felt.
- **The farther back, the worse every frame.** Nothing unmounts while the view is away from the
  end. At the top of 200 turns, 128k DOM nodes and 47k components are mounted, and frame p95 is
  33–40 ms on the way back down. At 1,000 turns it is 238k nodes, p95 75–79 ms, and 3 GB.
- **The longest frames run no script.** The 1.1–1.7 s frames of `scroll-fast@t200` show no Vue
  hooks and no spans in the trace. The time is WebKit's own, drawing or collecting a document of
  that size, and it comes after the frame's script.
- **Dragging the scrollbar to the top** takes 2 s at 200 turns and 14 s at 1,000, in frames of
  up to 1.2 s: each mount of 30 holds the view, and the next drag mounts the next 30.
- **Waits** were seen only by hand, in the dev build: 10 of them, 208 ms the longest.
  Synthetic scrolling moves once a frame and never outran the mounting.
- **The dev build** scrolls as the built app does, its mounts about a third longer (114 against
  89 ms). The lag seen there is the app's, not the dev build's.
- A real block costs more than a generated one: about 200 components against 120, so a mount of
  30 is 377–440 ms against 89–186.

### 6.3 What was built since 6 December

- **The mixed history** (`@m200`): opening 89 ms longest frame, typing unchanged, streaming one
  179 ms frame (30 ms without the extras). Scrolling as in §6.2.
- **`sweep`**, each view's longest frame:
  - the views: Overview 24 ms, Artifacts 60, Tree 26, Loaded 37, Memory 31, and Git with 300
    changed files 65;
  - Settings: every section under 45 ms except **Models, 183 ms**.
- Every view is open in under 45 ms to its first frame.

### 6.4 Ranked by cost, and what W25 does with it

| # | Finding | Cost | W25 |
|---|---|---|---|
| 1 | Older blocks stay mounted while scrolling back | frames to 3.3 s, p95 75 ms, 3 GB at 1,000 turns; the top in 14 s | W25.1 |
| 2 | A mount of 30 blocks is one frame | 89–440 ms each time | W25.1 |
| 3 | `artifact-stream` re-renders the stage and the live card per delta | 59.5 → 42.6 fps, WebKit at 100 % | W25.2 |
| 4 | The palette and the model picker open slower | p95 145 and 223 ms | W25.2 |
| 5 | WebKit's memory grows over a launch and isn't given back | 3.9 GB at the end | W25.2, after the soak (W25.3) shows whether it is ompi's |
| 6 | Settings › Models | one 183 ms frame | backlog |
| 7 | Switching among 8 sessions | p95 153 ms (115) | backlog |
| 8 | `agents-32`, and one frame in a stream at 1,000 turns or in the mixed history | 136–179 ms, once each | backlog |
| 9 | `prose-1000` | 425 ms frames, as before | backlog |

D5 is confirmed: scrolling, then the next three (3, 4, 5). D6 is confirmed as written, and every
scrolling target is missed now:
- mount frames of 89–440 ms against 33 ms at reading speed;
- frames of 1–3 s against 50 ms fast;
- a wait of 208 ms against 100 ms;
- 26k–248k DOM nodes against 15k.

Whether the view jumps while older turns mount was not visible to the probe (above); W25.1 checks
it by eye. The user scrolled the two hand runs and saw no jumps.

### 6.5 W25.1, the window both ways (9 December 2026)

Built as §3.5 says, in `Transcript.vue`:
- **The band.** Blocks are mounted within 2,500 px of the view and let go past 6,000 px. Mounting
  and letting go run once a frame, one block at a time, until 8 ms are spent.
- **Order.** Letting go comes first, so the band keeps its size while the view waits at the top.
  With mounting first, the band grew to 475 blocks while the scrollbar was held at the top.
- **Jumps.** A view that lands in a spacer (the scrollbar dragged) seats the band there.
- **Show in the chat.** It mounts its block alone. A block never mounted comes with every block
  down to those in the document, since only a measured height may stand in a spacer. The scroll
  to it is held until it lands (up to four tries), then the band is tended.
- **Scroll to bottom.** From far up, the band is seated on the newest block and the view goes
  there at once. A smooth scroll through the spacer stopped where the band first mounted blocks
  under it.
- **A prompt sent from far up** puts the window back on the newest blocks.

`w25-1`, against W25.0 (§6.2):

| Run | fps | p95 | Longest | Mount frame p95 | DOM nodes (were) |
|---|---|---|---|---|---|
| `scroll-read@t200` | 60 | 19 | **33** (89) | 22 (89) | 1.7k (26k) |
| `scroll-fast@t200` | **60** (47–50) | **20** (32–37) | **54** (1,147–1,714) | 19 (172–186) | 1.7k (128k) |
| `scroll-jump@t200` | **59.6** (42) | 19 (40) | **34** (291) | 25 (291) | the top in 1.7 s (2.0–2.2), 0.8k there (45k) |
| `scroll-read@t1000` | 60 | 19 | **53** (312) | 21 (88) | 1.7k (27k) |
| `scroll-fast@t1000` | **59.9** (24) | **20** (75–79) | **99** (3,232–3,319) | 20 (381–397) | 1.7k (238–248k) |
| `scroll-jump@t1000` | **49** (15.5) | **26** (492) | **77** (1,208) | 34 (713) | the top in 8.5 s (14), 1.1k there (145k) |
| `scroll-fast@m200` | **60** (38.6) | 21 (35) | **53** (1,360) | 20 (297) | 1.8k (144k) |
| The user's conversation, read / fast / jump | 60 / 60 / 57 | 19 / 19 / 24 | **93 / 58 / 56** (377 / 440 / 388) | 34 / 32 / 42 (377–440) | 1.0–1.2k (39k); the top in 1.6 s |

- **Unchanged:**
  - opening 40 / 200 / 1,000 turns: 71–75 ms longest frame;
  - streaming into 200 turns: `awayMax` 0, so the end is held;
  - typing while streaming: key p95 19 ms.
- **Switching among 8 sessions:** p95 87 ms, down from 153.
- **Waits at the top:** 29–52 ms.
- **WebKit's memory** stayed under 2 GB across the whole launch. A single run of W25.0 reached
  3.2 GB.
- **Checked in the harness** (headless WebKit, a 200-turn session):
  - scrolling up through the mounts, the element in the middle moved 0 px once settled;
  - Show in the chat to turns 3, 60, 100, 150 and 190 from the end, from the top and in between:
    each in view;
  - a tab switched away and back came back to the same step at the same offset;
  - Rewind to here on a turn far up: the marker, the dimming and the confirmation;
  - Scroll to bottom from 181,000 px up reached the end;
  - Technical and Minimal drew the band as Default does.

**Against D6:**
- **Met:** waits under 100 ms and DOM nodes under 15k everywhere.
- **Missed, by single frames:** reading speed no frame over 33 ms (33–53 ms generated, 93 ms in
  the user's conversation), and fast no frame over 50 ms (53–99 ms).
- **What those frames are**, traced (`w25-1trace`):
  - Markdown for a single block landing late, after its parse, as with a 40-row table (183
    cells);
  - WebKit drawing what the frame before changed.
- **What is left** is the per-block cost: §3.5's "cheaper blocks" (the settled thought, then
  prose). A real block mounts in 32–42 ms at p95, just over the 33 ms that would pick it.

### 6.6 W25.2, the three other findings (9 December 2026)

**1 and 2 went with W25.1; nothing else changed for them.** Run on W25.1's build, early and late
in one launch (`w25-2a`, `w25-2b`):

| Run | W25.0 | Now, early / late in the launch |
|---|---|---|
| `artifact-stream@t40` | 42.6 fps, p95 25 ms, WebKit 101 % | 59.9 / 60 fps, p95 18 ms, WebKit 26–27 % |
| Palette open, p95 (its mount) | 145 ms (28) | 53 / 45 ms (27 / 30) |
| Model picker open, p95 (its mount) | 223 ms (121) | 55 / 46 ms (29 / 32) |

- The cost was the transcript behind them. With about 30 blocks mounted (W25.0), every change
  restyled and laid out a page of 26k nodes and more: a delta of the stream, or a dialog.
- The stage and the live card still re-render per delta, about 1,200 times in 20 s. At 60 fps
  that costs nothing measurable, so it stays.
- The kill-switches (`blur`, `field`, `chat`) changed nothing on the stream.

**3, WebKit's memory: closed sessions were never let go.**
- Opening and closing the same 1,000-turn session ten times in one launch grew WebKit's memory
  by 110–130 MB each time: 313 MB to 1.6 GB (`w25-2mem`).
- In headless Chromium against the harness, the JS heap after a forced collection grew 20 MB
  per open and close of 200 turns.
- Heap snapshots named two holders of a closed session; the probe held it a third way:
  1. Tauri's callback for the session's frame channel. Tauri keeps it until the host says the
     channel ended. `host.ts` now points a closed or detached session's channel at an empty
     callback.
  2. The watchers `useTabs` puts on each session. One of them watches Settings, which lives as
     long as the app, so the watcher kept the session alive. Each session and its watchers now
     run in an effect scope, stopped when the session is dropped (close, replace, and views
     beyond the recent ones).
  3. The perf probe's own frame callbacks, held by handle. Let go of on close now.
- After the fix:
  - Chromium's heap: 73 MB after each of four open and close cycles.
  - The built app (`w25-2mem3`): 317 MB, then 502, 603, 688, and level from there at
    692–721 MB over the next seven cycles, against 1.6 GB before.
- Likely also why W25.0's late runs were slower than its early ones: `artifact-stream` and the
  overlays ran 28–30 runs into a launch holding 3.8 GB. Not measured apart.

### 6.7 W25.3, the full suite and the soak (9 December 2026)

`w25-3`: the whole suite, the scroll and since-6-December runs, and idle CPU in the three looks,
in one launch after a throwaway run. `w25-soak`: 10 minutes. Every target of §2.1 and D6:

| Target | W25.0 | Now | Met |
|---|---|---|---|
| Streaming into 40 / 200 / 1,000 turns: the display rate, no frame over 33 ms | 60 fps; longest 34 / 30 / 165 ms | 60 fps; longest 61 / 24 / 31 ms | One frame over, at 40 turns |
| Open 200 turns: first content under 0.5 s, settled under 2 s | 49 / 391 ms | 34 / 443 ms | Yes |
| Typing at 200 turns, key p95 under 16 ms | 17 ms | 19 ms; 8 ms while streaming | No, by 3 ms |
| Switching tabs under 100 ms | 153 ms | 82 ms | Yes |
| DOM nodes at 200 turns under 15k | 4.9k at the end, 128k scrolled back | 1.1–1.7k everywhere | Yes |
| Idle CPU under 1 %, all four processes | 6.2 / 5.7 / 4.9 % | 7.1 / 6.1 / 5.2 % | No: the caret's blink and omp's own 0.7 %, as on 6 December |
| D6, reading speed: no frame over 33 ms | 89–377 ms | 27 / 37 / 30 ms (200, 1,000, mixed); 93 ms in the user's conversation (W25.1) | At 200 turns and mixed; not at 1,000 or in a real one |
| D6, fast: no frame over 50 ms | 1.1–3.3 s | 59 / 59 / 50 ms | Not by 9 ms |
| D6, waits under 100 ms | 208 ms | 18–33 ms | Yes |
| D6, DOM nodes under 15k | 26k–248k | 1–3k | Yes |

- **The rest of the suite** held or improved on W25.0:
  - `artifact-stream`: 60 fps;
  - palette and model picker: open p95 90 and 87 ms in this long launch, 45–55 ms in
    `w25-2b`'s shorter one; their mounts are 24 and 46 ms.
  - `agents-32`: longest frame 24 ms (136);
  - resize: jump p95 77 ms (221);
  - `tabs-8`: switching p95 82 ms;
  - Settings › Models: 74 ms (183). Every other view in `sweep` is under 90 ms.
- **Unchanged:**
  - `prose-1000`: 349 ms frames;
  - `code-5000`: 41 fps, p95 47 ms;
  - `artifact-pages`: its 3 s stall is `loop.html` holding the thread, as the test means it to.
- **The soak** streamed prose-200 for 20 s and rested 10 s, 20 times, into a 40-turn session.
  - Frame p95 19 ms in the first cycle and the last. DOM nodes 1,109 → 919.
  - **WebKit's memory grew 388 MB → 1.7 GB.** It climbs about 70 MB with each streamed reply,
    is level while nothing streams, and is never given back.
  - The same streams in headless Chromium against the harness left the JS heap level (83–84 MB
    over four replies, after a forced collection). Whatever holds it is on WebKit's side of the
    page: its own memory, or JavaScriptCore's heap left uncollected. Not found; in the backlog.
