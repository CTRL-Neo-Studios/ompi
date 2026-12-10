# W14 — Artifacts as tools — plan

Written 9 December 2026. Status: built (W14.0 to W14.6, 9 December 2026); decisions taken (§4: D1,
D2, D3 and D7 by the user, the rest the defaults; D2 changed by the user after W14.1). Left for
the built app, which the test harness can't stand in for: printing, and what Copy as a picture
and Copy as formatted text put on the clipboard (§6 (n)).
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

**omp's side (probed, §6).**

- omp's hashline `edit` refuses a file changed since omp read it, and says so with the file as it
  is now; the model retries on that and keeps the user's text. Adding at the very end or start
  is let through with a warning. omp's `write` has no such check: it replaces the file.
- The bridge already adds a hidden message when a turn starts (the artifacts instruction), so it
  can tell omp that the user changed a file.
- An extension can give omp a tool of its own (`registerTool`); subagents get it too. The bridge
  has none yet.
- A fork copies the whole session folder, dot folders included; deleting a session removes it.

**Already installed.**

| Piece | From | Use |
|---|---|---|
| TipTap 3.35, with Nuxt UI's Editor | `@nuxt/ui` (the composer uses it) | The composer only; documents moved off it (W14.D2) |
| shiki, comark, temml, beautiful-mermaid | W13 | Code colours; maths and diagrams drawn in a document as in a reply |
| CodeMirror 6 with five languages | W14.1 | Source of every kind |
| `@type32/codemirror-rich-obsidian-editor` 0.5, with `katex` and `vue-codemirror6` | W14.2's probe | The document editor: the Markdown drawn as it reads, edited in place |

## 3. Design

By the rule, each thing on its level:

| What | Level | Where |
|---|---|---|
| The artifact being worked on | Reference: asked for, one at a time | The stage |
| omp writing it | Live | Its card and the live line, as today; the tool shows the text coming in |
| The user changed it | What happened in the conversation | A row, "You edited Theme notes", under the next message: it rides on the note omp gets |
| Comments sent to omp, and its answers | What the user said and the model did | In the conversation first: the message "3 comments on Theme notes", then omp's rows; the threads show in the document |
| A change omp made that would lose the user's unsaved text | Needs the user | In the tool, at once |
| Versions, source, export | Reference | The stage's header and menu |

### 3.1 Editing by hand (W14.1, every kind)

- **ompi writes artifacts.** The host saves the file: only inside `local/artifacts/`, whole and at
  once, and never over a change it hasn't seen (the file on disk must be the one the tool
  loaded). ompi's own files (versions, comments) sit in `.ompi/` in the session folder: forks copy
  it, the artifact list skips dot folders, and it is outside `local://`, so omp doesn't see it.
