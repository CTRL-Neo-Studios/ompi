# Ompi Artifacts — plan

Written 6 December 2026. Status: A0–A5 done (§6, A0's results in §8); D1–D6 decided. Opening
the stage costs one 53–88 ms frame, over A5's 50 ms; the user accepted that on 6 December (§6 A5).
Catalogue entry: `sidenotes/missing-features.md` §1.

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

Read in the source and omp 19.4.5's docs, then checked in A0 (§8).

| Piece | Today | Use |
|---|---|---|
| The session's `local://` folder (`<session file stem>/local/`) | omp's `write` creates `local/artifacts/` on first use. Writes there never ask for approval in any access level and are allowed in plan mode. Subagents write to the same folder. Fork copies the whole folder as it is at fork time, even when forking from an earlier message | Where artifacts live |
| The bridge (`ompi-bridge.ts`) | An omp extension in every process ompi starts; already adds a mode to the system prompt in `before_agent_start` and as a hidden first-turn message | How omp is told to make artifacts |
| Tool frames | `write`: `args.path` + `args.content` at start, `details.resolvedPath` at the end. Hashline `edit`: only `args.input` at start (the path is in its `[local://…#TAG]` header), `details.path` + whole-file `oldText`/`newText` at the end. Subagents at ompi's `progress` level: only `recentTools[{tool, args: <path>}]` | How ompi sees an artifact being made |
| Transcripts | The session `.jsonl` and each subagent's `.jsonl` in its folder hold every `write`'s content and every `edit`'s `newText` | The version source (§3.5) |
| `changes.jsonl` | omp's selective-commit journal; skips everything inside the session folder by design | Not usable |
| `artifacts.rs`, `ArtifactsPanel.vue` | Lists the session folder three levels deep, reads text to 512 kB and images to 8 MB, checks that a name stays inside the folder; opens in a dialog | Listing and containment reused; the dialog is replaced |
| The right sidebar | 272 px wide, four text tabs; `showSideTab` | Too narrow to view a page: see D2 |
| `OmpMarkdown`, shiki | Markdown and highlighted code, measured in the performance pass | Documents and source |
| The app's CSP and navigation guard | `frame-src 'none'`; `is_app_url` vets every navigation, subframes included | Both must admit `artifact:` (§4) |
| Tauri IPC | Treats any registered custom scheme as local: a frame on `artifact:` counts as window `main` with all its permissions. Only the invoke key, which the frame can't read, keeps `invoke` out | §4 rests on the sandbox, not on capabilities |

## 3. Design

### 3.1 What an artifact is

**A file in `local://artifacts/`, written by omp with the tools it already has** (D1). One file,
self-contained, no subfolders. Its kind follows from its extension:

| Kind | Files | Shown as |
|---|---|---|
| Page | `.html` | A sandboxed frame; scripts run (§4) |
| Document | `.md` | `OmpMarkdown` (a Markdown table stays a document) |
| Image | `.svg`, `.png`, `.jpg`, `.webp`, `.gif` | An image (`<img>`, so an SVG's scripts never run) |
| Table | `.csv`, `.tsv` | A native table, sortable, the first 5,000 rows |
| Code | any other text | Highlighted source |

Its title is its file name made readable: split on `-`, `_` and case changes, first letter
capital (`theme-token-map.html` and `REST_vs_GraphQL.md` → "Theme token map", "REST vs GraphQL").
No file is opened to list it.

Why a file convention and not a new `artifact` tool: writes already stream and show diffs, can be
edited in place, subagents share the folder, fork copies it, and nothing new has to keep working
across omp versions. A0 showed the model follows the instruction (§8.2). Approval is not a
safeguard here: `local://` writes never ask, so the sandbox (§4) is what protects the user.

### 3.2 How omp comes to make one

The bridge adds the section below in both channels it already uses for modes: the system prompt
on every request, and a hidden message once per session, on the first turn of a session without
one (the second channel took the small local model from 11/15 to 14/15 and stopped its CDN
pages). A setting turns it off. The text is A0's v3 plus the storage line from §8.3 (checked
on Claude in A4):

> # Artifacts
>
> Some answers are a thing the user will keep, look at or reuse: a page, a document, a drawing, a
> chart, a table of data, a standalone program. Make each one an artifact: one file written with
> the `write` tool to `local://artifacts/<name>.<ext>`. The path always starts with
> `local://artifacts/` (not the project folder, not bare `local://`). Name it like a title:
> `local://artifacts/pomodoro-timer.html`, `local://artifacts/http-status-codes.csv`. The user
> sees it beside the chat.
>
> Not an artifact: short answers, explanations, snippets, and changes to the project's own files
> (edit those where they are).
>
> Pick the kind by extension:
> - `.html` page: one self-contained file with its CSS and JS inline. It has no network: no CDN
>   scripts or styles, no web fonts, no remote images; write what you need yourself. It has no
>   storage either (localStorage, cookies): keep state in variables.
> - `.md` document.
> - `.svg` or `.png` image.
> - `.csv` or `.tsv` table.
> - any other text extension: code.
>
> To change an artifact, use `edit` on that same file: not `bash`, not a second file.
>
> Reply with one line saying what you made or changed. Don't repeat its content in the reply.

### 3.3 Seeing it happen

Pure logic over tool calls (`app/utils/omp/artifacts.ts`, tested), next to `insights.ts`.

- **What counts:** a `write` or `edit` that **succeeded** and touched a path under
  `local://artifacts/` (the reply text is never trusted: small models claim writes they never
  made). The path comes from `args.path` for `write` and from the `[local://…#TAG]` header of
  `args.input` for `edit` (one call can hold several files), confirmed by `details.resolvedPath`
  or `details.path` at the end.
- **Changes without an event:** a model can still change a file with `bash`. At the end of each
  turn ompi re-lists the folder; a file whose size or time changed with no event behind it gets
  the "Updated" state too.
- **Subagents:** at ompi's subscription level only the tool name and path arrive; that marks the
  artifact as updated (no streaming).
- **In the chat:** that tool call shows as an artifact card (title, kind, "Created" or
  "Updated", Open) rather than a file-write card. While a `write` runs: "Writing…" with a line
  count.
- **In the sidebar:** the Artifacts tab lists what omp made, newest first, each with its
  version count. The session's other files (tool output, transcripts, pasted images) move under
  a folded "Session files" heading.
- **Opening:** the first time an artifact is created in a turn it opens by itself (D5); updates
  don't steal the view.

### 3.4 Viewing it

It opens beside the chat on a **stage** (D2): the right panel grows to about half the window
(resizable, remembered), with the artifact in it and the tabs behind a back control.

- Header: title, kind, version stepper ("3 of 5"), Preview / Source, and a menu: Copy, Save
  as…, Reveal in Finder, Open outside ompi, Reload.
- While omp is writing it, the stage shows the source streaming; the preview takes over when
  the tool call ends. A page is never re-rendered per token.
- One live page at a time. The frame exists only while the stage is open and the session is
  in front.

### 3.5 Versions

Rust rebuilds them from the transcripts: every successful `write`'s `arguments.content` and
every `edit`'s `details.newText`, from the session `.jsonl` and every subagent `.jsonl` in its
folder, ordered by result time and keyed by the path under `local/` (never the absolute path:
transcripts copied into a fork keep the parent's). A0 rebuilt 13 of 13 versions exactly. The
newest version is always the file on disk; if it differs from the last rebuilt version (a `bash`
change, a fork from an earlier message, an edit outside omp), it is one more version, marked
"changed outside a write". ompi stores nothing of its own.

Known limits: versions follow time, not the conversation tree, so rewinding the chat does not
rewind the file (omp doesn't either). A fork from an earlier message starts from the newest file,
not the file as it was at that message (omp copies it that way).

### 3.6 Changing it

- **Ask for a change:** focuses the composer with "Change local://artifacts/<name>: " (omp
  reads and edits the URL itself; an `@` path would attach the file but can hold spaces).
- **Errors in a page:** uncaught errors and blocked loads show as a count on the stage; "Send
  to omp" puts their text in the composer. Never sent without the user.
- Reading and editing stay omp's: ompi never writes to an artifact.

## 4. Safety

A page is code written by a model, possibly steered by whatever the model read. It gets
nothing by default. Everything here was checked in the production build in A0 (§8.3), except
where marked.

- **Its own origin.** Pages are served by a custom scheme registered in Rust,
  `artifact://localhost/<token>` on macOS, never from the app's origin, `data:`, `blob:` or
  `srcdoc`. The app's CSP gets `frame-src artifact:` (and `http://artifact.localhost`, the
  Windows form). The navigation guard admits a page's URL once per registration
  (`Pages::admit`): it also runs for the window, which must never load a page (as the top
  document a page would get the invoke key). A main-window navigation to a fresh token would
  still pass; only app code can make one.
- **Sandboxed frame, forever.** `<iframe sandbox="allow-scripts">` and nothing more. This is the
  barrier against app commands: Tauri treats the frame as window `main`, and the only thing
  keeping `invoke` out is the invoke key in the parent, which a sandbox without
  `allow-same-origin` can't reach. So: never add `allow-same-origin`, never serve a page outside
  the sandbox, never put the key or app logs where a page can read them. The sandbox also blocks
  storage (`SecurityError`), cookies, clipboard, popups, modals, forms, downloads and top
  navigation.
- **Its own CSP,** sent with the page; the network barrier (the sandbox alone lets remote
  scripts load): `default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src
  'unsafe-inline'; img-src data: blob:; font-src data:; worker-src blob:`. `'unsafe-eval'` and
  `worker-src blob:` are added so libraries a page carries inline work; the sandbox and the lack
  of network leave them nothing new to reach [inference, A3 checks].
- **Only artifacts.** The scheme serves files in the session's `local/artifacts/` and nothing
  else; the URL holds an unguessable token that Rust maps to (session, file, version); the path
  check is the one `artifacts.rs` tests, with both sides canonicalised (omp reports the folder
  as `/var/…` and as `/private/var/…`).
- **Talking to the app.** A small script Rust puts in front of the page reports uncaught errors,
  unhandled rejections and blocked loads (`securitypolicyviolation` with the URL and directive)
  by `postMessage`. The frame's origin is `"null"`, so ompi accepts a message only when
  `e.source` is that frame's window, checks its shape, and treats every string as untrusted
  text. Blocked frame navigations surface on the app's own document; the stage listens there
  too. A link opens in the browser only after the user confirms. WebKit gives a sandboxed page's
  own `error` event only "Script error.", so the script wraps callbacks given to timers, frames
  and event listeners to report what they throw; an error in a page's top-level script still
  reads "Script error.".
- **Network** (D3). Off. When a page tries to load something, the stage names the hosts and
  offers Allow, for that artifact only, which loosens that page's CSP for those hosts.
- **Limits** (D6). A frame shares ompi's one WebContent process and its main thread: a page
  that loops freezes ompi until it stops (a 2 s loop froze it for 2,004 ms), and one that eats
  memory gets the whole view killed at WebKit's 16 GB limit and reloaded (~30 s). Minimum
  measures: ompi never reopens the last open page after a reload, and Rust logs which artifact
  was open when the WebContent process ends (`on_web_content_process_terminate`).
- **Dev builds don't count.** `tauri dev` doesn't enforce the app's CSP on macOS (a frame
  navigated to `tauri://localhost/`). Every safety check runs on the production build.

## 5. Decisions

Approved 6 December 2026, as recommended:

- **D1. How omp makes one:** a file in `local://artifacts/` with the existing tools.
- **D2. Where it opens:** a stage beside the chat.
- **D3. A page's network:** off, with Allow per artifact. A0 confirmed it's needed: the small
  model still reached for CDNs.
- **D4. Kinds:** Page, Document, Image, Table, Code.
- **D5. Opening by itself:** on creation only.

Decided 6 December 2026:

- **D6. How far to isolate a page:** a frame in the app's view, with the minimum measures (§4
  Limits). A runaway page costs the user a freeze or a reload, never data or access. Not
  chosen, for later if pages prove troublesome: a separate webview with its own process, which
  needs a Rust-served shell holding the sandboxed frame, an app permission manifest (today every
  webview label gets every app command) and Tauri's unstable child webviews, which draw over the
  app's menus and dialogs.

