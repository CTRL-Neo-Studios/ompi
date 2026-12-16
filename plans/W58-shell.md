# W58 — A new shell — plan

Written 13 December 2026. Status: decisions agreed as proposed on 13 December; built the same day
(W58.1–W58.4), seen in the e2e harness in a browser and in the native window on macOS (§6).
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space".
Asked for by the user on 13 December, as the answer to the tabs exploration
(`sidenotes/tabs.md`, shape A). The user's words and first answers are in
`sidenotes/projects-and-shell.md` §3 and §5.

## 1. What it is for

- **Moving between open sessions without the left panel.** The views that are open show as tabs
  across the top: quiet, without borders, fading at the row's ends. They must not take attention
  from the conversation.
- **One place for what the right panel shows.** A strip of icons at its edge switches its views
  and holds its open tabs. The view menu goes. The strip is always there; folding hides the
  panel and leaves the strip.
- **The conversation stays the focus.** The middle is the Contents Panel, the only one in the
  foreground. The left and right are Informational Panels, in the background.

Settled by the user on 13 December: a top tab is an open session, Home or Settings; the strip
always shows and switches the views in place of the menu; a tab's hover label has its title and
one action, the X; folding hides the panel and leaves the strip.

## 2. What there is

### 2.1 The shell (`app/app.vue`, `app/assets/css/main.css`)

- Three columns: two sidebars on the ground and one raised panel between them
  (`plans/UI-OVERHAUL.md` §3). So the Contents Panel and the two Informational Panels are already
  drawn as the user describes, in the Default and Minimal layouts. Technical draws the panel flat,
  on purpose.
- No top row on macOS. The window's buttons sit over the left sidebar's top (36 px of room), or
  left of the header when that sidebar is folded. On Windows a 32 px bar is above everything,
  empty but for the window's buttons (W27).
- A hidden sidebar's column shrinks to an 8 px margin. Under 1000 px of width one sidebar shows,
  under 720 px never the left.

### 2.2 The views (`useTabs.ts`)

- A view is Home, a session or Settings. Up to eight recently shown stay mounted; an older quiet
  one is dropped by itself and the sidebar opens it again. Four omp processes stay running
  besides the busy ones. The views are saved across launches.
- ompi began with a tab strip and removed it (UI-OVERHAUL D1). The keys stayed: ⌘W closes the
  view, ⌘⇧T reopens it, ⌘1–9 go back through views by how recently they were shown, Ctrl-Tab steps
  the same way.
- Each view knows its session's state (`statusOf`): working, waiting on the user, planning.

### 2.3 The panel's header (`SessionHeader.vue`)

The left sidebar's button, `project / Title` with their menus, the Plan badge, "Compacting…",
the switch for tool calls, tokens and cost, and the right sidebar's button (⌘\\).

### 2.4 The right sidebar (`ContextPanel.vue`, W12, W20)

- Its head holds a menu of nine views (Session, Agents, Artifacts, Outline, Browser, Loaded,
  Memory, Git, Terminal) and the views plugins bring.
- Beside the menu, only while something is open, a row of tabs: artifacts, pull requests,
  commits, files' changes and issues (each closes, has a right-click menu and a mark when it
  waits on the user), omp's browser tabs (W20.D6), plugin views.
- Then "Use the whole width" and an X that closes the panel.
- While a tab is open every tab and the view have one width, the stage's (W20.D3), so the row of
  tabs stays put under the pointer. Without tabs each view has its own width.
- Keys: ⌘⌥→ and ⌘⌥← step through the tabs, ⌘⌥W closes one, ⌘⇧F takes the whole width.
- The sidebar shows only for a session; Home and Settings have none.

## 3. Design

### 3.1 The four parts

```
┌──────────────────────────────────────────────────────────────┐
│ ● ● ●        tab   tab   this tab   tab   +                  │  top: on the ground
├───────────┬───────────────────────────────┬────────────┬─────┤
│ projects  │ project / Title        12k ▣  │ Git        │  ◻  │
│ sessions  │                               │            │  ◻  │  views
│           │   the conversation            │            │  ◻  │
│           │                               │            │  ─  │
│           │   ┌ composer ─────────────┐   │            │  ○  │  open tabs
│           │   └───────────────────────┘   │            │  ○  │
└───────────┴───────────────────────────────┴────────────┴─────┘
  left: ground      Contents Panel: raised    right: ground  strip
```

