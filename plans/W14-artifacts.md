# W14 — Artifacts as tools — plan

Written 9 December 2026. Status: decisions taken (§4: D1, D2, D3 and D7 by the user, the rest
the defaults); W14.0 probe next.
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space". Builds
on `plans/ARTIFACTS.md` (A0–A5) and W13 (artifacts only on request). Backlog:
`sidenotes/missing-features.md` §1.

## 1. What it is for

Today an artifact is something to look at. omp writes it, ompi shows it beside the conversation,
and the user changes it by asking omp in words. That is the shape of Claude's artifacts, and ompi
copied it.

ompi's own shape: **an artifact is a file the user and omp both work on.** Each kind opens in a
tool made for it: a document in an editor, a table in a grid, a page in a preview with its
console, an image in a viewer, code in a code editor. The user changes it by hand as well as by
asking, and talks to omp about a part of it by commenting on that part. omp answers in the
thread and changes the file.

Documents come first and go furthest: a full Markdown editor, with comments and replies.

## 2. What exists

**ompi's artifacts (`plans/ARTIFACTS.md`).** A file in the session's `local://artifacts/`, its kind
by extension (Page, Document, Image, Table, Code). It opens on a stage: the side panel made wide.
Versions are rebuilt from the session's transcripts (each `write`'s content, each `edit`'s new
text), so ompi stores nothing. ompi never writes an artifact: "Ask for a change" only fills the
composer. A page runs in a sandboxed frame with no network (§4 there); that stays as it is.

| Kind | Shown today as |
|---|---|
| Document `.md` | Rendered Markdown, or its source |
| Table `.csv`, `.tsv` | A table, sortable by column, the first 5,000 rows |
| Page `.html` | The page in its frame, a count of its errors, Allow for blocked hosts |
| Image | The picture |
| Code | Highlighted source |

**omp's side (source read; to be probed, §6).**

- omp changes a file with its hashline `edit`, which names the file's state as omp last read it.
  A file changed since then makes the edit fail, and omp reads again. Whether the model then
  carries on well is to be probed.
- The bridge already adds a hidden message when a turn starts (the artifacts instruction), so it
  can tell omp that the user changed a file.
- An extension can give omp a tool of its own (`registerTool`). The bridge has none yet.
- A fork copies the session's folder (ARTIFACTS §2); deleting a session removes it.

**Already installed.**

| Piece | From | Use |
|---|---|---|
| TipTap 3.35, with Nuxt UI's Editor, its toolbar, drag handle, `/` menu, mention and emoji menus | `@nuxt/ui` (the composer uses it) | The document editor |
| `@tiptap/markdown` | the same | Markdown in and out |
| Task lists | `@tiptap/extension-list` | Check boxes |
| `prosemirror-tables`, `prosemirror-changeset` | `@tiptap/pm` | Tables in a document; what changed between two versions |
| shiki, comark, temml, beautiful-mermaid | W13 | Code colours; maths and diagrams drawn in a document as in a reply |

**Not installed:** TipTap's table extension (`@tiptap/extension-table`), and any code editor.

## 3. Design

By the rule, each thing on its level:

| What | Level | Where |
|---|---|---|
| The artifact being worked on | Reference: asked for, one at a time | The stage |
| omp writing it | Live | Its card and the live line, as today; the tool shows the text coming in |
| The user changed it | What happened in the conversation | A row, "You edited Theme notes", before the next message |
| Comments sent to omp, and its answers | What the user said and the model did | In the conversation first: the message "3 comments on Theme notes", then omp's rows; the threads show in the document |
| A change omp made that would lose the user's unsaved text | Needs the user | In the tool, at once |
| Versions, source, export | Reference | The stage's header and menu |

### 3.1 Editing by hand (W14.1, every kind)

- **ompi writes artifacts.** The host saves the file: only inside `local/artifacts/`, whole and at
  once, and never over a change it hasn't seen (the file on disk must be the one the tool
  loaded).
