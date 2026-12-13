# A tab-based ompi: an exploration

Written 9 December 2026, at the user's word: "What if we made ompi tab-based? What would that look
like?"

Status: an idea, not agreed work. No `W` number, nothing started. It may be dropped.

## Where ompi stands

- ompi began with a tab strip (`plans/PLAN.md`). The overhaul removed it (`plans/UI-OVERHAUL.md`,
  D1): sessions are chosen in the sidebar or the header's title dropdown.
- What a strip would show is still there (`useTabs.ts`, whose names still say "tab"): up to eight
  recently visited views stay mounted, each session with its own omp process, and the tab keys
  work on them: ⌘1–9, Ctrl-Tab, ⌘W, ⌘⇧T.
- So the views exist; only the strip, and what counts as a tab, would be new.

## Three shapes

| Shape | A tab is | What changes |
|---|---|---|
| A. Sessions as tabs | An open session, Home, Settings | The strip comes back, in the title row, each tab with its session's state (working, needs you). The sidebar becomes the history: every project and session, not the open ones |
| B. Anything as a tab | A session, an artifact, the Git view, one of omp's browser tabs | An artifact can leave the stage for a tab of its own (W14.D9's other way); two tabs can sit side by side. The right sidebar shrinks to details |
| C. Tabs inside the right sidebar | What the sidebar shows: several artifacts, omp's browser tabs (W20) | The shell stays. Only the sidebar's one-view-at-a-time rule (W12) changes |

## Against the rule "What earns space"

- A strip is a row that is always there. Other open sessions are mostly reference; the ones that
  are live or need the user already show in the sidebar with their marks.
- It would earn its row when several sessions run at once and the user moves between them, when
  the left sidebar is hidden (a narrow window), and when artifacts and browser tabs want more room
  than a sidebar.
- A strip that shows only while two or more views are open keeps to the rule: nothing for one
  conversation, a row once there is something to switch between.

## What to find out first

1. How often more than one session is open and working at once; that is what A is for.
2. Whether B's side-by-side is wanted, or the stage's whole-width switch (W14.6) is enough.
3. Whether W20 (omp's browser tabs) is done as C; if so, artifacts in the same sidebar tabs come
   nearly free, and A and B can wait for a need.

**Chosen, 9 December 2026:** the user liked C, sidebar tabs. It became W20, together with omp's
browser tabs: `plans/W20-sidebar-tabs.md`. A and B stay here as ideas.

**13 December 2026:** the user proposed A in a new form, a quiet strip across the top with the
sidebar's tabs moved to a strip of icons: W58, [projects-and-shell.md](projects-and-shell.md) §3.

## Previews

The three shapes are drawn in `plans/mockups/ui-direction.html`, on top of the old mockup: serve
the repository's root and open it with `?layout=a`, `b` or `c`, or press "Mock: layout" in its
left sidebar. Tabs select and close, A's row goes when one tab is left, B's artifact and browser
tabs go beside the conversation, and C's sidebar tabs switch what the sidebar shows.