- **No Save button.** Changes save after a short pause; the header says "Edited by you" and when.
- **While omp writes that file** the tool is read-only and shows its text coming in. When omp is
  done the tool loads the new file (marking what changed is the document editor's, §3.2). Text
  the user typed in between is not lost: it is kept as a version, and the tool says so.
- **Versions.** The user's changes join the version list. One version per run of edits: it closes
  when omp next touches the file, when the stage closes, or after some minutes without typing.
  ompi keeps these itself, in the session's folder, since no transcript holds them. Any version
  can be brought back; that is one more version.
- **omp is told.** After the user changes an artifact, the next message to omp carries a hidden
  note naming it ("the user edited `local://artifacts/…`; read it again before you change it").
  Without it a whole-file `write` drops the user's text (§6 (a)).
- **When omp drops the user's text anyway.** A small model can read the file and still write it
  back from memory. When omp's new version lacks lines the user added, the tool says "omp's change
  left out your edits" with **Bring them back** (needs the user); the user's version is kept
  regardless.
- **Source for every kind** stays: the file as text, editable.

### 3.2 Documents: the Markdown editor (W14.2)

- **Writing.** Headings, bold, italic, strike, inline code, links, lists, task lists, quotes,
  callouts (`> [!note]`, as GitHub draws them), code blocks with a language and colours, tables,
  pictures, rules, maths. Mermaid and svg blocks draw as they do in a reply and open to their
  source on a click.
- **Ways to do it.** A toolbar on the selection; `/` for blocks; a handle to drag a block; the
  usual keys; Markdown typed as Markdown (`## `, `- `, `**`), its marks shown on the line being
  edited. A table is a grid: click a cell to edit it, right-click for rows, columns and alignment.
- **Around it.** An outline of the headings (the header's outline menu jumps to one); find and
  replace (⌘F, CodeMirror's search panel); a word count (the header).
- **The file stays Markdown, byte for byte.** The editor edits the Markdown itself, so only what
  the user types changes in the file; nothing is reformatted, and what it can't draw (raw HTML,
  comments, reference links) shows as text. Obsidian's own syntax (`[[links]]`, `#tags`,
  `==highlights==`, `%%comments%%`) is off: ompi's chat doesn't draw it, so it stays text.
- **What omp changed.** After omp edits the document while it is open, the lines it changed are
  marked until the user types. The header's switch marks what any version changed from the one
  before it; comparing two versions further apart is not built.
- **Out.** Copy as Markdown or as formatted text; Save as… `.md` or a web page (`.html`, the
  Markdown drawn as a reply draws it); Print… (⌘P), which is how a PDF is made: a copy of the
  document drawn as a reply draws Markdown, with its diagrams, charts and code colours, in the
  light theme's colours whatever the app's, and nothing of the app around it.

### 3.3 Comments (W14.3, documents)

- **Writing one.** Select text, then Comment on the selection toolbar or in the comments column.
  The words are marked; the threads sit in a column beside the document, opened from the header's
  comments button (with the number open) or by clicking marked words. A comment can also be on
  the whole document. Reply, resolve, reopen, delete; resolved threads fold away. Threads lined up
  in the margin beside their words are not built: the column lists them in order.
- **Both ways.** The user and omp both write in threads. **Send to omp** sends the threads that
  wait for an answer (open, the user's word last) as a message in the conversation. omp answers
  each one: it changes the document, or replies, or both. **Have omp comment** asks omp to read
  the document and leave comments instead of changing it.
- **Where a thread points.** At the words it was made on, kept with 32 characters before and
  after, so it survives edits by either side: the exact words first, the surroundings to choose
  among several, a near match (typos fixed) next. When those fail the thread says "the text this
  was on has changed" and stays unmarked.
- **Where they are kept.** `.ompi/comments/<name>.jsonl` in the session folder, not inside the
  Markdown, so the file stays clean for export. A log of events (a thread, a reply, resolve,
  reopen, delete), one line each, which ompi and omp's tool both append to: neither can write over
  the other's.
- **How omp reads and answers.** Through `artifact_comments`, a tool the bridge gives it (`list`,
  `reply`, `add`), so an answer has a checked shape and shows in the conversation as a row
  ("Replied to a comment on Trip plan", "Commented on Trip plan"). The tool is always loaded (not
  left for omp to search for), needs no approval, and finds the session's folder from the main
  session's file. omp doesn't resolve (W14.D7). The artifacts instruction tells omp to use it.

### 3.4 Tables: the grid (W14.4)

- Edit a cell; add, delete and move rows and columns; undo.
- Sort and filter by column; find; columns resize; the header row can be turned off. Sorting,
  filters and find change the view, never the file; rows don't move while it is sorted or
  filtered. Whether the header row is on isn't kept.
- Numbers and dates are told from text: a number column gets a sum and an average under it, and
  a selection can be charted with ompi's own charts.
- Copy and paste a range, to and from a spreadsheet.
- Every row, not the first 5,000: only the rows in view are drawn. Built on a fixed row height,
  not `UTable`'s `virtualize`: a grid's cells select as a range and edit in place, which a table
  of rows doesn't. A CSV or TSV is read up to 16 MB (other text 512 kB).
- Saving keeps the file's own form (comma or tab, quotes, line ends): rows the user didn't touch
  are written as they were read.

Not built: alignment (a CSV has none to keep; numbers and dates align right).

### 3.5 Pages, images, code (W14.5)

| Kind | Its tool |
|---|---|
| Page | Sizes (phone 390 px, tablet 820 px, full; a stage narrower than the size shows the page whole, scaled down); reload; a console with the page's errors and what it logs (`console.log`, `warn`, `error`); **Point at…**: click an element and the composer gets what it is (its path and HTML, its text too when the HTML is cut short), to ask for a change there; the click is not passed to the page; the network rule as today |
| Image | Zoom (buttons, a pinch, ⌘-scroll), pan (drag or scroll) and fit; a chequered, light or dark ground; its size; any image copies as a picture; an SVG saves as PNG at 1×, 2× or 4×; an SVG's source edits with the picture beside it, which follows the typing and keeps the last picture that could be drawn |
| Code | An editor: colours (Markdown, HTML, SVG, CSS, JavaScript, TypeScript, JSON; other languages plain, each would be a new dependency), line numbers, find and replace (⌘F), wrap as a switch; the same editor is Source for every other kind. Loaded the first time one opens |

Not built: drawing on an image, editing a page by clicking on it, running code.

The app's permissions gained `clipboard-manager:allow-write-image` (Copy as a picture) and
`allow-write-html`, which W14.2's Copy as formatted text needed and didn't have.

### 3.6 Room, and what omp is told

- The stage stays beside the conversation, and can take the whole width (the header's button,
  ⌘⇧F): the conversation hides behind it until the button is pressed again, the stage closes, or
  something needs the composer (Ask omp to change it, Point at…, Send errors). Comments are sent
  from the stage, so the composer isn't needed there.
- Keys (Settings › Shortcuts lists them): ⌘[ and ⌘] versions, ⌘⇧U source, ⌘⇧E ask for a change,
  ⌘⇧F whole width, ⌘⇧C comments, ⌘P print. They act on the stage the user sees, not one hidden
  behind another view.
- The artifacts instruction says the user edits artifacts too and comments are answered with the
  tool (W14.3); a table's first row names its columns, an SVG has a width, a height and a viewBox,
  and the reply names the artifact by its file name in code, which ompi shows as a link (W19).
  Settings › Appearance keeps its one switch.

## 4. Decisions (taken 9 December 2026)

The user chose D1, D2, D3 and D7 (comments both ways) as below; the others are the defaults. D2
was changed by the user on 9 December, after W14.1, and D11 fell with it.

| # | Question | Taken |
|---|---|---|
| W14.D1 | How much is in W14 | All five kinds, documents and comments first. Not chosen: documents and comments only, the other kinds a later item |
| W14.D2 | The document editor | `@type32/codemirror-rich-obsidian-editor` (**new dependencies**, approved: it, `katex`, `vue-codemirror6`): CodeMirror drawing the Markdown as it reads, so the file is edited, never converted (§6 (i)). Was: TipTap through Nuxt UI's Editor plus its table extension, which restyled 1–65% of a document's lines and dropped what it had no shape for (§6 (b)) |
| W14.D3 | The code editor | CodeMirror 6 (**a new dependency**, approved), for Code and for every kind's Source, loaded on first use (126 KB compressed, about 80 KB more for Markdown with the languages of its code blocks). Not chosen: a plain text box with the coloured view beside it |
| W14.D4 | Where the user's versions are kept | By ompi, in `.ompi/` in the session folder, so a fork copies them and deleting the session removes them (§6 (e)). The other way: none; only the newest file |
| W14.D5 | Where comments are kept | In `.ompi/comments/`, a log both sides append to (§3.3). The other way: inside the Markdown, as marks omp reads with the text, which then show in any export |
| W14.D6 | How omp answers comments | A tool from the bridge: it loads over RPC, needs no approval, reaches subagents, and its calls arrive as ordinary tool rows (§6 (d)). Not chosen: omp edits the comments file with `edit` |
| W14.D7 | Who resolves a thread | The user; omp replies and says what it changed. The other way: omp resolves what it fixed |
| W14.D8 | Comments on the other kinds | Documents only. Later: on a cell, an element of a page, a place on an image |
| W14.D9 | Where an artifact opens | The stage, with a whole-width switch. The other way: its own tab |
| W14.D10 | Artifacts beyond a session | Not in W14: an artifact belongs to its session; Save as… takes it out. Later: a library, or keeping one in the project |
| W14.D11 | Opening a document that the editor would write differently | Falls with D2: the editor writes nothing it wasn't told to. Was: rewrite only the blocks a change touched |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W14.0 | Probe: (a) omp when the file changed under it: what `edit` says over RPC, whether the model reads again, whether the hidden note helps, with gemma and a larger model; (b) Markdown through `@tiptap/markdown` and back, on documents omp wrote and on a file of hard cases: what is lost, what is restyled, and keeping the rest as source blocks; (c) the editor on a long document: time to open, time per keystroke, against the 50 ms long frame of `plans/PERFORMANCE-2.md`; (d) a bridge tool: whether it loads over RPC, asks for approval, reaches subagents, and how its result arrives; (e) what a fork copies of the session's folder, and where ompi's own files can sit without showing to omp as artifacts; (f) how often a thread's words are still found after a document changes; (g) inside the page's sandbox: what it logs, and picking an element, both by message only; (h) CodeMirror and the table extension: size added, and that they run under the app's content rules; a table of 50,000 rows | Done 9 December 2026: §6 |
| W14.1 | Editing by hand: the host's save, saving after a pause, read-only while omp writes, the user's versions in `.ompi/` and bringing one back, the note to omp and the row, "omp's change left out your edits"; Source editable for every kind, in CodeMirror (W14.D3, so W14.5's code editor is this one) | Done 9 December 2026. Rust tests (containment, a link out of the folder, a file changed since loading, one version per run); unit tests (lines the user added gone, the row); e2e with gemma: edited a document's source by hand, it saved and showed "Edited by you"; asked omp for a change: "You edited Fruit notes" showed, omp read the file first and its edit landed on the user's text; Restore made an old version the newest; omp's `write` without the user's line raised "omp's change left out 1 line you added", and Bring them back filled the composer; a change on disk while typing kept the text as a version and said so |
| W14.2 | The document editor on `codemirror-rich-obsidian-editor`: Obsidian's syntax off, the app's faces, mermaid and svg blocks through ompi's renderers, find and replace, the outline and word count, what omp changed, the way out | Done 9 December 2026 (§6 (j)). Unit tests (changed lines, words); e2e with gemma: typing changed only the typed text on disk; mermaid and svg drew; the outline jumped; ⌘F found; omp's `write` marked the one line it changed, and typing cleared the marks; the switch marked an older version's changes |
| W14.3 | Comments: threads, where they point, the tool, Send to omp, Have omp comment | Done 9 December 2026 (§6 (k)). Unit tests (the log folded, finding a thread's words after edits, the tool's rows); Rust test (the log, names, whole lines); contract test (the tool is loaded); e2e with gemma: commented on selected words, sent it, omp replied through the tool and the reply showed in the column; resolve and delete; Have omp comment added three marked threads |
| W14.4 | The grid | Done 9 December 2026 (§6 (l)). Unit tests (reading, the file's form kept byte for byte, a changed row in the file's form, a range as a spreadsheet pastes it, kinds of column); e2e: edit, undo and redo, paste a 3 × 2 range, insert a column, delete and move a row, sort, filter, find, header row off, sums, a chart of the selection; the file on disk changed only where edited; 50,000 rows |
| W14.5 | Page, image and code tools | Done 9 December 2026 (§6 (m)). Unit tests (console lines, the element pointed at and its message, wrap by kind); Rust test (a picture saved as bytes); e2e: a page gemma wrote logged to the console and Point at… put its button in the composer; on files in the folder: sizes, reload, errors, a click not passed while pointing, Escape; an SVG zoomed, panned, on each ground, its source with the picture beside it, saved as a 200 × 120 PNG at 2×; a photo; code wrapped and unwrapped, with find and replace |
| W14.6 | Keys, the whole width, printing a document, the instruction's text, the backlog and docs | Done 9 December 2026, but for the built app's part (§6 (n)). Contract test (the bridge's version); e2e with gemma: asked for a document as an artifact, the reply named it as a link; the whole width by its button and its key, and back when a change was asked for; comments by their key; Print… from the menu and by ⌘P handed the browser's `print` a copy of the document in the body, in the light theme's colours under the dark theme, with its diagram, chart and code colours |

## 6. Findings

Probed 9 December 2026 against omp 19.4.9, with `ollama/gemma4:latest` and
`anthropic/claude-sonnet-5-5`. Scripts were throwaway, not kept.

**(a) omp when the user changed the file.** omp wrote a list, the user then changed a line and
added one on disk, then asked for a change.

| Change asked for | Sonnet, no note | Sonnet, note | gemma, no note | gemma, note |
|---|---|---|---|---|
| Add an item at the end | `edit` let through with a warning ("stale snapshot tag … head/tail position is content-independent"); user's text kept | — | — | — |
| Change two lines | `edit` refused ("file changed between read and edit", with the file as it is now); retried with the new tag; user's text kept | — | Five malformed `edit`s, a `read`, then a `write` from memory: **user's text lost** | `read` first, then a garbled `edit`; user's text kept |
| Rewrite with `write` | Wrote from memory: **user's text lost** | `read` first; user's text kept | — | — |

So: `edit` protects the user's text on its own; `write` doesn't, and the note fixes that for a
capable model; a small model can lose it after reading. Hence the note, the kept user version and
"omp's change left out your edits" (§3.1).

**(b) Markdown through the editor and back.** Nuxt UI's Editor set-up (StarterKit, Markdown,
Image, task lists) on 13 documents omp wrote and on a file of hard cases:

- **Lost:** tables, whole, without the table extension (with it they survive, alignment kept);
  raw HTML blocks and inline HTML (`<details>`, `<kbd>`); HTML comments; footnotes (escaped to
  text); reference links (made inline).
- **Restyled:** setext headings to `#`; `_em_`/`__strong__` to `*`/`**`; `*` and `1)` list marks
  to `-` and `1.`; `~~~` and indented code to backtick fences; `***` to `---`; autolinks and bare
  URLs to `[url](url)`; tables padded to aligned columns; wrapped lines inside list items lose
  their indent; blank lines added between items.
- **How much:** changed lines per document 1–9% for prose plans, 20–37% for plans with lists of
  wrapped items, 52–65% for table-heavy ones (`ROADMAP.md`, this plan). A second pass is stable for
  11 of 13. Hence source blocks and rewriting only touched blocks (W14.D11).

**(c) Speed.** Headless, documents of 57–206 lines open in 2–16 ms. In WebKit (Safari 27, as
the app): 11,000 lines with 1,000 tables open in 392 ms, 1.1 ms per keystroke, Markdown out in
21 ms. CodeMirror: 61,000 lines open in 18 ms, 0.4 ms per change.

**(d) A tool from an extension.** Registered with `loadMode: 'essential'` (extension tools
otherwise default to `discoverable`, behind a search) and `approval: 'write'`: listed in
`get_state`; gemma and Sonnet called `list` then `reply` correctly; no approval was asked under
the default settings; its calls and results arrive as `tool_execution_start`/`end` like any tool.
A subagent started with `task` called it too; `ctx.sessionManager.getSessionFile()` gave the
subagent's transcript, inside the session folder. Schemas come from `pi.typebox`.

**(e) Forks and ompi's files.** omp's fork copies the session folder recursively without
overwriting (`session-manager.ts`, `fs.promises.cp`), dot folders included. ompi's artifact list
skips names starting with `.`; `local://` is `<session folder>/local/`. So `<session
folder>/.ompi/` is copied by forks and seen by neither.

**(f) Where a thread points.** 3,600 random quotes of 15–75 characters, taken from each version
of the repo's 24 Markdown plans and looked for in the next (commits, so several edits apart):
97.2% found exactly, 99.1% of those once; of the 30 found more than once, the 32 characters each
side chose one for 28. 2.8% gone; a third of those had a near match (0.8 similar). omp's edits
between two turns are smaller than a commit, so this is a floor.

**(g) The page's sandbox.** In WebKit, a frame with `sandbox="allow-scripts"` and an opaque
origin: wrapped `console.log/warn/error` posted to the parent; the parent posted "pick", and a
capturing click handler answered with the element's path (`main > button#b.buy.big`), text and
HTML, and kept the click from the page. Messages only; the page's network rule is untouched.

**(h) Sizes and rules.** Minified, compressed: `@tiptap/extension-table` 13.6 KB, 5 KB;
CodeMirror's `basicSetup` 395 KB, 126 KB; with Markdown (which brings HTML, CSS and JavaScript
for code blocks) 624 KB, 209 KB; JavaScript alone 169 KB, JSON 136 KB. The app's content rules
already allow both (`script-src 'self'`, `style-src 'unsafe-inline'`). A CSV of 50,000 rows
(2.5 MB) parses with `parseTable` in 13 ms and writes back, byte for byte, in 13 ms. `UTable`
draws only the rows in view with `virtualize`; drawing 50,000 rows is W14.4's check.

**(i) The Obsidian-flavoured editor, in ompi** (9 December, after W14.1; the user asked whether it
could replace TipTap). Version 0.5.0, in WebKit through the e2e harness, on a 62-line file of hard
cases written over an artifact gemma made:

- **The file.** Typing two words in a quote changed that one line on disk; editing a table cell
  changed only that cell, with no re-padding. Read-only on older versions and back to editable on
  the newest; dark mode follows the app.
- **Speed.** Its core alone, earlier the same day: 11,000 lines open in 20 ms (TipTap 392 ms),
  1.1 ms per keystroke.
- **Loading.** Through its `/vue` entry, not its Nuxt module: the module adds a second stylesheet
  that imports Tailwind and Nuxt UI again and sets its own fonts. Vite compiles it with the app
  (`optimizeDeps.exclude`, it ships `.vue` files), so CodeMirror stays one copy. `<LazyDocumentEditor>`
  puts it in its own chunk, 371 KB (113 KB compressed), loaded with the first document.
- **Its stylesheet** still imports Tailwind and Nuxt UI, so importing it into `main.css` repeats
  them: the start-up CSS grows from 330 KB to 405 KB (47 to 58 KB compressed). The fix is upstream:
  a stylesheet without those imports. Its fonts follow the app's through `--font-editor` and
  `--font-editor-code`.
- **Obsidian's syntax off.** Lezer's `remove` doesn't reach parsers added in the same
  `configure`, so it did nothing; replacing each parser by one of the same name that never
  matches works. `[[x]]` then reads as a link `[x]` (its known issue: `[text]` styled as a link).
- **Drawn differently from a reply:** setext headings stay text (Obsidian's rule), indented code
  shows as inline code, `\|` in a table cell and `\*` keep their backslash, mermaid shows as code
  until ompi's renderer is given to it (`specialCodeBlockMap`). Callouts draw; ompi's chat shows
  them as quotes. Its `/comark` plugin works with comark 0.10 (links, tags, highlights, callouts,
  task statuses), but with that syntax off only callouts would need it.
- **Not reached by the test driver:** keys typed into a table cell (text put in through the page
  landed in the file), the selection toolbar and the `/` menu (the menu needs CodeMirror's
  `input.type` event). The block drag handle showed. W14.2 checks these by hand.
- **Missing for W14.2:** find and replace has no UI (its search is driven by a prop); CodeMirror's
  own search panel and keys go in. Maths is KaTeX's, not temml's; its stylesheet is in the
  start-up CSS.

**(j) W14.2 in the e2e harness** (WebKit, gemma, a 109-line trip plan written over an artifact
gemma made):

- **Drawings.** A ```mermaid flowchart and a ```svg drawing drew in place through `useDrawing`, the
  code `OmpPre` used, now shared.
- **What changed.** Keyed on the newest version, not the count of versions: omp's `write` can
  replace a "Changed on disk" version, leaving the count the same. The marks are set after the
  editor takes the new text (`flush: 'post'`); before, they were worked out on the old text and
  came out empty.
- **The outline** jumped to "Budget"; the menu gave focus back to its button on closing, which
  took it from the editor, so the menu no longer does.
- **Speed.** Opening the 109-line plan: no frame over 35 ms. Opening 11,000 lines with 1,000
  tables: one frame of 55 ms. Reloading those 11,000 lines into an open editor: 99 ms, as the
  editor works out the change from the text it had.
- **Not reached by the test driver:** its typed keys aren't CodeMirror's `input.type`, so the `/`
  menu stayed shut; a transaction marked `input.type` opened it (Heading 1, Heading 2, Bullet
  list, Code block, Table). The selection toolbar needs the window focused, which the test
  window never is. "Copy as formatted text" writes to the clipboard through Tauri, which the
  harness doesn't stand in for; the HTML it writes was checked by itself.

**(k) W14.3 in the e2e harness** (WebKit, gemma, a 13-line trip plan):

- **Writing.** Words selected with the mouse, then "Comment on the selection": the thread was
  logged with its 32 characters either side, and its words marked.
- **Send to omp.** The message "1 comment on Trip plan …" went to the conversation; gemma called
  the tool twice (a reply, and a comment of its own on the same words), both shown as rows and in
  the column as each call ended. It said it changed the document and didn't: the reply is the
  model's word, not a check.
- **Have omp comment.** Four `add` calls: three landed, marked in the document; one quoted words
  that aren't in it, and the tool's error said to copy them as they are.
- **Not reached by the test driver:** the selection toolbar's Comment (the window isn't focused,
  §6 (j)); the column's own button did the same.

**(l) W14.4 in the e2e harness** (WebKit, a 4-row CSV with CRLF ends and quoted fields, and one
of 50,000 rows, 1.5 MB):

- **The file.** Each change rewrote only its rows: an edited cell's row, quoted where it held a
  comma; the others kept their quotes and CRLF ends. Inserting a column rewrote every row, as it
  must.
- **Ranges.** A 3 × 2 range pasted as tab-separated text, its quoted `"5,000"` read as one cell;
  copying gave tab-separated text back.
- **50,000 rows.** Opened in 151 ms with 32 rows drawn; scrolling 4,000 px a frame, the longest
  frame was 25 ms; sorting by a number column took 236 ms; an edit, through its save, 48 ms at
  most a frame (the 50 ms of `plans/PERFORMANCE-2.md`).
- **Not reached by the test driver:** keys typed into the grid. The window isn't focused, so an
  edit box lost the focus after each key (§6 (j)); edits, Enter, arrows, undo and paste were sent
  to the page as events instead.

**(m) W14.5 in the e2e harness** (WebKit; a page gemma wrote, and a page, an SVG, a 3 × 2 PNG
and a TypeScript file put in the folder):

- **Console.** `console.log('hello', {a: 1}, [1, 2])` read `hello {"a":1} [1,2]`; a warning, a
  `console.error` and an error thrown in a timer each showed in its colour, the two errors counted
  on the button. Reload cleared and refilled it.
- **Point at….** With it on, a click on the page's button left the page's own handler unrun
  ("idle" stayed) and filled the composer with `button#buy` and its HTML, after what was there;
  a link pointed at didn't ask to open; the outline it drew was gone from the element afterwards;
  Escape in the page ended it. A `picked` message the page posted by itself, unasked, did nothing.
- **Sizes.** In a stage 598 px wide: phone 390 px, centred; tablet 820 px, scaled to 0.73.
- **An SVG as a PNG.** WebKit let the canvas be read (an SVG without `foreignObject`); the file
  was a 200 × 120 RGBA PNG at 2×. Copy as a picture raised no error; what reaches the clipboard
  needs the built app, as does the new permission.
- **Not reached by the test driver:** a real pinch and drag (sent as events), and keys typed into
  the source editor (changes were dispatched to it).

**(n) W14.6 in the e2e harness, and what it can't show.**

- **Print.** Tauri replaces `window.print` on macOS with its own command, which needs
  `core:webview:allow-print` (added) and answers before the dialog opens; so the printed copy
  stays in the body once made, shown only by the print stylesheet. Code in it is highlighted at
  once (`OmpMarkdown`'s `eager`): highlighting otherwise waits for a block to come near the view,
  which a hidden copy never does. In the harness `print` was replaced by a recorder: the copy was
  there, with its diagram, chart and code colours, in the light theme's colours under `.dark`.
  **Not checked: the dialog, the pages and the PDF, in the built app.**
- **Clipboard.** Copy as a picture and Copy as formatted text raise no error in the harness, where
  the clipboard plugin does nothing; their permissions are new (`allow-write-image`,
  `allow-write-html`). **Not checked in the built app.**
- **The whole width** was missing from every phase, though §3.6 and W14.D9 name it; built here.
- **The instruction.** Asked for "a markdown document named trip-plan.md" as an artifact, gemma
  wrote it and replied "The artifact `trip-plan.md`", which showed as the link Trip plan.

**Not in W14:** publishing and share links; a library across sessions; artifacts of several
files; pages that need a build step, call the model or store data; several people in one
document; drawing tools; running code; comments on tables, pages and images (W14.D8).