## 6. Phases

Functions before interface, as in `FUNCTIONAL.md`. Each phase leaves the app working.

**A0 — Check the ground. Done 6 December 2026; results in §8.**

**A1 — The contract.** `app/utils/omp/artifacts.ts`: path → artifact, kind, title; tool call →
event (write with `args.path`; edit from the `input` header; success only; subagent
`recentTools`). Rust: the artifacts folder, the listing, versions from the transcripts plus the
file on disk, containment with canonical paths. Tests: odd names, `..`, a file outside the
folder, an edit with no `path` arg, a failed edit, a subagent's edit, a forked transcript whose
paths point at the parent, a `bash` change (disk differs from the last write), an edit to a file
that was deleted. The Artifacts tab splits into "Made by omp" and "Session files".
- Exit: artifacts written by a real omp list with their versions in the e2e harness; replaying
  A0's sessions gives their versions exactly.
- **Done 6 December 2026.**
  - Rust `artifacts::history` / `version` (commands `artifact_history`, `artifact_version`;
    tests in `artifacts.rs`). The text-side contract is `app/utils/omp/artifacts.ts` (tests
    beside it). Edits of `local://` files no longer count as project changes in Overview.
  - e2e harness, gemma writing and then editing `local://artifacts/demo-page.html`: the tab
    showed "Demo page · Page · 2 versions"; after an outside append, 3 versions (`write`, `edit`,
    `disk`), each version's text exact.
  - A0's three sessions replayed: the original's 7 versions and the fork's 8 equal the snapshots
    taken as they were written; the fork from an earlier message shows its copied subagent
    edit plus the file on disk, as §3.5 expects.
  - Not covered: an artifact folder on Windows (omp's long-path move), an artifact deleted
    and written again (versions then run across both lives).

**A2 — The stage.** The wider panel and its resize; Document, Image, Table, Code and Source;
the header and its actions; the version stepper.
- Exit: each kind opens beside the chat in Default, Minimal and Technical, dark and light.
- **Done 6 December 2026.**
  - `ArtifactStage.vue` in the right sidebar (`ContextPanel` swaps to it; app.vue keeps which
    artifact each session view has open and widens the column). Width: 45% of the window by
    default, dragged from the stage's inner edge, remembered (`ompi:stage-width`), at least
    360 px, leaving the chat at least 400 px.
  - Header: back, title, kind and the version's line ("Edited by Helper · time"), the stepper,
    Preview / Source, and a menu with Copy, Save as… (Rust `artifact_save` writes that version
    in full), Reveal in Finder, Open in default app (`opener:allow-open-path` under
    `~/.omp`), Reload. It follows new versions while on the newest; on an older one it stays.
  - Kinds: Markdown through `OmpMarkdown`; CSV/TSV as a native table sorted by any column
    (first 5,000 rows); SVG and raster images as images; code and every Source view as one
    highlighted block. Pages show their source until A3.
  - Checked in the e2e harness with one artifact of each kind: Default light and dark, Minimal
    light, Technical dark; the version stepper over a write, an edit and a disk change; the
    resize. Not every kind in every preset and theme.
  - Found on the way: settled messages weren't highlighted at all in the dev harness (the
    observer that starts highlighting waited for a Suspense `resolve` that never came).
    `OmpMarkdown` now retries each frame until its element is in the page. Not checked
    whether the production build was affected.

