# W25 — Another optimization pass — plan

Written 9 December 2026. Status: planned; decisions proposed (§4), nothing measured yet.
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

Not designed here. After W25.0 this section gets the design of each fix its numbers pick, the
way `PERFORMANCE-2.md` §3 was written after its trace. The candidates for scrolling, and what
would pick each:

| Candidate | Picked if |
|---|---|
| Mount fewer blocks at a time, over several frames | A mount of 30 is a long frame |
| Mount farther ahead of the view, and while the app is idle | The view waits at the top of the mounted blocks |
| Unmount blocks far from the view, their measured height kept as a spacer | Frame times fall as more is mounted, or memory at the top is large |
| Cheaper blocks: the settled thought (§2.5), then prose | The time is in the number of components, as it was on opening |
| Less measuring per scroll event | The scroll handler or the size observer shows in the trace |

If a fix shows something new, such as a placeholder while older turns mount, it says which level
of "What earns space" it is on.

## 4. Decisions (proposed)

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

None yet.
