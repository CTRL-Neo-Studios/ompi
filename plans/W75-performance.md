# W75 — Performance after the flavor pass

Status: built. [Results and remaining misses](#results). Follows [W74’s native comparison](W74-inspira-ui-flavor.md#native-comparison-for-the-performance-pass), [W65’s recovery measurements](W65-stability-settings-workspace.md#long-running-recovery) and [W25’s performance pass](W25-performance.md#67-w253-the-full-suite-and-the-soak-9-december-2026).

**Keep ompi responsive while it is doing something else.** Answer a question while a draft and queue wait, type during a long reply, scroll back through heavy turns and switch between busy sessions without pauses or lost position. Stop spending resources on work nobody can see. Keep the appearance people chose.

## Evidence and priorities

- **Start at the question.** W74’s paired short Markdown run went from 37 to 33 ms frame p95. The latter still had 10 of 202 frames over 33 ms, the longest 65 ms. Other W74 runs reached 44 ms p95. That workload combines opening, answering, queuing, resuming, switching tabs and cancelling several requests. It does **not** measure how long Submit alone takes. Settled reading drift was zero. Keep it zero.
- **Keep streaming as a control.** W74’s ordinary prose and thinking stayed around 18–19 ms frame p95. Typing while streaming ranged from 11 to 17.3 ms input p95 at 40 turns. [Heavy turns, burst delivery, growing code and typing at 200 turns](../sidenotes/missing-features.md#9-performance-left-by-w25) have older results, not current diagnoses.
- **Check cost, not taste.** Home card motion held 19 ms frame p95. Search filters measured 19–21 ms against 20 ms. Neither justifies removing the effect. W74 measured idle WebContent CPU, not the cost of the entire app. W65 saw native memory settle with a fixed history; that says little about a conversation that keeps growing.

## W75.1 — Establish a trustworthy baseline

Start here, before changing the product. Use the [native runner](../test/perf/run.ts) and [existing probe](../app/utils/perf/probe.ts), not a second harness. Judge the production frontend in macOS WKWebView with the debug Rust host. Chromium and dev traces can explain a finding, not decide it.

1. Freeze the W74 comparison point. Use isolated generated sessions and identical project registrations, saved tabs, window, refresh rate, focus, palette, preset and editor. Separate first use, warmed use and a fresh process. Record visible and restored counts. Reject a wrong target, incomplete scroll, missing editor, changed focus or mixed WebContent PIDs rather than reporting it as faster. Never take a personal session or call a paid provider for the benchmark.
2. Split `question-scroll` into timed phases **within the existing scenario**. Mark request arrival → usable choices, queue toggle → visible rows, choice → checked state, Next → focused field, Submit/Cancel → dismissed card, resumed text → stable reading point, and return to a waiting tab → usable request. Record the worst frame and the triggering phase. Separate local UI time from waiting for omp or a model. Keep the existing correctness assertions. Compare a light timing run with the detailed scroll trace: repeated geometry reads can change the cost being measured.
3. Reproduce the two W74 layouts, including expanded duplicates at ~440 px, ten or more choices with a draft at ~700 px, and both together in a short window. Compare 2 and 40 turns, plain and Markdown editors, normally animated and reduced motion. `+motion` suppresses CSS transitions and animations only. It does not emulate the system preference or disable Web Animations. Verify each diagnostic switch actually removes the work under test.
4. Use three matched pairs for a suspected regression, alternating order. Report the median **per-run** p95, worst frame, count/share over 33 and 50 ms, and range. For rare actions report individual timings or worst case, not a percentile of one click. Keep trace runs separate. Rank repeatable stalls by delay, frequency and how much they block the user. Publish the ranked baseline in this plan before selecting fixes.

### Native baseline before product changes

Production frontend, debug host, WKWebView at 1280×820, 2×, 60 Hz, Digitization. Generated histories only. The short variant is 780×560 (432 px island versus 704). W74 is the historical control, not a claim that it introduced these costs. Local labels `w75-scope`, `w75-pair1`…`3`, `w75-trace`, `w75-input`, `w75-drain`, `w75-fresh-tabs`, `w75-fresh-fini`.

1. **Finishing long code.** At 40, 200 and 40 turns, 5,000 TypeScript lines over 3 s: frame p95 19 ms each but 4,409 / 4,357 / 4,430 ms until the last line, worst frame 886 / 867 / 921 ms. The first run spent 3,078 ms in the worker. The old stream ended before that render. `finish-` holds the live reply until the end is really in the DOM. By comparison, ordinary prose, burst prose and thinking took 411–431 ms to drain including the intentional 400 ms pacing.
2. **Revealing and dismissing requests.** Two turns, Markdown, matched light/detailed runs alternating first use. Light median p95 28 ms (27–42), max 100, 41/827 frames over 33.4 ms, 12 over 50. Detailed median 30 (26–35), max 90, 38/829 over 33.4, 9 over 50. Full choices took 138–197 ms, collapse around 190–200 ms; expanding the queue alone took 10–20 ms in light runs. One trace mounted 180 icon components and 108 form labels across six question cards. The expensive intervals overlap opening, switching and changing controls, not just Submit. W74’s focus and reading checks still pass.
3. **Unrelated updates during input and tab changes.** Typing 48 characters at 200 turns updated 404 tooltip anchors in Markdown, not in plain text. Input p95 10 / 12.3 ms respectively; while streaming 9.3 / 17 ms. Do not trade away Markdown selection formatting. With eight tabs, both editors kept the draft, range, queue and reading line, but neither restored keyboard focus. Hidden live turns recorded zero mutations during observation. Fix that focus failure independently of the timing.
4. **Stress checks.** A mixed 200-turn fast traversal reached both ends with zero waits, p95 21/25 ms, one 100 ms maximum. The 1,000-turn jump reached the oldest mounted boundary in 10.2 s; distinguish time to traverse the whole document from a blocked frame. Opening 200 turns took 91 / 971 ms first / settled at 1,847 nodes. No evidence to replace the window or remove W74’s effects.

## W75.2 — Questions, queue and typing

- Start with the highest-cost transition from W75.1. Separate Vue updates, synchronous measurements, scrolling, paint and compositor work. Check for repeated resizing while the card opens, measuring unchanged controls, and rendering hidden rows. Optimize only the contributor the trace demonstrates.
- Compare `type@t200` and `type-during-stream@t40` / `@t200`, each in both editors (`~md` for Markdown). Include a growing draft, paste, rapid queue changes, Edit with a draft, Send now, Stop, Other, notes, validation, timeout, approval and a second question arriving during dismissal. Measure scheduled input → next frame, not just handler execution.
- Confirm the visual state changes on the first available frame. No lost keystrokes, reordered deliveries, accidental sends, ambiguous duplicate edits, remounted editor, focus theft or scroll jump. Controls that need the user, including Stop, remain immediately usable even under load.

## W75.3 — Long replies, history and busy tabs

- Compare `prose-200`, `thinking`, `prose-1000`, `code-5000` and a tool-heavy turn on a 40-turn fixture. Scale the costly case to 200 turns. Separate incoming updates from displayed progress and final settlement. Check the last delta → complete answer and backlog, not just frame rate. Preserve full live thinking, the comet, selectable text, complete code and correct final formatting.
- Exercise `scroll-read`, `scroll-fast` and `scroll-jump` on 200 turns and mixed content. Confirm the oldest block was actually reached, then return to the end. Check a 1,000-turn boundary separately. Attribute waits to specific mounts, highlighting or layout before changing the transcript window. Check Find, selection, a late image and expanding a heavy turn while reading above live output.
- Use `tabs-8@t40` for typing with two background streams. It switches **after** streaming; also switch while both are active. Verify hidden views don't paint continuously, background requests still surface, and returning restores the right draft, queue, selection and position. No stopping active sessions to improve a number.

## W75.4 — Visual cost, startup and memory

- **W74 comparison:** repeat its warmed Home, Search, drag, startup, open and tab-switch runs. Check first reveal versus revisiting a tab, All projects with many cards, rapid filter reversal with late results, and crossing/leaving a drop target. Check a larger session index separately from `startup-10`. For a repeatable miss, isolate one effect at a time in the same preset. Minimal is a visual control, not proof of which effect costs time.
- **Idle:** run `idle-cpu@t40` focused, `idle-cpu-blur@t40` with no caret and `--background` separately. Compare the four layouts. Record frame request sources and CPU by app, WebContent, GPU process and omp. Isolate field, rim, lights and blur only when implicated. Keep intentional idle drift; no new loops for decoration, hidden tabs or dismissed controls.
- **Recovery:** compare the fixed-history `soak-fast@t40` with normal-paced `soak@t40`, then close and rest at `idle@t0`. Add a separate bounded case that grows saved history, opens and closes tabs repeatedly and returns to the same empty view. Track DOM, live reply/control samples, process count, RSS and physical footprint at comparable rests and after close. Do not add RSS and footprint or label a peak a leak. Look for reproducible growth after comparable collection and retained owners before changing lifetimes. No forced collection, renderer resets or clearing user history.

## W75.5 — What ships

| User experience | Acceptance on the 60 Hz reference display |
|---|---|
| Answer, expand queue, return to a tab | Local feedback within 100 ms; target no repeatable interaction frame over 50 ms. Focus and draft preserved; ≤1 px transient reading drift and zero settled drift. |
| Type and stream | Aim for a 16.7 ms input p95, flag repeated misses over 20 ms. Ordinary streaming near display rate, frame p95 ≤20 ms, no accumulating delivery lag. |
| Open and scroll | At 200 turns, first content <500 ms, settled <2 s, <15k DOM nodes. Target no repeated frames over 33 ms reading or 50 ms fast; no mount wait ≥100 ms. |
| Energy and memory | No additional idle animation work, repeatable increase in background cost or unbounded post-rest growth attributable to ompi. Report per-process values, not a single peak. |

**Agreed scope:** fix every confirmed W74 regression and correctness failure in these paths, then the three highest-impact remaining measured bottlenecks, fewer if the evidence runs out. Keep changes only when the improvement exceeds run-to-run variation without moving the cost to input, settlement, memory or another layout. Recheck the affected callers, both editors and all four layouts, including system reduced motion. Record before/after, remaining misses and reproduction commands here; update the existing backlog rather than silently weakening a target.

No new user-facing controls, performance HUD, theme changes, blanket animation cuts or renderer rewrite. Measurements stay in the opt-in developer harness. Questions, failures, live work and reference material keep their existing [levels](W12-focus.md).

## Results

### Native interaction comparison

Same 60 Hz production frontend setup as the baseline. Three two-turn Markdown pairs, alternating which probe goes first (`w75-release1`…`3`). Two tabs including the generated session in front. The frame budgets count frames, not clicks. Times are milliseconds. Runs that lost foreground focus or had more than one WebContent PID are excluded.

| Probe | Median p95 (range) | Worst | >33.4 ms | >50 ms |
|---|---:|---:|---:|---:|
| Light before | 28 (27–42) | 100 | 41/827 (5.0%) | 12/827 (1.5%) |
| Light after | 30 (26–31) | 85 | 27/616 (4.4%) | 9/616 (1.5%) |
| Detailed before | 30 (26–35) | 90 | 38/829 (4.6%) | 9/829 (1.1%) |
| Detailed after | 29 (28–31) | 63 | 21/616 (3.4%) | 4/616 (0.6%) |

The clear gain is **time to use the card**, not overall frame p95. In the light runs, choices were fully visible in 18–48 instead of 138–197; closing took 13–49 instead of 181–201. Questions no longer animate the transcript’s height through intermediate sizes. The small entrance effect remains. Expanding duplicates took 9–21, selecting 29–36, Next 12–13, returning to a waiting question 56–64, Cancel 25–31 and resuming at the reading point 24–88. The first question still overlaps frames over 50 ms. All six runs preserved the draft and focus, ≤0.5 px transient and zero settled drift.

At 432 px, WebKit changed a wide code block’s height by exactly one scrollbar (325 → 315 px) between a wheel gesture and the scroll event. Reserving the horizontal track fixed the 10 px jump. The final 12 native question cases across both widths, editors and all presets stayed within 1 px transient, zero settled, with no measured action over 92 ms.

`queue-actions` measures the real controls with local acknowledgements, not provider latency. Four arrivals, an ambiguous duplicate, Edit with a draft, append, Send now, Other, validation and correction, Submit, timeout and Stop all passed in plain and Markdown. Send now took 9–19, Stop 25–36 (the worst action). The timeout interval itself is excluded. Returning from a removed question restores focus without replacing the editor.

### Input, streams and navigation

- **Typing:** a 48-key Markdown draft at 200 turns went from 404 tooltip anchor updates to 4. Selection still opens formatting; Bold applied to the selected words in Chromium. The last matched input run measured 18 / 10 ms key p95 at 200 turns (Markdown / plain), 20.3 / 21 while streaming at 40 and 10.3 / 14 at 200. Plain during streams also reached 34 at 40 and 22.7 at 200 on other runs. Fewer updates, **not** a reliable key latency win. The typing probe checks the focused editor and exact text before clearing. Five 50k pastes per editor: worst 19 / 15 ms to the next frame.
- **Long code:** fresh launches with the 200- and 40-turn fixtures in both orders (`w75-freshafter`, `w75-mirror`), 5,000 lines over 3 s. Last line in **420–428 ms** instead of 4,357–4,430. Frame p95 19, worst finishing frame 35–37 instead of 867–921. Syntax colours arrived after 3,568–3,578 ms, without blocking the text. The worker still sees one whole fence; only nearby lines mount styled spans (1,447 descendants). Matched 200-first WebContent peak RSS 1,601 → 828 MB, footprint 1,676 → 1,524 MB. A separate 200-turn run after eight busy tabs and another long fence was worse: 620 ms to text, 4,456 to colour, frame p95 70, max 161. Keep that stress case separate.
- **Controls:** prose at 200 and 1,000 deltas/s, thinking and 200 tools all measured 19 ms frame p95 on the final 40-turn comparison. The last prose / burst / thinking update appeared after 422 / 419 / 430 ms including the 400 ms pacing; 33–38 ms to remove the synthetic live turn after release. No end drift. The generated turn has no replacement history; settlement here is not model or disk latency.
- **History:** 200 turns opened in 87 / 968 ms first / settled, 1,840 nodes. Bounded reading and fast runs sample 3 s in each direction at the two ends, jumping across the middle separately, not a claim of smooth scrolling across every turn. Reading p95 19, fast 19–21 for both ordinary and mixed histories. Both ends reached. The earlier continuous mixed fast traversal also reached both ends. Jumps to the oldest took 3.0 / 3.8 s at 200 turns ordinary / mixed, 9.9 s at 1,000 turns (longest individual wait 41 ms in that run), then returned to the end. No window rewrite.
- **Reading:** a delayed 508.5 px image used to move a centred Find result out of view. The match itself now anchors the paragraph. In Chromium during streaming, both Find and manual reading stayed within half a pixel. Find reached an offscreen code line and the oldest prompt. A selection survived scrolling during highlighting; all 341,669 characters matched afterwards.
- **Eight tabs:** two background replies remained active during switching. The question badge appeared in 17 / 21 ms (plain / Markdown); switching to it took 88 / 109, returning took 50 / 43. Both kept the draft, selected range, keyboard focus, queue and exact reading position. Neither hidden live turn had a layout box or mutated in the observation interval. This is a DOM check, not a GPU trace. The 109 ms switch missed the target.

### Appearance, idle and recovery

Warmed project stores: 3 and 60 fixture projects, 65 cards in All projects including earlier registrations. Opening Home the first time vs revisiting took a longest frame of 57 / 28 and 67 / 19 respectively. All 60 spotlight frames painted and the light cleared on leave. Card motion p95 19; filters 20–24 including an occasional long frame (W74: 19 and 19–21). Rapid reversals retained the final selection. Open 40 first / settled 129 / 1,039, drag feedback p95 15, tab switch 37 (W74: 132 / 1,037, 17, 47). The drag uses real files through the app’s event router, not Finder. Already registered 10 / 5,000 session indexes showed rows in 404 / 597 and settled in 1,029 / 1,012 in one comparison; 10 also settled in 482 on another launch. Registration and restored views affect startup; not evidence that the larger index is faster.

Idle CPU, percent of one core, **app / WebContent / GPU process / omp**, one-second samples within 8–10 s windows. No probe frame loop. The original nominally focused run actually had `body` focused; the caret column explicitly focuses the Markdown editor. The background run has no caret.

| Preset | Caret | No caret | Background |
|---|---|---|---|
| Digitization | 1.7 / 2.0 / 1.9 / 0.4 | 1.2 / 1.4 / 1.8 / 1.3 | 0.1 / 0.1 / 0.1 / 0.6 |
| Clean | 1.7 / 2.1 / 1.4 / 0.4 | 1.1 / 1.1 / 0.9 / 1.1 | 0 / 0.3 / 0.1 / 0.6 |
| Technical | 1.3 / 2.3 / 1.4 / 0.6 | 0.7 / 1.9 / 1.0 / 1.6 | 0.1 / 0.1 / 0 / 0.6 |
| Minimal | 1.0 / 1.4 / 0.6 / 0.4 | 0.1 / 0.1 / 0 / 1.4 | 0.1 / 0.1 / 0.1 / 0.6 |

No running CSS animations at rest. The existing field scheduler accounted for the repeating foreground frame requests; Minimal had no repeating field work. No new animation loop or evidence to cut the effects. Chromium’s reduced-motion emulation passed all four layouts; this is not a macOS preference change. Independent CSS checks on the composer counted 9 moving styles and 2 backdrops normally, 0 / 2 with `+motion`, 9 / 0 with `+blur`.

Fixed history: three fast rests, then one normal rest (19 ms frame p95), 1,672 DOM nodes at each. WebContent RSS 511 / 533 / 550 then 619 MB, physical footprint 485 / 495 / 508 then 556 MB. After close and `idle@t0` (one empty session), 627 MB RSS and 528 MB footprint. The reply and control samples were still uncollected together. Separate recovery run, two passes opening successively larger saved histories, 4 s rests, same WebContent PID:

| Saved turns | RSS after close (MB) | Footprint after close (MB) | Reply wrappers / controls left |
|---|---:|---:|---:|
| 2 | 403 | 333 | 1 / 1 |
| 40 | 508 | 402 | 2 / 2 |
| 200 | 621 | 483 | 3 / 3 |
| 2 | 660 | 512 | 4 / 4 |
| 40 | 707 | 512 | 2 / 1 |
| 200 | 733 | 520 | 0 / 0 |

Every closed rest had 349 DOM nodes and zero omp processes, versus one while open. These are bounded snapshots, not one continuously growing file or evidence of a long-term plateau. RSS kept growing despite collection. No retained reply owner demonstrated; no forced GC, reset or lifetime change.

### Reproduce

Use `bun test/perf/run.ts --build prod --label NAME --seconds 3 --runs 'SPECS'`. Give each launch a different label. Add `--no-build` only for the same frontend. Use generated fixtures, one foreground launch at a time. Check viewport, registration, tab count and `proc.json` with the per-run JSON in `test/perf/results/NAME`. Use fresh processes for the two eight-tab runs.

| Comparison | SPECS / options |
|---|---|
| Question pairs | `question-light@t2~md,question-scroll@t2~md` then reverse, then repeat the first order. `~trace` separately. |
| Short layout and queue | `question-tight@t2#technical~md,question-tight@t2#minimal~plain,question-tight@t2#clean~md,question-tight@t2~md,question-tight@t40#technical~plain,queue-actions@t40~md,queue-actions@t40~plain` |
| Input | `open@t200,type@t200~md,type@t200~plain,type-during-stream@t40~md,type-during-stream@t40~plain,type-during-stream@t200~md,type-during-stream@t200~plain,paste-50k@t40~md,paste-50k@t40~plain` with `--seconds 4` |
| Long code and controls | `finish-code-5000@t200,finish-code-5000@t40` and reverse. Separately `finish-prose-200@t40,finish-thinking@t40,finish-prose-1000@t40,tools-200@t40,prose-1000@t200` |
| History | `scroll-read-sample@t200,scroll-read-sample@m200,scroll-fast-sample@t200,scroll-fast-sample@m200,scroll-jump@t200,scroll-jump@m200,scroll-jump@t1000` |
| Busy | `tabs-8@t40~plain` or `tabs-8@t40~md` |
| Views | `open@t40,file-drag@t40,tab-switch@t40,home-3@t0,home-60@t0,startup-10@t0,startup-5000@t0` |
| Idle | `idle-cpu@t40,idle-cpu-blur@t40` with `--seconds 10`, repeat with `#clean`, `#technical`, `#minimal`. Use `idle-cpu-blur@t40` and `--background` for no caret behind Finder. |
| Recovery | `soak-fast@t40,soak@t40,idle@t0` with `--soak-minutes 0.3`; separately `recovery@t0`. |

The remaining targets are in [the performance backlog](../sidenotes/missing-features.md#9-performance-left-by-w25).