- **No Save button.** Changes save after a short pause; the header says "Saved".
- **While omp writes that file** the tool is read-only and shows its text coming in. When omp is
  done the tool loads the new file and marks what changed. Text the user typed in between is not
  lost: it is kept as a version, and the tool says so.
- **Versions.** The user's changes join the version list. One version per run of edits: it closes
  when omp next touches the file, when the stage closes, or after some minutes without typing.
  ompi keeps these itself, in the session's folder, since no transcript holds them. Any version
  can be brought back; that is one more version.
- **omp is told.** After the user changes an artifact, the next message to omp carries a hidden
  note naming it ("the user edited `local://artifacts/…`; read it again before you change it").
- **Source for every kind** stays: the file as text, editable.

### 3.2 Documents: the Markdown editor (W14.2)

- **Writing.** Headings, bold, italic, strike, inline code, links, lists, task lists, quotes, code
  blocks with a language and colours, tables, pictures, rules. Maths, mermaid and svg blocks draw
  as they do in a reply and open to their source on a click.
- **Ways to do it.** A toolbar on the selection; `/` for blocks; a handle to drag a block; the
  usual keys; Markdown typed as Markdown (`## `, `- `, `**`).
- **Around it.** An outline of the headings; find and replace; a word count.
- **The file stays Markdown.** What the editor has no shape for (raw HTML, footnotes) stays as a
  block of source, never dropped. Opening a document never rewrites it; only a change saves.
- **What omp changed.** After omp edits the document, the changed parts are marked until seen.
  "Show changes" compares any two versions.
- **Out.** Copy as Markdown or as formatted text; save as `.md` or `.html`; print (which is how a
  PDF is made).

### 3.3 Comments (W14.3, documents)

