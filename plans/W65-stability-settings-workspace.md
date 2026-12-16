# W65 · Stability, Settings and the workspace

Work in order. Keep the conversation in front. Failures and decisions belong in the conversation, running work gets one quiet line, and reference material opens on request.

## W65.1 · Stability and performance

- Profile the native macOS window: distinguish the app, WebContent, GPU and omp. Measure idle CPU and memory with the composer in front, then compare hidden and active work. Preserve caret response and the idle drift people chose.
- Remove unnecessary work in cached sessions. A hidden display should not keep a clock running. On return it must show the right elapsed time, browser page and draft. Jobs and sessions themselves keep running.
- Check new, saved and long sessions. Empty views must not report a failure before there is a file to read, repeat expensive reads with no result, or replace fresh content with an old reply.
- Revisit the [W25 measurements](W25-performance.md) for repeated streaming, typing, scrolling and switching tabs. Distinguish a short sample from a sustained memory trend. Confirm performance in a production frontend before claiming a release improvement.
- Close remaining native checks from the roadmap, starting with the shell, composer, browser, terminal and recovery after failures. Keep platform-specific and external write checks explicit.

### First pass · idle sessions and empty Artifacts

Three conversations parked behind Home used to keep six repeating timers for the browser activity dot and the loop countdown. In a Chromium timeline the same three now have none of those timers. Opening an unsaved session's Artifacts shows the empty state. A saved session without artifacts skips history replay. A CSV added to the catalog showed its preview and version, then disappeared on reload after removal.

Native macOS development app, Digitization, focused editor, 40 turns, 30 seconds per run. CPU is summed across the app, WebContent, GPU and omp as a percentage of one core. Memory is WebContent resident size, not JavaScript heap.

| Run | CPU | WebContent start → end | Animation frame requests |
|---|---:|---:|---:|
| `idle-cpu@t40` | 10.0% | 551 → 550 MB | 302 from the composer field |
| `idle-cpu@t40+field` (field disabled) | 5.0% | 553 → 553 MB | 0 |

This isolates the cost of drawing the field, not the effect of removing the timers.

### Composer field · idle drift

After five seconds without input, the settled glow draws four times a second instead of ten. The blobs continue moving at the same speed. Typing, changing a selection or moving the pointer over an unfocused composer interrupts the wait.

Same native idle measurement as above. The production frontend runs with a debug Rust host. The two production cases ran in sequence, so their memory readings aren't a comparison of the field's footprint.

| Run | CPU | WebContent start → end | Animation frame requests |
|---|---:|---:|---:|
| Development, optimized | 7.4% | 547 → 546 MB | 139 |
| Production frontend, optimized | 7.0% | 445 → 449 MB | 140 |
| Production frontend, field disabled | 5.7% | 501 → 501 MB | 1 |

Typing in the Markdown composer (`type@t40~md`) ran at 59.9 fps, with 14.7 ms from scheduled key to next frame at p95.

### Sustained streaming · partial recovery