| Part | Change |
|---|---|
| Top | New: a row of tabs (§3.2) |
| Contents Panel | None. Its header stays (W58.D5) |
| Left panel | None |
| Right panel | Its head loses the menu, the row of tabs and the X; the strip takes them (§3.3) |

### 3.2 The top row

- **Where.** A row across the window, on the ground: 36 px on macOS, with the window's buttons at
  its left; on Windows the 32 px bar that is there already. The left sidebar's room for the
  buttons goes into the row.
- **A tab** is one open view, in the order opened. It shows the view's title and nothing else:
  small, in the muted text colour, no border and no fill. The one shown has the brighter text
  colour, still without a box.
  - Hovering shows an X. A middle click closes too.
  - A right-click has Close, Close the others, and for a session what its title's menu has now
    (Rename…, Copy title, pin, export).
  - Its tooltip is `project / Title`.
- **Marks.** A session that waits on the user (an approval, a question, a plan) has a dot in the
  warning colour. One that is working has a dot that moves quietly. Otherwise none.
- **The ends fade.** The row's two ends dissolve into the ground. With more tabs than fit, the
  row scrolls sideways under the fades and brings the tab shown into view.
- **A `+`** after the last tab opens Home (⌘T does that now).
- **Dragging.** The row's empty part drags the window, as the header does.
- **A tab stays until it is closed** (W58.D3). Views are no longer dropped by themselves. The pane
  of a tab beyond the eight most recent is taken out of the page and put back when it is shown,
  as a restored tab's is now. The cap of four running processes stays.
- **Keys.** ⌘1–9 go to the first to ninth tab (W58.D4). Ctrl-Tab stays by recency. ⌘W and ⌘⇧T
  as now.

### 3.3 The right strip

- **Where.** A column 40 px wide at the window's right edge, on the ground, without a border,
  for every session (W58.D7).
- **The views.** One icon each, from the top, in the menu's order. A tooltip names the view and
  its key. The one shown is lit.
  - A click shows the view, opening the panel if it was folded.
  - A click on the view that is shown folds the panel (W58.D6).
  - The views plugins bring share one icon, there only when a plugin brings one; it lists them.
- **A separator**, only while a tab is open.
- **The open tabs.** One icon each: the artifact's kind, a request's or an issue's state in its
  colour, a commit, a file's change, a globe for omp's browser tab, a plugin view's own.
  - The mark for "waits on you" sits on the icon, as now.
  - A click shows the tab, opening the panel if it was folded.
  - Hovering, or keyboard focus, opens a small label to the icon's left: the title, what it is
    ("open", "commit", "omp's browser tab"), and the X. The pointer can move into the label to
    press the X.
  - Right-click a browser tab to close it, close the other browser tabs, copy its address or open a web address in your browser. File tabs keep Close, Close the others and Show in Finder.
  - More tabs than the height holds: this part of the strip scrolls.
- **Folding.** The panel's column closes; the strip stays. ⌘\\ and the header's button fold and
  unfold (W58.D6).
- **The panel's head.** The name of what is shown, and "Use the whole width" while a tab is
  shown. No menu, no X.
- **Widths.** Each view keeps its own width, with tabs open too; a tab has the stage's. W20.D3
  made them one so the row of tabs wouldn't move under the pointer; the strip doesn't move.
- **Narrow windows.** The strip shows at every width. The rules for which panel shows stay.
- **Reach.** The strip is a vertical toolbar: Tab reaches it, the arrow keys move in it, every
  icon has a name for a screen reader. The side keys stay as they are.

### 3.4 What it changes in earlier decisions

| Decision | Was | Becomes |
|---|---|---|
| UI-OVERHAUL D1 | No tab strip | A quiet one across the top |
| W12 §3.2 | The view is chosen from a menu in the sidebar's head | From the strip |
| W20.D3 | One width for every tab while a tab is open | Each view its own |
| W20.D8 | The tab shown keeps its name, the others shrink to icons | Every tab is an icon; the name is in the hover label and the panel's head |

### 3.5 The levels (`AGENTS.md`)

- The top row and the strip are **reference**: what is open, and ways to it. They carry a mark
  when something **needs the user**, and a quiet one for **live** work in another session.
  Nothing else moves in them.
- The conversation, and what needs the user in it, is unchanged.