- **Writing one.** Select text, Comment. The text is marked and the thread sits beside it (in the
  margin when the stage is wide, on a click when it isn't). A comment can also be on the whole
  document. Reply, resolve, reopen, delete.
- **Both ways.** The user and omp both write in threads. **Send to omp** sends the open threads.
  omp answers each one: it changes the document, or replies, or both. **Have omp comment** asks
  omp to read the document and leave comments instead of changing it.
- **Where a thread points.** At the words it was made on, kept with a few words before and after,
  so it survives edits by either side. When those words are gone the thread says "the text this
  was on has changed" and stays at the nearest place.
- **Where they are kept.** Beside the artifact in the session's folder, not inside the Markdown:
  the file stays clean for export.
- **How omp reads and answers.** Through a tool the bridge gives it (list, reply, resolve), so an
  answer has a checked shape and shows in the conversation as a row ("Replied to 2 comments on
  Theme notes"). The probe compares this with omp editing the comments file itself.

### 3.4 Tables: the grid (W14.4)

- Edit a cell; add, delete and move rows and columns; undo.
- Sort and filter by column; find; columns resize; the header row can be turned off.
- Numbers and dates are told from text: a number column gets a sum and an average under it, and
  a selection can be charted with ompi's own charts.
- Copy and paste a range, to and from a spreadsheet.
- Every row, not the first 5,000: only the rows in view are drawn.
- Saving keeps the file's own form (comma or tab, quotes, line ends).

### 3.5 Pages, images, code (W14.5)

| Kind | Its tool |
|---|---|
| Page | Sizes (phone, tablet, full); reload; a console with the page's errors and what it logs; **Point at…**: click an element and the composer gets what it is, to ask for a change there; the network rule as today |
| Image | Zoom, pan and fit; a light, dark or chequered ground; its size; an SVG saves as PNG at 1×, 2× or 4× and copies as a picture; an SVG's source edits with the picture beside it |
| Code | An editor: colours, line numbers, find and replace, wrap; the same editor is Source for every other kind |

Not built: drawing on an image, editing a page by clicking on it, running code.

### 3.6 Room, and what omp is told

- The stage stays beside the conversation, and can take the whole width. Comments are sent from
  the stage, so the composer isn't needed there.
- The artifacts instruction gains two lines: the user edits artifacts too, and comments are
  answered with the tool. Settings › Appearance keeps its one switch.

## 4. Decisions (taken 9 December 2026)

The user chose D1, D2, D3 and D7 (comments both ways) as below; the others are the defaults.

| # | Question | Taken |
|---|---|---|
| W14.D1 | How much is in W14 | All five kinds, documents and comments first. Not chosen: documents and comments only, the other kinds a later item |
| W14.D2 | The document editor | TipTap through Nuxt UI's Editor, already installed, plus `@tiptap/extension-table` (**a new dependency**, same family, approved). Not chosen: no tables in documents, shown as source |
| W14.D3 | The code editor | CodeMirror 6 (**a new dependency**, approved), for Code and for every kind's Source. Not chosen: a plain text box with the coloured view beside it |
| W14.D4 | Where the user's versions are kept | By ompi, in the session's folder, so a fork copies them and deleting the session removes them. The other way: none; only the newest file |
| W14.D5 | Where comments are kept | A file beside the artifact. The other way: inside the Markdown, as marks omp reads with the text, which then show in any export |
| W14.D6 | How omp answers comments | A tool from the bridge. The other way: omp edits the comments file with `edit`, nothing new to keep working across omp versions; the probe decides if the tool has a cost |
| W14.D7 | Who resolves a thread | The user; omp replies and says what it changed. The other way: omp resolves what it fixed |
| W14.D8 | Comments on the other kinds | Documents only. Later: on a cell, an element of a page, a place on an image |
| W14.D9 | Where an artifact opens | The stage, with a whole-width switch. The other way: its own tab |
| W14.D10 | Artifacts beyond a session | Not in W14: an artifact belongs to its session; Save as… takes it out. Later: a library, or keeping one in the project |
| W14.D11 | Opening a document that the editor would write differently | Never rewritten on opening; the first change may restyle the whole file (list marks, spacing). The probe measures how much; if it is too much, such a file opens as source |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W14.0 | Probe: (a) omp when the file changed under it: what `edit` says over RPC, whether the model reads again, whether the hidden note helps, with gemma and a larger model; (b) Markdown through `@tiptap/markdown` and back, on documents omp wrote and on a file of hard cases: what is lost, what is restyled, and keeping the rest as source blocks; (c) the editor on a 5,000-line document: time to open, time per keystroke, against the frame budget in `PERFORMANCE.md`; (d) a bridge tool: whether it loads over RPC, asks for approval, reaches subagents, and how its result arrives; against editing a comments file with `edit`; (e) what a fork copies of the session's folder, and where ompi's own files can sit without showing to omp as artifacts; (f) how often a thread's words are still found after omp edits a document; (g) inside the page's sandbox: what it logs, and picking an element, both by message only; (h) CodeMirror and the table extension: size added, and that they run under the app's content rules; a grid of 50,000 rows | Findings in §6; the design corrected; the size each new dependency adds reported before it goes in |
| W14.1 | Editing by hand: the host's save, saving after a pause, read-only while omp writes, the user's versions and bringing one back, the note to omp and the row; Source editable for every kind | Rust tests (containment, a file changed since loading); unit tests (version runs, the note); e2e: edit a document by hand, ask omp for a change, and omp's edit lands on the user's text |
| W14.2 | The document editor | Unit tests on the round trip from W14.0's files; e2e: write, restyle, a table, a task list, reload, and the file on disk is the Markdown expected |
| W14.3 | Comments: threads, where they point, the tool, Send to omp, Have omp comment | Unit tests (finding a thread's words after edits); contract test for the tool; e2e: comment, send, omp replies and edits, resolve |
| W14.4 | The grid | Unit tests (the file's form kept, kinds of column); e2e: edit, sort, add a column, paste a range; the file on disk |
| W14.5 | Page, image and code tools | e2e: each, on an artifact omp made |
| W14.6 | Keys, the instruction's text, the backlog and docs | e2e: each way in |

## 6. Findings

None yet: W14.0 fills this.

**Not in W14:** publishing and share links; a library across sessions; artifacts of several
files; pages that need a build step, call the model or store data; several people in one
document; drawing tools; running code; comments on tables, pages and images (W14.D8).
