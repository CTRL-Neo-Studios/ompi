# W12 — Focus — plan

Written 7 December 2026. Status: done (W12.0–W12.2, §8). Direction: interface first, commands second
(`AGENTS.md`). The rule this item applies is in `AGENTS.md`, "What earns space".

## 1. The problem

The right sidebar is cramped, and the cause is not its size. ompi shows information because it
exists, not because it matters now. In a session at rest the panel shows, at full volume: a
finished to-do list, context at 12%, a seven-row token table, and a token count the header
already has. The one section about the work in hand, Changes, is pushed off the bottom.

What the code does today:

| Thing | Where | Why it crowds |
|---|---|---|
| The panel's width | `main.css`: `--right: 272px`, fixed | Only an open artifact widens it (`app.vue`, the stage: 360 px or more, dragged) |
| Five text tabs | `ContextPanel.vue`, 12.5 px with 4 px padding | No room for a sixth; each tab is `v-if`, so switching unmounts and reloads it |
| Overview | `side/OverviewPanel.vue`: Jobs, To-do, Context, Agents, Changes, Compact, This session | All open, always, in one scroll |
| The line above the composer | `SessionTab.vue`: agents at work, else the open to-do | Already follows the rule; the panel repeats it and keeps it after it stops being true |

Two wider layouts were considered and dropped: panes with splits and an icon rail spread the
same clutter over the window instead of one column.

## 2. The rule

From `AGENTS.md`: the conversation is the focus; what needs the user interrupts there; what is
live shows on one quiet line by the composer while it is true; everything else is reference,
hidden until asked for and shown one thing at a time.

## 3. Design

### 3.1 The live line (W12.0)

The line above the composer becomes the one place for live state. Parts, in this order, each
shown only while true and each a button that opens its detail:

| Part | Shows while | Reads | Opens |
|---|---|---|---|
| Agents | Agents are working | "2 of 3 agents · reading the config" (as today) | Session › Agents |
| To-do | Tasks are open | "5 of 8 · build on Nitro v3" (as today) | Session › To-do |
| Jobs | Background jobs run | "2 jobs running" | Session › Jobs |
| Changes | The latest turn changed files (W12.D2) | "2 files changed" | Session › Changes |
| Context | Close to compacting (W12.D3) | "Context 64%, compacts at 70%" | Session › Context |

With nothing live the line isn't rendered. Agents no longer hide the to-do; the line shows what
is true, shortened from the right when it doesn't fit.

### 3.2 The side panel as one detail (W12.1)