**A3 — Pages.** The scheme, CSP and guard changes (A0's patch is the starting point), the
sandbox, the script in front, the network bar and Allow, the error count, the D6 measures. The
e2e harness gets an HTTP route on its host serving the same pages and headers, for rendering
only.
- Exit, in the production build: A0's hostile page gets nothing, and a call with a guessed
  invoke key does nothing (the `perf_report` file check); an honest page with a chart and an
  inline library using `eval` works; a page that loops can be recovered from.
- **Done 6 December 2026.**
  - Rust `pages.rs`: tokens (one load each, the last 32 kept), the page's CSP with the hosts
    the user allowed, the script in front (errors, blocked loads, links, an in-memory
    `localStorage`), served on `artifact:` off the main thread; the guard admits a token once;
    `on_web_content_process_terminate` logs the last page served. The stage shows the frame
    only while its session is in front, a warning count with the errors, and a bar naming the
    hosts a page tried with Allow (kept per artifact in `ompi:artifact-hosts`). The e2e host
    serves the same pages and headers over HTTP on a port of its own.
  - Production build, `artifact-pages@t40` (now in the `full` suite; pages in
    `test/perf/pages/`), `test/perf/results/a3-pages/`:
    - hostile: no Tauri globals; the guessed-key IPC call ran nothing (no
      `artifact-guessed-key.json`); every fetch (https, `ipc:`, `tauri:`, `asset:`, its own
      URL), remote image, script and `import()` blocked and reported with its directive; cookies
      empty; IndexedDB, the parent document, `window.open`, `top.location` refused; the link
      click reported for confirmation; its self-navigation to `tauri://localhost/` stopped by
      the app's `frame-src`; loading its URL a second time refused.
    - honest: canvas chart drawn, `new Function` and a `data:` image worked, the in-memory
      `localStorage` kept a value, its uncaught error arrived with its text and stack.
    - loop: the app's timers stalled 3.0 s while it ran 3 s, then carried on.
  - e2e harness: the chart page and its error list; a page loading from a CDN showed the bar,
    and after Allow the library loaded.
  - Not covered: Windows; a page that never stops (the app stays frozen until it's quit; the
    stage isn't saved, so it doesn't reopen); the error count's "Send to omp" (A5).

**A4 — Making and following.** The bridge's section in both channels and its setting (bridge
version 6), the card in the chat, the writing state, the end-of-turn re-list, opening on
creation.
- Exit: "make me a page that…" produces a card, the stage opens, a follow-up "change X" makes
  version 2, on a real omp with the default model; the storage line checked on one prompt.
