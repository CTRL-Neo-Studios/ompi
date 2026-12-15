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

Typing in the Markdown composer (`type@t40~md`) ran at 59.9 fps, with 14.7 ms from scheduled key to next frame at p95. Next: measure memory through long replies and recovery. Check the live browser overlay across tab switches and investigate the “No session for tab” seen during development hot reload, not on a fresh load.

## W65.2 · Settings and project management

- Make preferences easy to find, with clear grouping, search, current values and a way back. Keep less common options close to the setting they affect, not permanently expanded.
- Make project names, primary folders, additional folders and tags easy to review and change. Show what a change means for open sessions before it is applied.
- Carry the four layouts and palette choices through Settings without changing existing preferences. Check keyboard navigation, narrow windows, reduced motion and persistence after a restart.

## W65.3 · Artifacts and workspace

- Improve the path from a file in a reply to its preview, tab and editor. Preserve selection, scroll position and edits when moving between the conversation, sidebar and full view.
- Make it clear which version is open, whether edits are saved and when omp has changed the same file. Never replace unsaved work silently.
- Check large catalogs, multiple open files, slow previews and returning to a session. Keep previews cheap when closed and keep the conversation usable while editing.
