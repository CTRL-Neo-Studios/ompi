# QoL1 — plan

Written 6 December 2026. Status: P1–P6 done; faults found after and the micrographics work are
in `QOL1-PATCH1.md`. Seven requests from the user, kept under the numbers they gave them.
Decisions D1–D4 (§4): the user ruled on D2, D3 and the sidebar's count on 6 December; D1 and D4
proceed on their defaults.

## 1. What was asked

1. **Sidebar:** the 10–15 most recent projects, not all of them.
2. **Header:** the project crumb's list gets a height limit and a search at the top; the
   session's name can be changed before its first message (today only after).
3. **Composer:** an option for Markdown input.
4. **Home:** a page of its own with every project, then a short list of recent conversations,
   so the sidebar doesn't have to carry all projects.
5. **New-session page:** micrographics and motion, so it invites starting work.
6. **Thinking indicator** (added 6 December 2026): "Current thought expand thing is boring."
   Reference: Nuxt UI's `ChatMessages` example "With indicator slot"
   (<https://ui.nuxt.com/docs/components/chat-messages#with-indicator-slot>): a 4×4 dot matrix
   stepping through patterns, beside a status line in mono that scrambles from one phrase to the
   next.
7. **Context menus** (added 6 December 2026): "the lack of use of right-click context menus
   throughout the app. As if they don't exist."

## 2. Today

| Item | Where | What it does now |
|---|---|---|
| 1 | `AppSidebar.vue` (`projects`) | Lists every workspace, newest activity first (`useWorkspaces.ts`), 8 sessions each. |
| 2 | `SessionHeader.vue`, project crumb | A `UDropdownMenu` with a row per workspace: no height limit, no filter. The session crumb beside it already is a `UPopover` holding a `UCommandPalette` (`max-h-72 w-80`, with search). |
| 2 | `SessionHeader.vue`, `rename()` | Needs `meta`, the session's row in the index read from disk. omp writes the file with the first message, so the title button is disabled until then. |
| 3 | `Composer.vue` | `UChatPrompt`, a plain textarea. Sent messages show as plain text (`MessageItem.vue`, `whitespace-pre-wrap`). |
| 4 | none | No Home. The nearest thing is `EmptyTab.vue` (view kind `empty`, ⌘T "New session in…", titled "New session"): a greeting, a prompt box with a project picker, six recent sessions. |
| 5 | `SessionTab.vue`, the session's empty state (⌘N) | The folder's name at 30–36 px and "What should omp do here?". |
| 6 | `TurnParts.vue`, `Transcript.vue` | Thinking is a `UChatReasoning`: a chevron and "Thinking…" in a shimmer, then "Thought for N seconds", folded by Settings › Appearance › Thinking. Before the first token the turn shows a bare `UChatShimmer` "Thinking…". |

## 3. Design

### 3.1 Home (item 4)

The `empty` view becomes Home. Its kind keeps the id `empty` (it is stored in `tabs.json`, so
nothing needs migrating); its title is "Home", ⌘T opens it (listed as "Home" in place of "New
session in…"), and the sidebar gets a Home row under Search, lit while Home is in front.

Top to bottom:

1. The greeting and the prompt box with its project picker, as now (D1).
2. **Projects**, all of them, as a grid of compact cards (auto-fill, 220 px minimum). A card
   has the name, the path with `~`, how many sessions, when it was last active, a 12-week
   activity row (§3.4's strip, one row high), and a spinner or dot while a session in it runs or
   waits for the user. A click opens the project's newest session, or starts one if it has none
   (what the header crumb does today). Hover shows "New session"; the "…" menu has New session,
   Reveal in Finder, and Remove for folders the user added. A filter box sits above the grid
   once there are more than 12 projects (name and path). "Open a folder…" is the last card.
3. **Recent**: eight conversations across projects (today's list): title, project, age.

Cost: a card needs counts and dates only, so one pass over the session list builds them
(`projectFacts`, a pure function with a test) and no project's sessions are nested. Cards are
plain buttons; their menus mount on hover (`Bare`, as the sidebar's rows do).

### 3.2 Sidebar (item 1)

- The most recently active projects, as many as Settings › Appearance › Sidebar › "Recent
  projects" says (default 12, from 3 to 50; ruled by the user), plus any project with a session
  open in a view (the row you are in must not vanish because its project is old).
- Under them, when there are more: an "All projects · 37" row that opens Home.
- "Open a folder…" in the sidebar starts a session in the new folder, as the header's does. A
  folder with no sessions sorts last and would otherwise not show.
- Not planned: pinning a project. The crumb, ⌘K and Home reach the hidden ones.

### 3.3 Header (item 2)

- **Project crumb:** the session crumb's popover, reused: `UPopover` + `UCommandPalette`,
  `max-h-72 w-80`, "Search projects" at the top; rows are name and shortened path with the
  current one marked; then "Open a folder…" and "All projects" (Home).
- **Rename before the first message:** read as a fault to fix. omp already allows it (§7), so
  the change is ompi's alone: with a live process the title button calls `session.rename()`
  (`set_session_name`) and needs no `meta`; the header already shows `state.sessionName`. Until
  the first message omp has no file to keep the name in, so the session keeps it and sets it
  again if its process restarts first (the idle reaper). The sidebar still has no row for the
  session until its first message: there is no file to list.

### 3.4 New-session page (item 5)

The page is the session's empty state, what ⌘N opens (D4). It stays left-aligned in the
transcript's column, above the composer. Everything on it is a fact about the project or does
something; nothing is ornament.

1. **The project's name,** large, resolving out of the app's dot grid once (a dotted mask that
   closes to solid, CSS only, about 450 ms).
2. **A facts line** in mono: the path with `~`, sessions, last active, the model and access
   level the session will start with.
3. **An activity strip:** 12 weeks by 7 days of dots, brighter for more sessions that day,
   filling in from the left on entry (the Usage dialog's draw-once pattern: `grow`, 5 ms apart).
   Hovering a dot names the day and its sessions. A project with no sessions shows the empty
   grid and "First session here". One component (`ActivityStrip`) serves this and Home's cards.
4. **Continue:** the project's last three conversations: title, the last thing asked (one
   line, dimmed), age. A click opens it.
5. **A hint row** in mono: Enter to send, `/` for commands, ⇧⌘P for plan mode. In plan mode the
   line "Plan mode is on. Describe what to plan." stays.
6. **The field** (Default and Technical) pulses once as the page enters, through a `pulse()` on
   `useField`, so the composer's patch wakes with the page.

Rules, from UI-OVERHAUL (invisible motion; charts draw once on entry):
- Motion happens on entry only, staggered, done within 700 ms. Nothing loops: an idle
  new-session page must cost what it costs today.
- Reduced motion shows the final state at once. Minimal shows the facts as plain text, without
  the strip or the dot reveal (the `.micro` / `.plain` convention). Technical sets labels in mono.
- No new host command: `SessionMeta` already has `created`, `lastActivityMs`, `lastPrompt` and
  `title`. The strip counts a session on the day it was created and the day it was last active;
  it knows nothing of the days between. No git facts (branch, changes): they don't reach the
  frontend today and would need a Rust command.

### 3.5 Markdown in the composer (item 3)

A setting, off by default: Settings › Appearance › Composer › "Format Markdown as you type".
Off, the composer is today's textarea, untouched, and loads nothing new.

On (D2 as ruled), the textarea gives way to Nuxt UI's `UEditor` (TipTap) with
`content-type="markdown"`, loaded as its own chunk, and a small set of marks only: **bold**,
*italic*, ~~strikethrough~~, `inline code`, code blocks, bulleted and numbered lists. Typing the
Markdown (`**`, `*`, `~~`, `` ` ``, a fence, `- `, `1. `) formats in place, and ⌘B, ⌘I, ⇧⌘X, ⌘E
do it to a selection; ⌘Z straight after a conversion gives the typed characters back. Headings,
quotes, links, tables, rules and images are not enabled: typed, they stay text. Pasted text goes
in as plain text, never parsed as Markdown: pasted code must arrive as it was.

**A larger box** (asked with D2), in both composers whatever the setting: a control at the
composer's top right switches between today's height (grows to ten lines, then scrolls) and a
tall box of about 60% of the panel, so a long prompt can be read and edited whole. It goes back
to the short box after sending. Not remembered across launches.

What must keep working, each one a check in P4:
- Enter sends. Shift+Enter is the editor's own Enter (new line, next list item, next code line).
  ⌘Enter queues. Esc stops the turn or dismisses a request.
- The `/` menu, pasted and dropped images and files, text placed by the app (`composerInsert`:
  plan drafts, "Ask omp to change it", "Send to omp"), focus on mount and on switching views,
  the draft kept per session, input methods (IME).
- What omp receives: the editor's Markdown. Text typed with no Markdown in mind must arrive
  exactly as a textarea would have held it: `src/**/*.ts`, `__init__.py`, `a * b * c`, `<div>`,
  `#123`, `C:\path`, `$HOME`, `/plan fix it`, `local://artifacts/x.html`, a pasted stack trace.
  This is checked before anything is built (P4.0). If the serialiser escapes or rewrites such
  text and can't be configured not to, that goes back to the user before P4.1.
- With the option on, the user's own messages in the transcript render as Markdown
  (`OmpMarkdown`, which already drops raw HTML) (D3). "Edit and resend" keeps editing the source.

The editor is also what the catalog's §6 would stand on (`@` mentions and pastes as inline
chips; `UEditor` has a mention menu). QoL1 builds none of that.

### 3.6 Thinking indicator (item 6)

One component, `ThinkingIndicator.vue`: the reference's 4×4 dot matrix (2 px gap, 16 px square)
and a status line beside it, used in two places:

1. **While the turn waits for its first token** (today's bare shimmer in `Transcript.vue`).
2. **As the thought's toggle** (`TurnParts.vue`). `UChatReasoning` exposes no slot for its
   trigger, so the thought becomes a button and a fold of our own, keeping what it does today:
   opens while streaming unless the setting is Folded and the user has not opened it, folds 500 ms
   after the thought ends (not in Expanded), the user's toggle wins, Preview's two dimmed lines.

The status line says what is happening, not a rotation of stock words (the reference cycles
"Searching / Reading / Analyzing / Thinking" on a timer; ompi has the facts):
- "Thinking" while thinking streams; "Writing" while reply text streams;
- the running tool's verb and subject from `toolCallView` ("Reading src/app.vue", "Running
  bun test"), the newest running call;
- each change scrambles from the old text to the new over 15 frames (the reference's
  `scramble`), only on a change, never on a timer;
- settled, the toggle reads "Thought for 4 seconds" with the matrix still and dimmed.

The matrix steps through the reference's four patterns at 120 ms a step, only while the turn
streams: one `setInterval` per mounted indicator, and at most two are mounted (the live turn's).
In Default it takes the accent, as the `.spin` glyph does; Technical sets the line in mono
uppercase like its other labels; Minimal shows today's shimmer and no matrix. Reduced motion: the
matrix shows one still pattern and the text changes without scrambling.

## 4. Decisions

- **D1. Home keeps the prompt box.** Default: yes. ⌘T then still starts a session anywhere by
  typing. Without it Home is projects and recent conversations only, and ⌘N (in the current
  project) is the one way to start.
- **D2. What "Markdown input" is. Ruled 6 December 2026:** formatted as you type, in the editor,
  with only bold, italic, strikethrough, inline code, code blocks and the two kinds of list
  (§3.5); not headings or more. Plus a way to enlarge the prompt box (§3.5). Not chosen: the
  plain box with shortcuts only.
- **D3. Sent messages render as Markdown** only while the option is on. **Ruled: yes.**
- **The sidebar's count is a setting** (§3.2). Ruled 6 December 2026, in place of the fixed 12.
- **D4. Which page item 5 means.** Default: the session's empty state (⌘N), as designed in
  §3.4, with Home getting only the activity row on its cards. Say so if Home was meant too.

## 5. Phases

Each phase leaves the app working and ends with typecheck, eslint, `bun test ./app ./test` and
a look in the e2e harness (Minimal, Default, Technical; light and dark). Performance is judged
on the WKWebView production build, on the terms of `PERFORMANCE.md`.

**P1 — Header (item 2).** `SessionHeader.vue`: the project crumb as a popover with search; the
title button renames a live session directly. `useSession.ts`: the name kept and set again when
a process restarts before the first message; a test with the fake host.
- Exit: with 40 projects the crumb's list is 288 px high, filters as typed, and Enter opens the
  first match; a session renamed before its first message shows the name in the header, keeps it
  through the first turn, and has it in the sidebar afterwards (real omp, e2e harness).
- **Done 6 December 2026.**
  - The project crumb opens the session crumb's kind of popover: "Search projects", one row
    per project with its path (`~` for the home folder, `tildePath`, now shared with Settings ›
    Projects), the current one marked, "Open a folder…" under them; 288 px high at most.
  - The title renames through the session's own process when one is running, so a new session
    can be named before its first message; a stopped session renames through its file as
    before. `useSession` keeps that early name and gives it again to a process that restarts
    before the first message (a fake-host test).
  - e2e harness, real omp (gemma4): with 41 projects the list stayed 288 px and "demo-1" left
    ten rows; a new session renamed "Dice probability notes" kept the name through its first
    turn (omp's own title didn't replace it), and its sidebar row has it.
  - Not checked: Enter on a filtered row (the palette's own behaviour, the same one the session
    crumb uses).

**P2 — Home and the sidebar (items 4 and 1).** `projectFacts` and `activityByDay` in
`utils/sessions.ts` with tests; `ActivityStrip.vue`; `EmptyTab.vue` grows into Home; the Home
row, the count setting and "All projects" in `AppSidebar.vue`; the shortcut's label; the
palette's entry. One fixture and workload in the perf runner: `home-60`, a store of 60 projects
with 20 sessions each.
- Exit: Home lists all 60 and filters them; the sidebar shows 12, plus the project of an open
  session outside those 12; opening Home is no slower than opening Settings in the same run
  (longest frame); `startup-5000` first rows no slower than before.
- **Done 6 December 2026.**
  - Home (`EmptyTab.vue`, still kind `empty`; title "Home", ⌘T, a Home row in the sidebar and
    in ⌘K): greeting and prompt box, then every project as a card (name, `~` path, sessions and
    last activity, twelve weeks as one row of dots, a spinner or dot while one of its sessions
    runs or waits; click opens its newest session; New session and a menu on hover), a filter
    over 12 projects, "Open a folder…" as the last card, then eight recent conversations.
  - `projectFacts` and `activityByDay` in `utils/sessions.ts` (tests: copies folded, both
    dates, dates outside the strip or unreadable); `ActivityStrip.vue` (one row or seven, draws
    in only with `animate`: a hidden view that shows again replays CSS animations).
  - Sidebar: as many projects as Settings › Appearance › Sidebar › "Recent projects" (3–50,
    default 12), plus any with a session open; "All projects · N" opens Home; "Open a folder…"
    starts a session there. The shortcut `newView` is now `home`.
  - Production build, `home-60@t0` (now in `full`; `test/perf/results/qol1-p2/`): all 60
    projects listed, the filter left 1 for "project-12", input p95 17 ms; the sidebar showed 12,
    and 13 with a session open in the oldest project. Opening Home, longest frame: 258 ms the
    first time (Settings 930 the first time), 38 ms after (Settings 36). The first build gave
    each card a tooltip and two Nuxt UI buttons: 99 ms after, with 3,078 `Teleport` updates; the
    card's actions are plain buttons now.
  - `startup-5000` first rows: 531, 534 and 629 ms in three launches, against 460 at `fix-3`
    (before Artifacts and QoL1). Not from P2: with Home's grid switched off the same build gave
    533 and 538. Not taken apart further.
  - e2e harness: Home in Default light, Technical dark and Minimal light; 21 projects with the
    cap at 12 and at 5; the setting's row.

**P3 — New-session page (item 5).** The empty state in `SessionTab.vue` as its own component;
`pulse()` on `useField`.
- Exit: screenshots of the three presets, light and dark, and of reduced motion; the entrance
  has no frame over 34 ms; `idle-cpu@t0` reads as it does today (nothing loops); starting a
  session (`start:open`) is no slower.
- **Done 6 December 2026.**
  - `NewSessionStart.vue` in place of the name and "What should omp do here?": the name resolves
    out of a 6 px dot mask (a registered `--dot` growing until the dots close, 450 ms); a facts
    line (path with `~`, sessions, last active, or "first session here"); the seven-row strip
    drawing in column by column; "Continue" with the last three conversations (title, last
    prompt when it differs, age); the keys (Enter, `/`, ⇧⌘P), or the plan-mode line. Each block
    steps in after the name; all done within about 700 ms.
  - Not on the facts line, unlike §3.4: the model and the access level. The composer's row just
    below already shows both.
  - `useField().pulse()`: a decaying `kick` (1 to 0 over about a second) brightens the composer's
    patch by up to half and runs the clock faster in Default, and lifts the glow in Technical;
    skipped with reduced motion.
  - Minimal: no strip, no dot mask. Technical: the "Continue" label in mono capitals.
  - Production build (`test/perf/results/qol1-p3/`, against `qol1-p3-before`, the same build with
    the old empty state): opening a new session, longest frame 26 ms in both, nothing over
    33 ms; `start:open` 220 ms against 280; `idle-cpu@t0` 1.4 / 1.2 / 1.0 % (app / WebContent /
    GPU) against 4.1 / 4.1 / 4.3 (that run was unfocused and had 82 Overview updates: noisy, but
    nothing on the new page loops).
  - e2e harness: Default light and dark, Technical dark, Minimal light, mid-entrance and settled.
    Not checked: reduced motion (the harness's browser can't emulate it).

**P4 — Markdown in the composer (item 3).**
- P4.0, the check: the corpus of §3.5 typed and pasted into `UEditor` in a scratch page, in
  WKWebView; what it serialises to; its chunk's size; typing latency at 200 turns. Outcome
  written down here before P4.1 starts: build it, or take what fails back to the user.
- **P4.0 done 6 December 2026** (TipTap 3.35.1 with `@tiptap/markdown`, in the e2e harness's
  WebKit; 18 literal strings and 7 formatted ones, typed key by key through the input rules
  and pasted with `view.pasteText`). The stock pairing fails as feared:
  - Typing: `__init__.py` turned bold, `a * b * c` and `use _foo_` turned italic (the
    underscore and loose-star input rules).
  - Paste: parsed as Markdown, with the same results.
  - `getMarkdown()` escapes and rewrites: `src/\*\*/\*.ts`, `snake\_case\_name`, `&lt;div&gt;`,
    `C:\\path`, `\[x\](y)`, `&gt; not a quote`; a pasted stack trace gains a blank line between
    every line.
  - Fine: `#123`, `$HOME`, `/plan fix it`, `local://…`, `1) one`, `# not a title`, and the
    seven formats themselves.
  - All three are ompi's choices, not limits, so P4.1 builds it with three changes: (1) the
    message is serialised by ompi, not `getMarkdown()`: text as typed, never escaped, marks
    wrapped in their delimiters, a line per paragraph, list items as `- ` and `1. `, a code
    block fenced; (2) input rules only for `**x**`, `*x*`, `~~x~~` and `` `x` `` with no space
    just inside the delimiters, never underscores, plus `- `, `1. ` and a fence at a line's
    start; (3) paste is always plain text, a paragraph per line. The corpus becomes a test of
    the serialiser.
  - The editor goes in through `UChatPrompt`'s `#body` slot with `UEditor`, Nuxt UI's own
    pattern (the "With an editor" example, which the user pointed to), so the composer's
    footer, files and submit stay as they are.
- P4.1: the setting; the editor path in `Composer.vue` behind it; the larger box, in both
  paths; the probe's `type`, `paste-50k` and `slash-menu` workloads able to drive either path;
  sent messages as Markdown.
- Exit: every line of §3.5's list passes with the option on; with it off the editor's chunk is
  never requested and `type@t200` reads as before; with it on, typing stays under 20 ms p95 and
  a 50,000-character paste costs at most twice the textarea's.
- **Done 6 December 2026.**
  - Settings › Appearance › Composer › "Format Markdown as you type" (`composer.markdown`, off
    by default; in the settings search).
  - `ComposerEditor.vue`: `UEditor` (JSON content) in `UChatPrompt`'s `#body`, loaded with
    `defineAsyncComponent` only when the option is on. Starter kit without headings, quotes,
    rules, links and underline; input rules only for the lists, code blocks and
    `composerMarks`; no paste rules.
  - Keys reach the composer's own handler first (`handleKeyDown`), so Enter sends, ⌘Enter
    queues, Esc stops, the `/` menu's arrows, Tab and Esc and the request slot's keys work
    unchanged. Shift+Enter is the editor's Enter: a new paragraph, the next list item, a new line
    in code; it leaves an empty list item, leaves a code block after two blank lines, and turns
    a line holding just ```` ``` ```` or ```` ```ts ```` into a code block.
  - `utils/composer-markdown.ts`: `promptText` (the message, as typed), `plainDoc` and
    `plainParagraphs` (text the app inserts, and every paste), `INPUT_RULES`, and
    `bubbleMarkdown`, which escapes what the composer doesn't format (`_`, `<`, `[`, `#`, `>`,
    `|`, `1)`, `---` lines) so a sent bubble shows `__init__.py` as typed. 25 tests.
  - The arrows in the composer's corner make either box 55vh tall; sending makes it short again.
  - Sent messages, and the pending one, render through `OmpMarkdown` with the option on.
  - The probe's `type`, `paste-50k` and `slash-menu` drive whichever box is shown; `~md` on a
    run turns the option on (`type@t200~md`).
  - e2e harness: the corpus typed and pasted comes back exactly; Default light, Technical dark,
    Minimal light. With the option off no TipTap or `ComposerEditor` module is requested.
  - Prod (`qol1-p4`):

    | run | textarea | editor |
    |---|---|---|
    | type@t200 input p95 | 17.0 ms | 19.7 ms |
    | type@t200 max frame | 19 ms | 41 ms (one frame) |
    | paste-50k → next frame p95 | 16 ms | 39 ms |
    | paste-50k max frame | 260 ms | 52 ms |
    | slash-menu key p95 | 15 ms | 17 ms |

  - Exit: typing holds. The paste's frame is 2.4× the textarea's, over the 2× bound: laying
    out a paragraph per line is what a rich editor costs (in the dev build the paste and its
    update take 11–19 ms, serialising under 1 ms). Its longest frame is a fifth of the
    textarea's. The user accepted the cost.

**P5 — Thinking indicator (item 6).** `ThinkingIndicator.vue`; the status from the live turn (a
pure function with a test: segments and running tools → the line); the thought's own fold in
`TurnParts.vue` with today's behaviour per setting; the waiting shimmer replaced.
- **Done 6 December 2026.**
  - `ThinkingIndicator.vue`: the matrix is a CSS mask stepped through the reference's four
    patterns (`matrixCss` in `utils/dots.ts`, injected by `plugins/dots.client.ts`), 32 steps of
    120 ms, so it runs no script; it animates only while `active`. The line scrambles over 15
    frames on a change, never on a timer; a screen reader gets the plain text. Default: accent
    dots, mono line. Technical: dim dots, mono uppercase. Minimal: the line alone, in the body
    face. Reduced motion: a still matrix, no scramble.
  - `ThoughtFold.vue` replaces `UChatReasoning` (on `UCollapsible`): opens as a thought starts
    streaming, folds 500 ms after it ends (not in Expanded, nor once toggled while streaming),
    "Thinking" → "Thought for N seconds", or "Thought" for one it didn't see stream. Its body
    unmounts when folded (`UChatReasoning` kept it mounted). Preview's two lines are unchanged.
  - `liveStatus` (`utils/omp/tools.ts`, tested): the newest running tool's sentence, else
    "Writing" while text arrives, else "Thinking". It shows under the live turn (`LiveTurn.vue`)
    unless the newest part already says it (a streaming thought, a running tool row), and in
    place of the waiting shimmer in `Transcript.vue`. A turn waiting on the model after a tool
    should now show "Thinking", where it showed nothing (from the code; not seen in the harness).
  - e2e harness (gemma4): waiting, thinking, "Thought…" scrambling into "Thought for N
    seconds", "Writing" under the reply, settled; Default light, Technical dark, Minimal light.
  - Prod, before (`qol1-p5-before`) and after (`qol1-p5`):

    | run | p95 before | p95 after | max frame before | max frame after | DOM nodes after |
    |---|---|---|---|---|---|
    | thinking@t40 | 18 ms | 18 ms | 93 ms | 106 ms | 5738 (5843 before) |
    | prose-200@t40 | 18 ms | 18 ms | 289 ms | 291 ms | 11065 (11125) |
    | idle-cpu@t40 | 16 ms | 17 ms | — | — | web CPU 4.2 % (4.0) |

  - Exit: frame times hold; nothing animates once the turn settles (idle CPU unchanged). Not
    seen: a running tool's line (the local model called no tools), Technical while thinking
    (the model didn't think on that prompt), and the Preview and Expanded fold settings, whose
    logic is carried over unchanged.
- Exit: screenshots in the three presets while thinking, while a tool runs and settled; the four
  fold behaviours (Folded, Preview, Expanded, user toggle) as before; `thinking@t40` and
  `prose-200@t40` hold their frame times; nothing animates once the turn settles (`idle-cpu`).

**P6 — Context menus (item 7).** Right-click gives the menu a row already has, on every row
that has one, and a few that have none:
- Sidebar: a session row (its "…" items), a project row (its "…" items); Home's cards.
- Transcript: a message (Copy, Edit and resend or Edit, Rewind to here, Show in tree, Fork from
  here: the hover row's actions), a tool row (Copy command or path, Copy output), an artifact
  card (Open, Reveal in Finder, Copy path).
- Text selected anywhere in the transcript: Copy, and "Ask omp about this" (the selection quoted
  into the composer).
- Right sidebar: a changed file (Reveal, Copy path), an artifact (Open, Save as…, Reveal).
- Built on Nuxt UI's `UContextMenu`, which mounts on the right-click, never per row (a menu per
  transcript row would cost what the hover menus cost before they were made lazy). Elsewhere
  WebKit's own menu stays (inputs: cut, copy, paste, spelling).
- Exit: each of the above in the e2e harness; `scroll@t200` and `open@t200` unchanged.
- **Done 6 December 2026.**
  - `utils/menus.ts`: `v-menu="() => items"` (`vMenu`, imported where used) marks an element;
    the items are built only on the right-click. One `UContextMenu` around the shell in
    `app.vue` shows the nearest element's menu (`menuAt`; an empty one gives way to its
    parent's), and is disabled when there is none, so WebKit's own menu shows (text fields
    included). The host wraps every item's `onSelect` so a failure shows a toast. `copyItem` and
    `revealItem` are the shared items.
  - Where: sidebar project rows and session rows (their "…" items), Home's cards, messages
    (Copy, Edit and resend or Edit, Rewind to here unless a turn runs, Show in tree, then the
    More menu's Retry, Fork from here, Label), tool rows (Copy command, path or URL; Copy
    output), artifact cards (Open, Reveal in Finder, Copy path), changed files (Show the change,
    Reveal in Finder, Copy path) and the artifact stage (its "…" menu). The Tree and Artifacts
    tabs keep the context menus they had.
  - Selected text under the pointer: Copy and "Ask omp about this", which quotes it after the
    composer's draft (`composerInsert` gained `append`). The selection is read on the button's
    press: macOS WebKit can select the word under a right-click before the menu event, which
    would look like a selection the user made (not seen in the harness's WebKit, which doesn't).
  - `artifactPath` (`utils/omp/artifacts.ts`) replaces the path built inline in `ContextPanel`.
  - e2e harness: each menu above but the changed files' (no session there changed files) and
    the stage's; a right-click in the composer gets WebKit's menu.
  - Prod: `scroll@t200` p95 18 ms and longest frame 247 ms, as before (18, 250). `open@t200`
    run first after launch: 1247 ms settled against 1171; run again, 481 ms with a 117 ms
    longest frame. The difference is the first-run effect, not the menus.

P1–P3 don't depend on each other beyond P3 using P2's strip. P4 is the largest and the only one
that may change shape after its check. P5 and P6 stand alone and can go in any order.

### Fixes along the way

- **Icons blank in the built app.** `@nuxt/icon` fetched any icon outside Nuxt UI's own set from
  the Iconify API, which the app's CSP blocks, so Home, All projects, Open a folder and others
  were blank in the built app (fine in the e2e harness, which has network). `nuxt.config.ts` now
  bundles every `i-…` name the app's sources use and never fetches: 136 icons, 58 kB; all 118
  names found in `app/` are in the built bundle.
- **Sidebar project rows** end in nothing now: the chevron sat 30 px in from the right edge
  (room for the "…"), out of line with the shortcuts, counts and times below it. The folder
  icon opens and closes with the project instead.
- **"omp stopped … No such file or directory".** A session nothing was sent to has a file name
  but no file (omp writes it with the first message). Reopened after a restart or the idle
  reaper, ompi resumed the missing file: the e2e harness's store guard (`e2e.rs`) failed on it
  (the message seen), and the app passed `--resume` on it. Both now start it as a new session
  (`host.rs`, with a test on the fake omp's arguments; `e2e.rs` checks only files that exist).

## 6. Risks

- **A formatting editor changes text meant literally** (globs, paths, code). P4.0 exists for
  this, plain-text paste limits it, and the option is off by default.
- **Two composer paths.** Every later composer feature has to work in both, or the editor has to
  become the only one. The catalog's §6 will force that choice.
- **Item 5 is taste.** The design keeps to facts and one entrance; if it still reads as boring,
  the next step is a mockup with alternatives, not more motion on this one.
- **The activity strip is approximate:** two dates per session.
- **A hidden project.** Someone working in thirteen projects at once loses one from the
  sidebar. The open-session rule covers the ones in use; pinning is the answer if it comes up.

## 7. Checked while planning

- **Renaming before the first message works in omp** (19.4.5, over RPC with the bridge):
  `set_session_name` succeeded on a session with no messages, `get_state` reported the name,
  there was no file on disk until the first turn, and after it the file held the name
  (`title_change`) and `get_state` still reported it.
- **`UEditor` is already here:** Nuxt UI 4.13.1 ships it, with `@tiptap/markdown`, the mention
  and placeholder extensions in `node_modules`. No new dependency. Not checked: its size, its
  typing latency, what it serialises (P4.0).
- **The data for §3.1 and §3.4 is already in the frontend** (`SessionMeta`). No git data is.