- **Done 6 December 2026.**
  - Bridge version 6: the §3.2 text in every system prompt, and once per session as a hidden
    `ompi-artifacts` message (not once per process, as first planned: the bridge skips it when
    the session file already has one, so restarts don't pile them up; a mode change in the same
    turn rides in that message). `artifacts.set` turns both off; Settings › Appearance ›
    Artifacts, "Ask omp for artifacts", on by default, applied at start and to running
    sessions.
  - `ArtifactCard.vue` in place of the tool row for a `write` or `edit` of an artifact (a failed
    one stays a row with its error): title, kind, "Created" (the first saved call that made it,
    `firstCalls`) or "Updated", "Writing… N lines" while a write runs, Open. `useSessionHere`
    opens the first artifact a turn creates, in the session in front (`showArtifact`, through
    the side-tab request so a panel that mounts later still gets it).
  - The end-of-turn re-list was already there: the Artifacts tab and the stage reload when a
    turn settles, and a change made by `bash` shows as one more version, "changed outside a
    write". Not built: an "Updated" mark in the sidebar list, and cards for subagents' writes
    (they stay rows in the agent's thread); the plan's exit doesn't need them.
  - Default model, Claude Opus 5.5 (`:low`), through `test/omp-rpc.ts` with the bridge: "a
    pomodoro timer page that remembers how many pomodoros I finished" wrote
    `local://artifacts/pomodoro-timer.html` with no storage and no URLs and said the count
    resets on reload; "make the start button green" was one `edit` of that file; one-line
    replies; the hidden message went out once.
  - e2e harness, gemma4 (the only model it can reach): "a page with a dice roller" showed the
    card and opened the stage mid-turn; "make the roll button green" left a failed edit as a
    row and two "Updated" cards, and the stage moved to version 3 of 3 with the green button
    when the turn ended. The settings switch turns off and on.
  - Found on the way: `useSettings` never read the transcript section back from
    `settings.json`, so Tool calls and Thinking went back to their defaults on every start; it
    now reads every section.

**A5 — Changing, speed, and the rest.** Ask for a change; send the error; keys; README.
Performance, on the terms of `PERFORMANCE.md`: two workloads in the suite (`artifact-open`,
`artifact-stream`: a 2,000-line page written while the stage is open), judged in WKWebView.
- Exit: streaming into an open stage holds the display rate; opening the stage costs no frame
  over 50 ms at 200 turns; typing with a page open stays under 20 ms p95.
- **Done 6 December 2026, but for the 50 ms.**
  - Ask for a change (the stage's pencil, ⇧⌘E) puts "Change local://artifacts/<name>: " in the
    composer: the URL, not an `@` path, since omp reads and edits it itself and an absolute
    session path can hold spaces. "Send to omp" under a page's errors puts them there in a
    `text` block. Neither sends.
  - Keys (Settings › Shortcuts › Artifact), working while typing: ⌘[ and ⌘] step versions,
    ⇧⌘U switches Preview and Source, ⇧⌘E asks for a change. Escape to close was left out: in
    the composer it stops the turn, and the shortcut table keeps one chord per action.
  - Writing as it happens: ompi didn't show a tool call until it started running, so a long
    page was minutes of nothing. `live.ts` now turns a `write`'s `toolcall_start`/`_delta`
    events into a draft call (the deltas are its arguments' JSON; omp's `partial` copy of the
    arguments lags) that `tool_execution_start` replaces in place. The card counts its lines,
    D5 opens the stage as the write starts, and the stage shows the last 300 lines as plain
    text, then the new version once it lands. A real Claude stream replayed through the
    reducer rebuilt the file exactly (quotes, backslashes, tabs, emoji); gemma through Ollama
    sends a tool call whole, so it shows no draft.
  - README: artifacts under "How it works".
  - Production build (`test/perf/results/a5-artifacts/`), both new workloads in `full`:
    - `artifact-stream@t40`: 59.5 fps, p95 19 ms, WebContent 32% CPU. The first try laid out
      the whole written text every delta (54 fps, p95 25 ms, 78% CPU); only its end shows now.
    - Typing with a page open: input p95 11–19 ms over two runs (type@t200 alone: 12).
    - Opening and closing the stage: one 53–88 ms frame each time (the document's first open
      135 ms, probably its first highlight; not taken apart). **Not met.** Most likely the chat
      changing width [inference, not taken apart]: the same one frame a window resize costs
      (PERFORMANCE.md, "Overlays and resize": 70–90 ms, WebKit restyle and layout, no JS).
      Jumping instead of animating the columns changed nothing and was dropped. Meeting 50 ms
      would mean not reflowing the chat: a stage over the chat rather than beside it, or a chat
      column whose width doesn't change. **Accepted by the user, 6 December 2026:** the stage
      stays beside the chat and the one frame stays, as a window resize costs today.

## 7. Risks

- **Pages share ompi's process** (D6). A loop freezes it; runaway memory reloads it.
- **One barrier against `invoke`.** If a future change, a WebKit bug or a Tauri change let a
  page read the parent's invoke key, the page gets every app command. The guessed-key check
  runs in the `full` suite (`artifact-pages`).
- **Small models claim artifacts they never made,** or edit badly and say it worked. ompi shows
  only what a successful tool call or the disk says.
- **Pages written for the web expect a CDN.** D3's Allow covers it.
- **The transcript format is omp's.** The version replay reads `write`/`edit` tool calls and
  results; if it stops matching, the newest file on disk still shows.
- **Windows** is unchecked: a different URL shape for custom schemes (`http://artifact.localhost`),
  and omp moves `local://` to `%TEMP%/omp-local/<sessionId>` when the path would reach 180
  characters, so Rust must find it the same way there.
- **A wider right panel narrows the chat.** Under 1000 px the window shows one side panel
  already (`app.vue`); the stage follows that rule. At the 760 px minimum window the stage
  keeps 360 px and the chat gets about 390.

## 8. A0 results (6 December 2026)

Run against omp 19.4.5, Tauri 2.13.0 on macOS arm64. Full findings, scripts and raw results:
the session's `local://a0/` (`local-folder.md`, `instruction.md`, `frame.md`,
`frame-spike.patch`); perf-runner results under `test/perf/results/a0-frame*/` (gitignored).

### 8.1 The folder and versions (A0.1, A0.4)

Driven as ompi drives omp (same args, overlays and bridge), with `ollama/gemma4`.

- `write local://artifacts/demo.html` lands in `<session stem>/local/artifacts/demo.html` and
  creates the folder. Frames as in §2.
- Approval: no dialog for `local://` writes or edits under Ask first, Edits allowed or Full
  access; allowed in plan mode under Ask first (not run under the other two in plan mode). A
  workspace write under Ask first asks, as before.
- A subagent's write and edit landed in the parent's folder.
- Fork copies the whole folder, already complete when `get_state` returns; the copies are then
  independent. Forking from an earlier message also copies the newest files.
- `@local://artifacts/demo.html` in an RPC prompt is not attached; `@<absolute path>` is.
  `read local://…` works.
- `changes.jsonl` records none of 13 `local://` writes (omp skips its session folder on
  purpose); its record format has also changed between omp releases. Replaying transcripts
  rebuilt 13 of 13 artifact versions exactly (main, plan mode, subagent, after a fork).
- Not run: an artifact changed by `bash`, `eval` or `ast_edit`; the edit tool's other modes;
  very large files.

### 8.2 The instruction (A0.2)

5 prompts that should make an artifact, 5 that shouldn't, each with a follow-up change.

| Model, wording | Made one when it should | None when it shouldn't |
|---|---|---|
| gemma, no section | 0/5 (wrote into the project) | 5/5 |
| gemma v1 | 1/5 (wrong folder) | 5/5 |
| gemma v2/v3, system prompt | 11/15 | 15/15 |
| gemma v2/v3, system prompt + first-turn message | 14/15 | 15/15 |
| Claude Opus 5.5 (`--thinking low`), v2, system prompt | 5/5 | 5/5 |

- No run made an artifact it shouldn't have, or a second file on a follow-up.
- Claude chose the right kind and a title-like name every time, kept pages self-contained,
  and replied in one or two sentences; follow-ups used `edit` four times and `bash` once
  (v3's "not `bash`" line answers that; not run on Claude). Cost: $0.60 for 15 calls.
- gemma's misses were phantom writes (the reply names a file, no `write` was called); 2 of its
  12 pages loaded from a CDN (both with the system prompt only); it sometimes named files with
  `_` and capitals and made tables as `.md`.

### 8.3 The frame (A0.3)

A temporary `artifact:` scheme and probe workload in the production build (patch kept).

- Works: `artifact://localhost/<path>`, inline script and style run, canvas draws, `data:`
  images load, 404 for unknown paths, the frame's CSP header is enforced and every blocked load
  is reported with its URL and directive. The frame's origin is `"null"`.
- `invoke`: `__TAURI_INTERNALS__` is absent in the frame, but `webkit.messageHandlers.ipc` is
  present; a call with a guessed key reached Rust and was rejected; `fetch` to `ipc://` is
  blocked by the CSP and, without it, rejected for `Origin: null`. A control frame given the
  real key ran an app command.
- Blocked by the CSP: `fetch`, `sendBeacon` (still returns `true`), remote images, scripts,
  `import()`, stylesheets, workers, `eval`. Without the CSP, remote scripts and stylesheets load.
- Blocked by the sandbox: storage, cookies, clipboard, `window.open`, `alert`, forms, top
  navigation, downloads. Frame self-navigation to `https:` or `tauri:` was blocked by the app's
  CSP in prod; in `tauri dev` it reached `tauri://localhost/`.
- 100 MB strings and buffers: fine. A 2 s loop froze ompi 2,004 ms. Unbounded memory: WebKit
  killed the view at 16 GB after ~30 s and reloaded ompi.
- A separate window has its own process, but ran every app command although its label had no
  capabilities (ompi declares no app permission manifest).