A reply now rechecks the unfinished Markdown block instead of splitting all the text again. With 30,000 characters arriving 50 at a time, that cuts the text scanned by the splitter from 9,015,000 to 92,334 characters. This is less work, **not** evidence of a fix for the [W25 memory growth](W25-performance.md#67-w253-the-full-suite-and-the-soak-9-december-2026).

Native macOS, production frontend with debug Rust, Digitization, focused. Six cycles in a 40-turn session: a synthetic Markdown reply at 200 deltas/s for 20 seconds, then 10 seconds idle. The replies aren't added to the saved history. Every cycle reached settlement, cleared the live reply and returned to 1,147 DOM elements. After the sixth, the tab closed and an empty session sat idle for 15 seconds.

| WebContent, MB | First rest | Third rest | Sixth rest | After close, empty session |
|---|---:|---:|---:|---:|
| Resident size (`ps`) | 510 | 646 | 830 | 842 |
| Physical footprint (`top`) | 437 | 537 | 682 | 655 |
| Physical footprint without per-delta User Timing | 438 | 537 | 681 | 652 |

- The sixth reply reached a sampled physical footprint of 1,078 MB. Much of that came back on settlement, but the idle footprint grew **245 MB** between the first and last rests. Closing the tab did not return it to the first rest's level. Physical footprint and RSS are different measures, not quantities to add.
- Both runs held 60 fps. Frame p95 was 18 ms with timing spans and 19 ms without. The unmodified three-cycle baseline grew 218 MB in RSS; the new run grew 195 MB over its first three cycles. The growth is still present.
- Chromium's collected JS heap measured 63–67 MB after four shorter replies. That cannot establish what WebKit retains. Disabling the field, text fade or blur individually did not eliminate growth during a reply.
- Repeat with `bun test/perf/run.ts --build prod --runs 'soak@t40,idle@t0' --soak-minutes 3`. Use `soak@t40+spans` for the control without per-delta timing. The report gives peak and post-rest RSS for each cycle. Sample the matching WebContent PID separately for physical footprint.

### Native memory retention

The visible conversation returned to the same size, but WebKit still held detached content. A separate allocation sample counted 111 table elements after one reply, 235 after three, and 235 after closing the tab. The count of laid-out text objects stayed at 616 during the first three rests. Heap inspection paused rendering for over a second; those runs aren't timing evidence.

Static Markdown now uses ordinary HTML elements with the same Nuxt UI styles instead of a component for each paragraph, list item and table cell. The same six-cycle native workload, including a switch to an empty session:

| WebContent, MB | First rest | Third rest | Sixth rest | Growth between rests 1 and 6 | After close |
|---|---:|---:|---:|---:|---:|
| Physical footprint, before | 437 | 537 | 682 | 245 | 655 |
| Physical footprint, after | 461 | 516 | 626 | 165 | 603 |
| Resident size, after | 517 | 597 | 742 | 225 | 758 |

Idle growth was 80 MB lower in this comparison. The sixth reply still reached 1,068 MB during streaming. The run held 59.9 fps with a 19 ms frame p95 and 1,147 elements at rest.

The soak now reports how many sampled reply elements and unrelated control objects are still uncollected after each rest. Both reached six out of six. This is consistent with delayed collection, not proof of an application leak. Collection varies between launches: in two accelerated runs of the same earlier build, two of ten reply elements survived in one and all ten in the other. Compare runs with similar collection behavior. No forced collection in the app.

### Long-running recovery

The idle footprint did not keep growing by a fixed amount per reply. In a focused macOS window, the last ten rests of a 30-reply run stayed between **455 and 465 MB**. WebKit collected all sampled reply wrappers at nine different rests, most recently after reply 27. Only one wrapper and one unrelated control remained after reply 30. No forced collection or renderer restart.

Production frontend, debug Rust, Digitization, 40 saved turns. Each synthetic reply delivers the same 4,000 deltas, then disappears at settlement without adding history. `soak-fast` delivers them in 2 seconds and rests 4 seconds; the usual `soak` takes 20 and 10. Faster delivery paints fewer intermediate states. Every rest returned to 1,147 elements.

| WebContent, MB | Sampled peak including settlement | Last rest, physical footprint | After close, physical footprint | Last rest, RSS | After close, RSS |
|---|---:|---:|---:|---:|---:|
| 30 accelerated replies, focused at every rest | 1,617 | 465 | 426 | 572 | 574 |
| Separate launch, 30 accelerated replies | 1,629 | 433 | 377 | 533 | 538 |
| Same renderer as the row above, 6 normal-paced replies | 814 | 418 | 382 | 596 | 597 |

After each batch the tab closed and an empty session sat idle for 15 seconds. Both batches in the second launch ended unfocused. Its last ten accelerated rests ranged from 428 to 494 MB. The normal-paced batch ran at 60 fps, frame p95 18 ms. Each launch had a single WebContent PID throughout.

These are observed ranges, not a ceiling. In an initial stress run with only 1.25 seconds of rest, collection of all the sampled wrappers and controls first occurred at reply 19. RSS then rose only 7 MB over the next four replies, but the physical footprint was still 678 MB after close. Short rests can include large transient peaks. This check doesn't bound a growing saved transcript or rule out other leaks.

Repeat: `bun test/perf/run.ts --build prod --runs 'soak-fast@t40,idle@t0,soak@t40,idle@t0#digitization' --soak-minutes 3`. The runner records physical footprint alongside RSS each second in `proc.json`. Check the WebContent PID and focus before comparing runs. Per-cycle stream peaks exclude settlement; the table uses the whole workload.

### Live browser across tabs

The live page follows its session. Switching away hides it without closing it. Returning restores the sidebar or floating preview, unless you hid the preview for this turn. Folding the sidebar hands the page back to the preview. A late menu snapshot cannot hide a page that has moved elsewhere.

Checked in the macOS app with two live pages: both session directions, a tab without a session, sidebar expansion and folding, eight rapid switches, Hide, and turn completion. Also checked the title when WebKit supplied it after navigation.

The preview stays inside the sidebar as it opens, without shrinking the page. Checked mid-animation on macOS when expanding the floating preview, returning to its tab, and reopening after folding.

### Development hot reload

A hot update could give the same running conversation a second session object and clear the composer. Reproduced both in the browser harness, though not the occasional “No session for tab” error itself. The pane now receives its session directly rather than looking it up again. Hot updates keep the same open sessions and their unsent drafts. A full reload still restores saved conversations, not drafts.

Checked with two sessions and different drafts, switching back to the hidden one, updating during a live local reply, closing a tab before an update, and restoring the saved reply on a fresh load.

## W65.2 · Settings and project management

Settings stays a reference view. Personal, Workspace, Tools and System group the sections. Search shows current local preferences, keyboard shortcuts, custom modes and projects, including hidden projects and folder tags. Use ↑ and ↓ to pick a result, Enter to open it and Escape to clear the search. Back to results keeps the query and selection. The back arrow returns to the session or Home.

Appearance previews Minimal, Clean, Digitization and Technical in the current colours. Day and night palettes are side by side. Palette management, folded work details and composer suggestions expand in place. No existing preferences need resetting.

Projects shows each folder and its tags. Make main changes where new sessions start. The editor explains what changes for open sessions and prevents removing a folder they're working in. Removing a folder from a project doesn't delete its files.

Checked in the browser harness at 360 and 1280 px, including reduced motion, keyboard navigation, a main-folder change with an open session, and restoring preferences and project edits after a reload.

## W65.3 · Artifacts and workspace

Files stay beside the conversation. Open the card in a reply to see the file, or use its code button to go straight to Source. The filename above the editor switches between open files and leads back to All artifacts. Filter the catalog by title, filename or kind. Only nearby tiles load thumbnails, and HTML pages run only while shown.

Switching between Preview and Source keeps your text and place. Folding the sidebar, going full width or visiting another session doesn’t close the file. The status line distinguishes pending edits, saving, saved and earlier read-only versions. Latest returns to the current file; Restore makes an earlier version current again.

If the file changes under an edit, ompi keeps both versions and leaves yours on screen. Failed saves keep the tab open with Retry. These cases mark the file’s tab so you can return to it.