- Closed at rest. The header's toggle and its shortcut stay; the choice is remembered as now.
- It shows one view: Session (today's Overview), Artifacts, Tree, Browser, Loaded. The tab strip
  goes. The panel's title is the view's name and a menu of the others, with a close button.
  Views open from what they are about: a part of the live line, an artifact card's Open, a tool
  row, `/tree`, `/extensions`, the palette.
- Each view has its own width, dragged at the panel's inner edge and remembered per view: lists
  start at today's 272 px, an artifact at today's stage width. The stage stops being a special
  case in `app.vue` and `ContextPanel.vue`.
- A view stays mounted once opened, so going back to it doesn't reload it.
- `showSideTab` and `showArtifact` become one `openView(view, argument)`.

### 3.3 The Session view, trimmed (W12.2)

- A section with nothing to say isn't rendered (no Jobs, no Agents, no Changes).
- A finished to-do list is one line, "To-do · 8 of 8 done", that opens.
- Context is its number and the dot grid; the breakdown rows open on a click.
- Compact and This session are closed by default, each a line that opens.
- No number is shown twice: the header's tokens and cost become the button that opens Session,
  and This session lists only what the header doesn't.

## 4. What stays

The theme and appearance don't change. Same shell (two sidebars on the ground, one raised panel
between them), same presets, field, type, colours, spacing and motion; the dot grid stays. Rows
and labels reuse what exists (`side-sec`, `kv`, `num`, `set-card`, the composer line's style).
No new dependency: resizing reuses the stage's drag handle.

## 5. Decisions (defaults taken; say to change)

| # | Question | Default |
|---|---|---|
| W12.D1 | Is the panel open at start? | As the user left it; closed for a new install |
| W12.D2 | When do Changes count as live? | Files the latest turn changed, until the next message is sent. All of a branch's changes stay in Session › Changes |
| W12.D3 | When is Context live? | Within 10 points of where omp compacts; at 85% when automatic compaction is off |
| W12.D4 | The left sidebar (a deep session tree, always open) | Not in W12; a later item under the same rule |
| W12.D5 | Splits, a second pane, pop-out windows | Not built |

## 6. Phases

| Phase | Work | Check |
|---|---|---|
| W12.0 | The live line: its parts as one pure function of the session (unit-tested), Jobs, Changes and Context added, each part opening its detail | Unit tests for which parts show and in what order; e2e: a job and a file change appear and go |
| W12.1 | The panel as one view with a title menu, per-view width, views kept mounted, `openView`; the tab strip and the stage special case removed | e2e: open each view from its source; widths persist; switching back doesn't reload; screenshots in both presets, light and dark, against today's |
| W12.2 | The Session view trimmed; the header's numbers open it | e2e: an idle session with a finished to-do list shows three lines and Changes |

## 7. Not in this item

The left sidebar; Memory and Git views (W9, W10), which arrive as views under this rule; the
observations in W13.

## 8. Findings

- **W12.0 (7 December 2026).** The parts are one pure function, `utils/omp/live-line.ts`
  (unit-tested), rendered in `SessionTab.vue`: the first part in full (count and what it's
  about), the rest as short links. Each opens Overview at its section (`#side-<kind>`) until
  W12.1 opens views by name.
- **Changes of the latest turn** are the branch's files changed after the last user message
  (`useSession.turnChanges`). The entries catch up with a sent message only later, so the turn
  before's files are hidden from the moment a message is sent.
- **The compaction point** comes from the bridge's context breakdown, read after a turn once
  context passes half the window: one bridge call per turn past half (`ponytail:` in the code).
- **e2e with gemma4:** a write showed "1 file changed · w12.txt", and clicking it scrolled
  Overview to Changes; a turn that made a to-do list and started a background job showed
  "0 of 2 done · wait · 1 job running"; after the next message the older turn's file no longer
  showed. The context part wasn't seen live (the harness's session stayed near 12%); its rule is
  covered by the unit tests.
- **W12.1 (7 December 2026).** `ContextPanel` shows one view; its header is the view's name
  ("Session", "Artifacts", "Tree", "Browser", "Loaded") as a menu of the others, and a close
  button. An artifact is the `artifact` view, with the stage's own header; Back returns to
  Artifacts. Views stay mounted once shown (`v-show`), so a visited view that loads on each turn
  (Artifacts, Browser) now does so while hidden too; W13.3 deals with Artifacts' loading.
  `openView(view, arg)` replaced `showSideTab` and `showArtifact`. app.vue sizes the sidebar to
  the view shown: `ompi:view-widths` per view, lists from 272 px, an artifact from 45% of the
  window (at least 360), one drag handle for all; the old `ompi:stage-width` is no longer read.
- **e2e:** one panel per session shown; Session at 272, Tree dragged to 420 and still 420 after a
  reload; going back to Session kept its mounted body; an artifact opened at 614 of 1365 px and
  Back returned to Artifacts at 272; Close shut the sidebar. The two-root template first showed
  every session's panel at once (a `v-show` on a fragment does nothing); it has one root now.
- **W12.2 (7 December 2026).** Each section of the Session view is a `SideSection`: its name, a
  summary, open or folded. Live work opens (running jobs or agents, an open to-do list); finished
  work folds to one line ("To-do · 1 of 1 done"), and follows when it changes. Jobs, Agents,
  Changes and Context aren't shown with nothing to say. Context shows its number and dots;
  "What fills it" opens the rows. Compact and This session are folded; This session dropped the
  cost, which the header shows, and the header's tokens and cost now open the Session view
  (Usage stays in the sidebar's foot and This session). e2e: an idle session showed Context,
  Changes and two folded lines; a to-do list finished in one turn showed as "To-do · 1 of 1 done"
  and opened on a click. Open/folded state isn't remembered across launches.
