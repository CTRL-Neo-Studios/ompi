# W19 — Artifacts in the conversation, and their catalog — plan

Written 9 December 2026. Status: done (W19.1, 9 December 2026); decisions taken (§4: D1 and D2 by
the user, the rest the defaults).
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space". Asked
for by the user, after a session where one table showed as 29 cards. Builds on
`plans/ARTIFACTS.md` (the card, §3.3), W18 (folding work) and W14 (the stage).

## 1. What it is for

Every `write` or `edit` of an artifact shows as a card of its own, so a document omp revises five
times is five cards, and the conversation reads as a list of cards with the answer somewhere
between them. An older version is finished, and shown elsewhere already (the stage's versions):
by the rule it is reference.

## 2. What omp gives a host

Nothing new. The calls that change an artifact and their order are in the session's entries
(`changedArtifacts`, `firstCalls`); its versions and files come from ompi's own host
(`artifact_history`, `session_artifacts`).

## 3. Design

| What | Level | Where |
|---|---|---|
| An artifact omp is writing now | Live | Its card in the conversation, with the lines so far, as today; gone when the call ends |
| A change to an artifact | Reference | A row, "Wrote Sales", "Edited Sales +2 −1": work, so it folds with the rest (W18). The row opens the artifact |
| The artifacts a reply made or changed | Conversation | One tile each at the end of the reply, however many times it changed: "Sales · Table · Created · 3 changes". A click opens it |
| An artifact named in what omp says | Conversation | Its name in code (`sales.csv`, `local://artifacts/sales.csv`) reads as a link with its title, and opens it |
| Every artifact of the session | Reference | The Artifacts view, a grid: each tile shows the start of the artifact, its kind, versions and when it last changed |

### 3.1 Rows

A finished `write` or `edit` of an artifact is a tool row, named by the artifact's title, not its
path. Clicking the row opens the artifact on the stage, as a browser row opens the browser; its
content and diff are on the stage (versions, Show changes), not under the row. A failed call stays
a row with its path and its error. In a folded run's strip, the call shows as its artifact's kind.

### 3.2 Tiles

At the end of a reply, once it is done: one tile per artifact the reply changed, in the order it
first touched them. Above the reply's actions. A reply still running shows none: its artifacts are
the live card and the rows.

### 3.3 Links

Inline code that is an artifact's `local://artifacts/` path, or the bare file name of an artifact
made in this session, shows as the artifact's title and opens it. Only in what omp says: the
user's own message stays as written. Its title in plain words isn't linked: "the sales table"
could mean anything.

### 3.4 The catalog

The Artifacts view lists what omp made as tiles in a grid, as many columns as the view's width
holds (it starts at 360 px, two columns). A tile's preview: a table's first rows, a document's or
a program's first lines, the picture itself; a page shows its icon (drawing a page per tile would
run it). The host reads only the start of each file (`artifact_preview`).

## 4. Decisions

| # | Question | Taken |
|---|---|---|
| W19.D1 | Tiles at the end of a reply, or links and rows only | Tiles (the user): without them a reply that makes what was asked for ends with a word in a sentence to click |
| W19.D2 | A catalog | Yes (the user): the Artifacts view as a grid |
| W19.D3 | What a row says | The tool's own verb, "Wrote" or "Edited", with an edit's lines. The other way: "Created" and "Updated", as the tiles say; that needs the conversation's history in every row |
| W19.D4 | What a row's click does | Opens the artifact, newest version. The other way: opens the version that call made |
| W19.D5 | A page's preview | Its icon. The other way: a live thumbnail, which runs the page |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W19.1 | Rows, tiles, links, the catalog and the host's preview | Done 9 December 2026 (§6). Unit tests (a reply's artifacts, the row, the mark on inline code, work folds an artifact's changes); Rust test (the preview's caps); e2e with gemma: a reply of four writes to two artifacts folded to "Worked for 3s" with a table and a document in its strip, and ended with two tiles, "Table · Created · 3 changes" and "Document · Created"; a row, a tile and a name in the reply's text each opened their artifact; a later reply's tile said "Updated"; the tile showed "Writing… N lines" while a long write ran; the catalog showed a table's rows, a document's and a program's lines, an SVG and a page's icon |

## 6. Findings

- **The user's own message** linked too at first: its `sales.csv` read "Sales". What the user
  wrote stays as written (`keepArtifactNames`); only omp's words are linked.
- **A reply of one change** isn't a run (W18 folds two calls or more), so its row shows, with its
  tile under the answer: the artifact is named twice. Left so: the row is where it happened, the
  tile what the reply made.
- **The tile's place.** The reply's actions float under its last step, so the tiles go inside
  that step (a slot in `MessageItem`), not after it, or the actions would cover them.
- **A file put in the folder by hand** shows in the catalog (the host lists the folder) but isn't
  linked in a reply's text: links come from the calls on the conversation's path.

**Not in W19:** artifacts a subagent made (their rows are in the agent's own transcript); linking
an artifact's title in plain words; thumbnails of pages.