## 4. Decisions (agreed as proposed, 13 December)

| # | Question | Proposed | The other way |
|---|---|---|---|
| W58.D1 | The top row with one tab open | Always there: nothing jumps when a second opens, and both systems need the row's room for the window's buttons. On macOS the conversation loses 28 px of height | There only from two tabs |
| W58.D2 | Where the tabs sit in the row | From the Contents Panel's left edge, left to right, so a tab keeps its place when another opens or closes | Centred over the window |
| W58.D3 | An old tab | Stays until closed; its pane leaves the page beyond the eight most recent | Dropped by itself, as views are now |
| W58.D4 | ⌘1–9 | The first to ninth tab, as the row shows them | By how recently shown, as now |
| W58.D5 | `project / Title` in the panel's header | Stays: the project's and the title's menus live there | The title leaves the header; the tab is the title |
| W58.D6 | The button that folds the right panel | The header's, which is there now (⌘\\), and a click on the lit view | A button of its own in the strip |
| W58.D7 | The strip on Home and Settings | Not there: its views are about a session | There, dimmed |
| W58.D8 | Telling apart tabs of one kind (three documents are three same icons) | The icon alone, as asked; the hover label and the panel's head name it | The title's first letter on the icon |
| W58.D9 | The Technical layout's flat panel | Stays flat: that layout has no raised panel by design | Raised, as in the other two |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W58.1 | The right strip: views, tabs, hover labels, folding; the sidebar's head down to a name | The harness in a browser: each view from its icon, a tab's label and X, folded and back, the side keys; pictures of each for the user |
| W58.2 | The top row: tabs, marks, the fading ends, `+`, closing, menus | The harness: open, close, overflow, a session waiting on the user marked. The native app on macOS: the window's buttons, dragging by the row |
| W58.3 | Tabs stay until closed; panes beyond eight leave the page; ⌘1–9 | Tests on `useTabs`; twelve tabs open in the harness |
| W58.4 | The three layouts, narrow windows, reduced motion; README, the catalog, Settings › Shortcuts | The full checks; pictures in each layout |

The strip comes first: it stands by itself and replaces the most.

**Not in W58:** dragging tabs into another order; two tabs side by side (tabs.md's shape B); a
sidebar tab moved to the top row; a switch that hides the row; the living composer (W59). The
top row on Windows can't be seen from here: what isn't seen goes to the backlog, as W27's did.

## 6. Findings

Seen in the e2e harness (a real omp, gemma) in a browser at 1400, 1300 and 900 px:

- **The strip.** Nine view icons, the separator and one icon per open tab. A view's icon opened
  the folded panel on that view; a click on the lit tab folded it, the columns going to
  `248px 1112px 40px`, the strip staying at the window's edge; a second click brought it back.
  Hovering a tab's icon opened its label ("Tabs poem ×"). Delete on a focused tab's icon closed it
  and the panel showed its view again. The panel's head names what is shown ("Session", "Tabs
  poem").
- **The top row.** Tabs in the order opened, from the panel's left edge; at 900 px, with the left
  sidebar hidden, after the window buttons' room. More tabs than fit scroll under the fading ends.
  The right-click menu had Close, Close the others, Rename…, Copy title, Pin, Export as a page…,
  Share a link…, Copy as text. A session sent a prompt and left had the moving dot. Home and
  Settings have the row and no strip (W58.D7).
- **Tabs stay.** Ten tabs open: ten in the row, eight panes in the page. ⌘1 showed the oldest, a
  parked one, with its conversation; ⌘3 showed the third.
- **The layouts.** Technical and Minimal: the row and the strip on the ground, as in Default.
- A right-click on a tab first selected a word of its title (WebKit selects the word under the
  pointer); the row no longer lets its text be selected.
- **Changed in passing.** The perf probe closed a stage with the old tab's X; it now sends Delete to
  the lit tab's icon (`utils/perf/probe.ts`). Settings › Shortcuts says "tab" for ⌘W, ⌘⇧T and
  Ctrl-Tab.
- **The native window** (the dev build on macOS): the traffic lights sit in the row, level with the
  tabs' titles (moved from 16 to 11 px from the top, `lib.rs`). A drag over the left sidebar's top
  moved the window 80 px, and a drag on the row's own left edge moved it back.
- **Not seen:** Windows, where the row lies under decorum's bar and its buttons take the right end
  (the catalog, §16).
