# Ompi Artifacts — plan

Written 6 December 2026. Status: plan only; no app code has changed. Catalogue entry:
`sidenotes/missing-features.md` §1.

## 1. What this is

Ompi's version of Claude Artifacts. When the answer is a thing rather than a reply (a page, a
document, a table, a drawing), omp makes it as its own piece of work. ompi shows it beside the
chat, keeps each version, and lets the user ask for changes. The mockup's wording: "Pages,
tables and files omp made in this session. Open one to view it beside the chat."

In scope for the first version:

1. omp makes an artifact and updates it.
2. The chat shows a card where it was made or changed; the card opens it.
3. It opens beside the chat: rendered, or as source.
4. Every change is a version the user can step through.
5. The user asks for a change, or sends a page's error back, from the artifact.
6. Copy, save as, reveal, open outside ompi.

Out of scope, each named so it is a decision and not an omission: publishing and share links
(belongs with omp's `/share`, catalogue §5), a library across sessions, artifacts of several
files, React or anything needing a build step, pages that call the model or store data,
picking an element to talk about, editing the source by hand, Mermaid (no renderer is
installed; adding one is a dependency decision).

## 2. What exists

Read in the source and in omp 19.4.5's docs. Nothing here has been run for this plan yet.

| Piece | Today | Use |
|---|---|---|
| The session's `local://` folder (`<session>/local/`) | omp writes plans and tool output there with its ordinary `write` and `edit` tools; one folder for the session and its subagents; copied on fork | Where artifacts live |
| The bridge (`ompi-bridge.ts`) | An omp extension in every process ompi starts; already adds to the system prompt in `before_agent_start` (modes) and could register tools | How omp is told to make artifacts |
| Tool frames | `tool_execution_start` carries the full `args` (a `write`'s path and content); the result carries `resolvedPath` (`insights.ts` already reads it) | How ompi sees an artifact being made |
| `changes.jsonl` in the session folder | One record per `write` or `edit`: time, agent, tool, path, the edit's hunks | A candidate source for versions; format is not public |
| `artifacts.rs`, `ArtifactsPanel.vue` | Lists the session folder three levels deep, reads text to 512 kB and images to 8 MB, checks that a name stays inside the folder; opens in a dialog | The listing and the containment check are reused; the dialog is replaced |
| The right sidebar | 272 px wide, four text tabs; `showSideTab` | Too narrow to view a page: see D2 |
| `OmpMarkdown`, shiki | Markdown and highlighted code, measured in the performance pass | Documents and source |
| The app's CSP | `script-src 'self'`, `frame-src 'none'` | A page with scripts cannot run inside the app's own origin, and must not: see §4 |
| Capabilities | Window `main` only, no remote origins | A frame from another origin should get no commands; to prove in A0 |

## 3. Design

### 3.1 What an artifact is

**A file in `local://artifacts/`, written by omp with the tools it already has.** One file,
self-contained, no subfolders. Its kind follows from its extension:

| Kind | Files | Shown as |
|---|---|---|
| Page | `.html` | A sandboxed frame; scripts run (§4) |
| Document | `.md` | `OmpMarkdown` |
| Image | `.svg`, `.png`, `.jpg`, `.webp`, `.gif` | An image (`<img>`, so an SVG's scripts never run) |
| Table | `.csv`, `.tsv` | A native table, sortable, the first 5,000 rows |
| Code | any other text | Highlighted source |

Its title is its file name, de-slugged (`theme-token-map.html` → "Theme token map"); the
bridge's instructions ask for names that read as titles. No file is opened to list it.

Why a file convention and not a new `artifact` tool (D1): writes already stream, show diffs,
go through approval, and can be edited in place; subagents share the folder; fork copies it;
there is nothing new to keep working across omp versions. The cost is that making one
depends on the model following an instruction, which A0 measures.

### 3.2 How omp comes to make one

The bridge adds a short section to the system prompt: what an artifact is for (work the user
will keep, look at or reuse; not a short answer or a snippet), where to write it, the kinds,
that a page is one file with inline CSS and JS and no network, to update with `edit` rather
than rewrite, and to say one line about it in the reply instead of repeating its content.
A setting turns the section off.

### 3.3 Seeing it happen

A `write` or `edit` whose path is under `local://artifacts/` is an artifact event. This is
pure logic over tool calls (`app/utils/omp/artifacts.ts`, tested), next to `insights.ts`.

- **In the chat:** that tool call shows as an artifact card (title, kind, "Created" or
  "Updated", Open) rather than a file-write card. While it runs: "Writing…" with a line count.
- **In the sidebar:** the Artifacts tab lists what omp made, newest first, each with its
  version count. The session's other files (tool output, transcripts, pasted images) move
  under a folded "Session files" heading.
- **Opening:** the first time an artifact is created in a turn it opens by itself (D5);
  updates don't steal the view.

### 3.4 Viewing it

It opens beside the chat on a **stage**: the right panel grows to about half the window
(resizable, remembered), with the artifact in it and the tabs behind a back control (D2).

- Header: title, kind, version stepper ("3 of 5"), Preview / Source, and a menu: Copy, Save
  as…, Reveal in Finder, Open outside ompi, Reload.
- While omp is writing it, the stage shows the source streaming; the preview takes over when
  the tool call ends. A page is never re-rendered per token.
- One live page at a time. The frame exists only while the stage is open and the session is
  in front.

### 3.5 Versions

Each completed `write` or `edit` of the file is a version, in time order. Stepping back shows
that version; the newest is the file itself. Candidate sources, to settle in A0:

1. replay `changes.jsonl` (omp's own record; nothing extra to store; format not public);
2. ompi copies the file to its own app data each time a write to it completes (works only for
   changes made while ompi was watching).

Known limit either way: versions follow time, not the conversation tree. Rewinding the chat
does not rewind the file; omp doesn't either.

### 3.6 Changing it

- **Ask for a change:** focuses the composer with the artifact referenced.
- **Errors in a page:** uncaught errors show as a count on the stage; "Send to omp" puts the
  error text in the composer. Never sent without the user.
- Reading and editing stay omp's: ompi never writes to an artifact.

## 4. Safety

A page is code written by a model, possibly steered by whatever the model read. It gets
nothing by default. This section is not negotiable scope.

- **Its own origin.** Pages are served by a custom scheme registered in Rust (`artifact:`),
  never from the app's origin, `data:`, `blob:` or `srcdoc` (those inherit the app's CSP and,
  for some, its origin).
- **Sandboxed frame.** `<iframe sandbox="allow-scripts">`: no same-origin, no top navigation,
  no popups, no forms, no downloads, no modals. The app's CSP allows frames from that scheme
  only.
- **Its own CSP,** sent with the page: no network at all (`default-src 'none'`), inline
  scripts and styles, images and fonts from `data:` and `blob:` only.
- **No app commands.** The capability file names window `main` and no remote origins. A0 must
  show an `invoke` from inside the frame failing, in the production build.
- **Only artifacts.** The scheme serves files in the session's `local/artifacts/` and nothing
  else; the URL holds an unguessable token that Rust maps to (session, file, version); the
  path check is the one `artifacts.rs` already tests.
- **Talking to the app.** A small script Rust puts in front of the page reports uncaught
  errors, blocked loads and link clicks by `postMessage`. ompi accepts messages only from that
  frame, checks their shape, and treats every string as untrusted text. A link opens in the
  browser only after the user confirms.
- **Network (D3).** Off. When a page tries to load something, the stage says which hosts it
  wants and offers Allow, for that artifact only.
- **Limits.** Size caps as today; a page that hangs is dropped by closing the stage.

If the frame route fails in WKWebView (A0.3), the fallback is a separate window with a label
that has no capabilities. A frame inside the app's origin is not a fallback.

## 5. Decisions

Each has a recommendation; A0 can start on the recommendations.

- **D1. How omp makes one.** *A file in `local://artifacts/` with the existing tools*
  (recommended), or a new `artifact` tool in the bridge (explicit title and kind; a second way
  to write files, and omp-version risk).
- **D2. Where it opens.** *A stage beside the chat* (recommended; the mockup's wording), or a
  view of its own in place of the chat, or a separate window. "Open in a window" can be added
  to the stage later.
- **D3. A page's network.** *Off, with Allow per artifact* (recommended), or always off (pages
  that use a CDN library stay broken), or on.
- **D4. Kinds in the first version.** *Page, Document, Image, Table, Code* (recommended).
  Mermaid and React wait.
- **D5. Opening by itself.** *On creation only* (recommended), or never, or on every update.

## 6. Phases

Functions before interface, as in `FUNCTIONAL.md`. Each phase leaves the app working.

**A0 — Check the ground.** No app code kept. Each result is written into this file.
1. `local://artifacts/`: does a `write` and an `edit` work there, where does the file land,
   what do the frames carry, does it ask for approval in each access level and in plan mode,
   can a subagent write there, does fork copy it, does `@local://artifacts/x` in a prompt
   resolve.
2. The instruction: with the section in the prompt, does omp make an artifact when it should
   and not when it shouldn't; on the default model and on a small local one.
3. The frame, in the production build in WKWebView: scripts run; `invoke`, `fetch`, top
   navigation, popups and form posts all fail; a blocked load is reported; the same in
   `tauri dev` and in the e2e harness (which has no Tauri: its server must serve the same
   route with the same headers).
4. `changes.jsonl`: are `local://` writes recorded, and does replaying the hunks rebuild each
   version exactly.
- Exit: D1–D5 confirmed or changed; the route for pages and for versions chosen.

**A1 — The contract.** `app/utils/omp/artifacts.ts`: path → artifact, kind, title; tool call →
event; versions. Rust: the artifacts folder, version read, containment. Tests for all of it
(odd names, `..`, a file outside the folder, an edit to a file that was deleted). The
Artifacts tab splits into "Made by omp" and "Session files".
- Exit: an artifact placed by hand lists, with its versions, in the e2e harness.

**A2 — The stage.** The wider panel and its resize; Document, Image, Table, Code and Source;
the header and its actions; the version stepper.
- Exit: each kind opens beside the chat in Default, Minimal and Technical, dark and light.

**A3 — Pages.** The scheme, the sandbox, the script in front, the network bar, the error
count.
- Exit: a hostile test page (tries `invoke`, `fetch`, navigation, a popup, a 100 MB string)
  gets nothing, in the production build; an honest page with a chart works.

**A4 — Making and following.** The bridge's prompt section and its setting (bridge version 6),
the card in the chat, the writing state, opening on creation.
- Exit: "make me a page that…" produces a card, the stage opens, a follow-up "change X" makes
  version 2, on a real omp.

**A5 — Changing, speed, and the rest.** Ask for a change; send the error; keys; README.
Performance, on the terms of `PERFORMANCE.md`: two workloads in the suite (`artifact-open`,
`artifact-stream`: a 2,000-line page written while the stage is open), judged in WKWebView.
- Exit: streaming into an open stage holds the display rate; opening the stage costs no frame
  over 50 ms at 200 turns; typing with a page open stays under 20 ms p95.

## 7. Risks

- **The model doesn't make them, or makes them for everything.** A0.2 decides whether the
  instruction is enough or D1 flips to a tool.
- **Custom-scheme frames in WKWebView.** The whole of A3 rests on A0.3. Windows uses a
  different URL shape for custom schemes (`http://artifact.localhost`); only macOS is checked
  here.
- **`changes.jsonl` is omp's private format.** If it is used, the bridge's `hello` reports
  whether it still reads; otherwise versions fall back to ompi's own copies.
- **Pages written for the web expect a CDN.** D3's Allow covers it; the instruction asks for
  self-contained pages first.
- **A wider right panel narrows the chat.** Under 1000 px the window shows one side panel
  already (`app.vue`); the stage follows that rule, and below it takes the chat's place with a
  back control.
