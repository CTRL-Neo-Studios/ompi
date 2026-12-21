# W75 — Performance after the flavor pass

Status: agreed as proposed, not built. Follows [W74’s native comparison](W74-inspira-ui-flavor.md#native-comparison-for-the-performance-pass), [W65’s recovery measurements](W65-stability-settings-workspace.md#long-running-recovery) and [W25’s performance pass](W25-performance.md#67-w253-the-full-suite-and-the-soak-9-december-2026).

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
