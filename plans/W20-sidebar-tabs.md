# W20 — Sidebar tabs — plan

Written 9 December 2026. Status: done, 9 December 2026 (§6). The decisions (§4) are the proposed
defaults the user agreed to, with D7 and D9 settled by what W20.0 and W20.1 found.
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space". Asked
for by the user in two steps: "a better browser window thing" (omp opens two tabs, ompi's one
preview can't show them; "an ideal solution would be something like tabs"), then, after the three
drawings of a tab-based ompi (`sidenotes/tabs.md`, `plans/mockups/ui-direction.html?layout=c`),
"I kind of like the sidebar tabs idea". Builds on W12 (the side panel as one view), W13.4 (omp's
browser tabs listed), W14 (the stage) and W19 (the catalog).

## 1. What it is for

The right sidebar shows one thing. Two kinds of thing outgrow that:

- **Artifacts.** One can be on the stage. Opening a second replaces the first, so comparing a
  document with the table it describes means going back and forth through the catalog.
- **omp's browser.** omp can hold several tabs. The Browser view lists them as text and shows one
  picture, the newest screenshot of any of them (W13.4), without saying which tab it is of.

Tabs in the sidebar hold what is open, one shown at a time: the view the sidebar shows today,
each artifact opened, each of omp's browser tabs. The rest of the window stays as it is.

## 2. What omp gives a host

| What | Where | Known |
|---|---|---|
| The tabs omp manages now | `tab-supervisor.ts` `listTabs()`: name, address, title, target, backend kind, persist. The bridge's `browser.tabs` already returns them | Used since W13.4 |
| A picture of one tab | A screenshot is taken by `runInTab`, which needs a tool session; an extension has none (W13.0 (c), omp 19.4.5) | **To probe again** on 19.4.9: `getTab(name)` hands back the tab's session and its browser handle |
| Which tab a screenshot in the conversation is of | W13.0 (c) found the transcript doesn't say. In 19.4.9's source the `browser` tool's result details carry the tab's `name` and its `screenshots`; code run in `eval` leaves `browser` status events | **To probe**: whether the name reaches the session file, for both tools |
| A tab opening or closing | Nothing ompi listens to; the list is read when a turn settles | **To probe**: an event, or reading the list as browser calls end |
| Closing a tab | `releaseTab(name)` | **To probe**: whether the bridge may call it, and what omp's own run makes of it |

Artifacts need nothing new from omp: their files, versions and previews come from ompi's host.

## 3. Design

| What | Level | Where |
|---|---|---|
| The view the sidebar shows (Session, Artifacts, Tree, Browser, Loaded, Memory, Git) | Reference | The first tab, named for the view, with today's menu of the others. Alone, it is the header as it is today: no strip |
| An artifact the user opened | Reference, asked for | A tab with its kind's icon and its title; the stage is its content. Several can be open |
| A browser tab omp holds | Live | A tab with the page's title, there while omp has it; its content is that page's picture, address and title |
| A tab that needs the user (a page's errors, a document's comments waiting on them) | Needs the user | A mark on the tab; nothing new in the conversation |

### 3.1 The strip

- It shows only while something besides the view is open. Close the last artifact, and omp its
  last tab, and the sidebar's header is today's again.
- The view's tab comes first and can't be closed. Artifacts follow in the order they were
  opened, then omp's browser tabs in omp's order.
- The tab shown keeps its whole name. The others give way first, down to their icons; past that
  the strip scrolls. (Drawn in the mockup: four tabs are tight at 440 px.)
- The sidebar's close button stays at the strip's end.

### 3.2 Artifacts

- Opening an artifact, from its tile, row, link in a reply, or the catalog, opens its tab, or
  shows the one it has. The first artifact a turn makes still opens by itself and is shown, as
  today (ARTIFACTS D5); later ones in the turn get a tab without taking the view.
- A tab's close button closes the tab. The artifact stays in the catalog.
- Stages stay as they were left while their tabs are open: version, source or preview, scroll,
  the comments column. A page runs only while its tab is the one shown.
- The whole-width switch (W14.6) applies to the sidebar with its strip, whichever tab is shown.

### 3.3 omp's browser tabs

- Each tab omp holds gets a tab, appearing and going as omp opens and closes them. A new one
  doesn't take the view, and doesn't open the sidebar.
- Its content: the page's picture, its address and title, Open in your browser, and, when the
  picture came from the conversation, where it was taken. What the picture is depends on W20.0:
  live if the bridge can take one without disturbing omp, else the newest screenshot of that tab,
  else the address and title with "No picture of this tab yet".
- A browser tool row in the conversation opens the tab it used, where the row says which.
- The Browser view, under the first tab, keeps what belongs to the browser as a whole: the pages
  visited in this session and the switch that shows omp's browser in a window. Its one screenshot
  and its list of tabs go, replaced by the tabs.

### 3.4 Width and keys

- With only the view, the sidebar is as wide as that view, as today (W12). With a strip, it has
  one width for every tab, the stage's, so the strip doesn't move under the pointer when another
  tab is picked. Dragging the edge sets that one width.
- Keys, listed in Settings › Shortcuts: next and previous sidebar tab, close the tab shown.
  The stage's own keys (W14.6) act on the artifact whose tab is shown.

## 4. Decisions (taken 9 December 2026: the defaults, as proposed)

| # | Question | Taken |
|---|---|---|
| W20.D1 | What the first tab is | The view, with its menu: one tab for Session, Artifacts, Tree and the rest. The other way: each view a tab of its own, which fills the strip with things nobody opened |
| W20.D2 | When the strip shows | Only while an artifact or a browser tab is open. The other way: always, a row for one tab |
| W20.D3 | The sidebar's width | One width while there is a strip; each view's own while there is none. The other way: each tab its own width, and the strip moves when tabs change |
| W20.D4 | How many artifacts stay open | Each in its own tab, kept as left, up to six; a seventh closes the one shown longest ago. The other way: one tab that the next artifact replaces unless pinned, as editors do |
| W20.D5 | What stays mounted | Every open artifact's stage, hidden, so going back to one doesn't load it again (as W12 does for views); only the shown page runs. The other way: only the shown one, loaded again each time |
| W20.D6 | Closing a browser tab | Close releases the tab in omp, not just its sidebar view. Close other browser tabs affects only that session’s browser tabs. Closing other workspace tabs leaves browser tabs running. |
| W20.D7 | A browser tab's picture | The newest screenshot of that tab, from the conversation (W20.0 (b): a live picture costs omp; see §6). The other way: a live picture, which needs a capture omp offers a host |
| W20.D8 | Too many tabs | Give way to icons, then scroll. The other way: a menu of the ones that don't fit |
| W20.D9 | Keys | ⌘⌥→ and ⌘⌥← for the next and previous tab, ⌘⌥W to close the one shown; ⌘⇧F, the whole width, moved from the stage to the strip. ⌘⌥] and ⌘⌥[ were proposed and can't be bound (§6) |
| W20.D10 | What is remembered | The open tabs of a session, while the app runs. The other way: saved with the session's view, back after a restart |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W20.0 | Probe: (a) which tab a browser result and its screenshot belong to, in the session file, for the `browser` tool and for `eval`, with gemma opening two tabs; (b) whether the bridge can take a tab's picture itself through `getTab`, per backend, what it costs and whether omp's run notices; (c) how to hear a tab open and close; (d) whether the bridge may release a tab; (e) the cost of several stages kept mounted: memory and long frames with a long document, a 50,000-row table and a page open together; (f) the strip at 360, 440 and 600 px with two to eight tabs | Findings in §6; D6 and D7 settled |
| W20.1 | The strip and artifact tabs: the tabs of a sidebar as a model (open, show, close, which is shown next, the cap), several stages, the width rule, the whole width, the keys | Unit tests (the model); e2e: open three artifacts, switch, each as left; close one; a page runs only while shown; the strip goes with the last tab; widths; keys |
| W20.2 | omp's browser tabs as tabs: the picture W20.0 allows, tabs following omp's, a browser row opening its tab, the Browser view trimmed | Contract test (what the bridge returns); e2e with gemma: two tabs opened, each with its own picture; one closed by omp goes |
| W20.3 | Marks on tabs that need the user; Settings › Shortcuts; README, the backlog, W13's note on one screenshot; the mockup's note | e2e: a page's error marks its tab; docs read against the app |

## 6. Findings

- **W20.0 (a), which tab a picture is of (probed, omp 19.4.9).** gemma4 opened tabs "one" and
  "two" in one `eval` cell and took a screenshot of two, then of one. The session file keeps
  each browser call as a status event of its cell (`details.cells[].statusEvents[]`, `op:
  "browser"`), and the detail names the tab: `open one https://example.com/`,
  `two.screenshot({"fullPage":true})`, `one.screenshot(…)`, `close one`. The images come in
  the result in the same order as the `screenshot` events. So the k-th image of a result is the
  picture of the tab named in its k-th `<tab>.screenshot(` event. Ceiling: a picture made in a
  `tab.run(…)` body, or any other image the cell prints, has no event of its own; those stay
  unattributed. omp's `browser` tool, where a model calls it directly, has the tab's `name` and
  its `screenshots` in the result's details (source, not probed).
- **W20.0 (b), a live picture.** omp's only way into a tab is `runInTab`, and what it costs omp
  rules it out (source, `tab-supervisor.ts`): a run refreshes the tab's idle clock, so a tab
  ompi looks at is never closed as idle; it resumes a settle-frozen page; and while it runs, a
  call omp makes on the same tab fails with "Tab is busy". So D7 is the newest screenshot per
  tab.
- **W20.0 (c), tabs opening and closing.** No event reaches ompi. A tab opens and closes in a
  browser call, which ends as a tool result with its status events, so the list is read again
  when such a result arrives and when a turn settles. omp also closes tabs idle for
  `browser.idleCloseSec` (30 minutes by default) on a timer between turns; such a tab stays in
  the strip until the next read.
- **W20.0 (d), releasing a tab.** Closing a tab interrupts any browser action running in it. A page borrowed from a personal browser is detached, not closed.
- **W20.0 (e) and (f).** The cost of six stages kept mounted wasn't measured; six is the cap
  (D4), and a page's frame exists only while its tab is shown, so at most one page runs. The
  strip was looked at in the harness at 614 px with six tabs: the shown one whole, the others
  down to their icons.
- **W20.1, the strip and artifact tabs.** `utils/side-tabs.ts` holds the model (open, the cap,
  which tab shows after a close, stepping round), unit-tested. `ContextPanel` keeps a stage per
  open artifact, hidden but mounted; the view's tab opens its menu while shown and shows the
  view otherwise. The stage lost its back arrow, and its whole-width button and ⌘⇧F moved to
  the strip. A page reloads when its tab is shown again (its frame goes while hidden). e2e in
  the harness: three artifacts opened from the Artifacts view, each its own tab; a page set to
  Source kept it across switches; only the shown page had a frame; one width (614 px) for
  every tab and the view; ⌘⌥→, ⌘⌥← round the view and the tabs; ⌘⇧F took the whole width with
  the view shown; a seventh artifact closed the one shown longest ago, not the first opened;
  ⌘⌥W closed the shown tab and showed its neighbour; closing the last took the strip away, the
  width back to the view's (360 px) and ended the whole width; a turn that made two artifacts
  showed the first and opened the second behind it. Found on the way: two view requests in one
  tick reached the panel as the last alone; the panel now handles each as it is made. ⌘⌥] and
  ⌘⌥[ can't be bound: Nuxt UI's `defineShortcuts` matches a chord with ⌥ by key code, and a
  bracket's code (`BracketRight`) isn't the `]` it is given.
- **W20.2, omp's browser tabs.** `browserActivity` (insights.ts) pairs each result's images with
  its `<tab>.screenshot(` events and keeps the newest picture per tab name, unit-tested with two
  tabs in one cell and with omp's `browser` tool. `ContextPanel` reads omp's tab list when a
  turn settles and when a browser result lands; each tab is a strip tab with a globe, the page's
  title, and, where two tabs share a title, omp's name for each before it. Its content
  (`BrowserTabView.vue`) is the title, the address, Open in your browser, the picture through
  `OmpImage` (a saved screenshot is a blob reference, which the old Browser view put straight
  into a `data:` address; read in the code, not seen), and "Show where it was taken". The
  Browser view keeps the window switch and the pages
  visited. A `browser` tool row opens the tab it names. e2e with gemma4: tabs "one"
  (example.com) and "two" (example.org) appeared as two tabs, each with its own picture (the two
  images differ); omp closing "one" took its tab away.
- **W20.3, marks.** A stage says when something waits on the user: a page's errors, or a
  comment thread whose last word is omp's; its tab gets a warning dot on its icon and "waiting
  on you" in its name. A page that stops keeps its last run's console, so the mark stays while
  its tab is hidden; a new run or another version starts a new one. e2e: gemma4 wrote a page
  that calls a missing function; its tab was marked, shown and hidden. The comment mark wasn't
  run.

**Not in W20:** tabs in the title row and tabs of any kind side by side (shapes A and B of
`sidenotes/tabs.md`, kept as ideas); driving omp's browser from ompi (clicking in the picture);
the user's own browser tabs; artifacts or pages in a window of their own.
