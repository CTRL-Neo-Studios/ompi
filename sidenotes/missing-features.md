# Missing features

Written 6 December 2026, after the performance pass. The five features the user named on
5 December as still missing from ompi: "omp computer use in ompi, hub, collab, session, Ompi
Artifacts", under the aim that most of omp's features get an interface in ompi. §6 was added
on 6 December from the user's screenshots of omp's terminal composer; §7 and §8 the same day
from reading all of omp's docs against ompi's code.

**19 December 2026 · W68:** [§24](#24-omp-parity-pass) compares omp 19.8.4 with ompi through
W67. [§8](#8-slash-commands-where-each-one-goes) is the new command inventory. The original
notes used 19.4.5 and 19.4.7; the dated findings below describe those versions unless updated.
This is a backlog, not the order of work. That lives in [the roadmap](../ROADMAP.md).
W81 ran the contract tests on 19.8.12 and read the release notes since 19.8.4.
[W85](../plans/W85-omp-19-9-1.md) checks compatibility through 19.9.1, including approvals, context and saved shell output. Switching a running session's model preset remains separate from editing defaults in Settings.

**Where to look for more:** <https://omp.sh/docs> (added at the user's word, 6 December 2026),
source at <https://github.com/can1357/oh-my-pi/tree/main/docs>. It covers everything omp does,
so it is the list to hold ompi against. §7 is that comparison for the user-facing pages; the
authoring pages (extensions, subagents, MCP servers, SDK, RPC, ACP, headless) were left out.

Smaller requests that aren't missing omp features have plans of their own: `plans/QOL1.md`.

| # | Feature | Status | Plan |
|---|---|---|---|
| 1 | Ompi Artifacts | Built: A0–A5; W14, artifacts as tools the user edits (editing by hand, the document editor, comments, the grid, page, image and code tools); W19, rows, tiles and the catalog. Left: printing and the clipboard checked in the built app (`plans/W14-artifacts.md` §6 (n)) | `plans/ARTIFACTS.md`, `plans/W14-artifacts.md`, `plans/W19-artifact-fold.md` |
| 2 | Computer use | Built as W36: the switch, cards in words, the live line with Stop, Settings › Computer use. Left: §2's "Missing" | `plans/W36-computer-use.md` |
| 3 | Hub | Built as W39: the Agents view, messaging a finished or parked agent. Left: §3's "Missing" not covered by W39 (see the plan's §6) | `plans/W39-agent-hub.md` |
| 4 | Collab | Built as W67: join in the browser and copy invites from existing local hosts. Left: hosting and joining inside ompi (§4) | [plans/W67-collab.md](../plans/W67-collab.md) |
| 5 | Sessions | W50: search, export, share, copy, pins, move, unfinished marks and storage. W72: ownership, continue a main turn, clear context and reconnect. Left out: import, full tool recovery, archived sessions | `plans/W50-sessions.md`, `plans/W72-queue-and-session-control.md` |
| 6 | Composer: `@` mentions, pastes, suggestions | Built: W15 (files), W35 (the suggestion, the recap, ↑ ↓), W42 (every other kind of `@`, pastes, picture markers, Ctrl+R, side questions, Send later, keywords, find). Left: §6.1's "Missing" | `plans/W15-mentions.md`, `plans/W35-empty-composer.md`, `plans/W42-composer.md` |
| 7 | Everything else in omp's docs (144 entries, §7) | Built in part: jobs and to-dos, W5 (what is loaded), W8 (accounts), W9 (memory), W10, W17 and W33 (git, review), W11 (approvals), W16 (worktrees), W34 (the browser), W41 (`!cmd`, a terminal), W42 (§7.2's composer rows), W43 (§7.3, modes: all but Vibe, Autoresearch and Ratchet), W44 (§7.1, seeing what omp is doing: all but commands that need typing) | each row says |

## 1. Ompi Artifacts

- **What it is:** ompi's version of Claude Artifacts. omp makes a page, document, table or
  image as its own piece of work; ompi shows it beside the chat, keeps its versions and lets
  the user ask for changes.
- **In omp:** no such concept. The nearest thing is the session's `local://` folder
  (`<session>/local/`), where omp can write files that belong to the session and are copied
  on fork.
- **In ompi today:** on request omp writes a page, document, image, table or program as one
  file in `local://artifacts/`. A reply ends with a tile for each; they open on a stage beside
  the chat, each in a sidebar tab of its own (W20), with every version, and each kind has its
  tool: a Markdown editor with comments both
  ways, a grid, a page's sizes, console and Point at…, an image's zoom and PNG export, a code
  editor. The user's edits are saved, versioned and told to omp. [W86](../plans/W86-artifact-folders.md)
  adds folders with search, moves and previews. Other session files stay separate at the root.
- **Missing:** publishing and share links; a library across sessions; artifacts of several
  files; pages that need a build step, call the model or store data; comments on tables, pages
  and images; artifacts a subagent made as tiles (`plans/W14-artifacts.md`, "Not in W14";
  `plans/W19-artifact-fold.md`, "Not in W19").

## 2. Computer use

Built as W36 ([plans/W36-computer-use.md](../plans/W36-computer-use.md)).

- **In omp:** the `computer` helpers in the eval tool control the desktop: list windows and
  displays, take screenshots, send keyboard and pointer input, read and act through
  accessibility trees, read and write the clipboard. Off by default (`computer.enabled`).
  `/computer`, `/computer on` and `/computer off` switch it for one session. Approval follows
  `tools.approvalMode`, or `tools.approval.computer: allow | prompt | deny`. A physical Esc
  stops takeover input. `computer.takeover` decides when omp may take the foreground.
- **In ompi today (W36):** a Computer use switch with the session's controls; cards that say
  what a call does in which app ("Click in Notes at 320, 180?"), and a request card when omp asks
  for the keyboard and mouse; "omp is using the computer · <app>" with Stop by the composer while
  omp sends input; screenshots as the tool's pictures; Settings › Computer use with omp's keys
  and, on macOS, whether ompi has Screen Recording and Accessibility, opening the pane.
- **Missing:** the size caps (`computer.maxWidth`, `maxHeight`) and a display by name in
  Settings (they are in omp settings); `@computer` in a prompt; computer use for subagents.

## 3. Hub

Built as W39 ([plans/W39-agent-hub.md](../plans/W39-agent-hub.md)): the Agents view.

- **In omp:** Agent Hub is the terminal view for the session's subagents: a live roster with
  status (running, idle, parked, aborted), parent, model, current task, cost, time, requests,
  tool calls and tokens; a flat list or a parent/child tree; a filter; an inspector (current
  tool, context use, lineage, output and patch paths, worktree branch); transcript access;
  steer, revive and kill. It also finds parked subagents of a resumed session and lists
  advisor transcripts read-only.
- **In ompi today:** `/hub` and `/subagents` open Agents. There is a tree with totals,
  per-agent details and threads, search and filters above five agents, and read-only advisor
  rows. Message a finished or parked agent to bring it back, including after resume (W39 §6).
- **Missing:** jump from a row to the original call, the isolated worktree folder, and
  per-agent controls (§7.8). `/agents` is about definitions, not the live roster.

## 4. Collab

- **In omp:** `/collab` shares the running session live. Guests join from another omp
  (`omp join <link>`, `/join <link>`) or a web browser (`my.omp.sh/#…`), see the same session,
  and with control access can prompt and interrupt; the host runs the agent and the tools.
  `/collab view` shares read-only; `/collab status`, `stop` and `list`; `/leave`. A relay
  carries it (`collab.relayUrl`); `collab.autoStart: view | control` shares every interactive
  session as it starts. Rooms follow the session: `/new`, `/resume` and `/fork` end the room.
- **In ompi today (W67):** Collab… on Home and in the palette opens a browser invite and
  lists rooms shared by local omp terminals, with guest counts and Copy view link or Copy
  control link… after confirmation. `/join`, `/collab` and `/leave` stay local.
- **Missing:** hosting the open tab (start, stop, view-only or control, link and QR code,
  participant names), a guest's prompts shown as theirs, and a native guest tab.
- **Checked 19 December ([W67.0](../plans/W67-collab.md#6-w670--19-december-2026)):** with
  omp 19.8.4, neither `view` nor `control` auto-start hosted over `rpc-ui`. Sending `/join`
  directly started a model turn. A terminal host accepted a terminal guest over loopback.
  `omp collab list` and `link` can find existing local hosts and get browser invites, not
  start sharing an ompi tab. W67 covers that list and joining in the browser.

## 5. Sessions

[W50](../plans/W50-sessions.md) added search by what was said (from three characters),
Export as a page…, Share a snapshot…, Copy as text, pins, moving a closed session and
storage cleanup. A snapshot isn't a live room (§4), or a bundle another machine can resume.

Still missing: import from Claude Code, Codex or Antigravity CLI (`--from-claude`,
`--from-codex`, `--from-agy`) and safe restoration of interrupted tools and subagents.
[W72](../plans/W72-queue-and-session-control.md#8-findings-and-limits) covers ownership,
main-turn continuation and separate **Clear context** and **Reconnect to provider** actions.
[W73](../plans/W73-duplicate-session-and-better-queuing.md) adds **Duplicate session** in a separate tab for a saved conversation, not a project copy.

## 6. Composer

What omp's terminal composer does that ompi's doesn't, from the user's screenshots of the
terminal UI (6 December 2026).

### 6.1 `@` mentions with autocomplete

- **In omp:** typing `@` opens a list of the project's files and folders. Folders show with a
  `dir` tag, files with their parent folder (`favicon.ico  public`). Typing narrows it by fuzzy
  match on the name (`@ap` → `app/`, `app.vue`, `AppSidebar.vue`, `api/` folders in several
  places), and the list includes dot-folders (`.agents/`, `.github/`, `.claude/`). Picking one
  inserts the path (`@public/favicon.ico`), which omp attaches to the prompt as a file mention.
- **In ompi today (W15, [plans/W15-mentions.md](../plans/W15-mentions.md)):** typing `@` lists
  the project's files and folders with omp's own search, ranked as omp ranks them; ↑ ↓, Enter or
  Tab, a click; a folder opens inside. A sent message keeps its mentions in place as chips saying
  what omp did with each (lines, a folder's entries, too large, binary, not read in a steer).
  [W76](../plans/W76-attachment-limits-and-model-context.md#results-and-limits) separates explicit
  UTF-8 text attachments from typed mentions. Settings → Appearance → Composer → Attachments
  controls per-file limits and Full, Preview or progressive delivery. A full request still
  needs room in the model and the combined 16 MiB text transfer budget. Unread ranges expire
  on process exit or after 30 minutes idle. Ordinary typed mentions keep omp’s preview limits.
  A clipped mention says “partially attached”, not the whole file’s line count.
- **Built as W42 ([plans/W42-composer.md](../plans/W42-composer.md)):** the terminal's other
  kinds join the list with a scopes row (models, chats, git, pull requests and issues,
  integrations, SSH, secrets), gathered by ompi because omp's engine can't be loaded from an
  extension; a pick writes omp's own text (`^provider/id`, `pr://3`, `git://branch/main`…), and
  the sent message shows these as chips.
- **Built as W77 ([plans/W77-composer-drafts-and-tray.md](../plans/W77-composer-drafts-and-tray.md)):**
  a file's chip opens it, and lines chosen there go in its place.
- **Missing:** omp's full list of preludes; `@~/` and
  `@/` listing folders outside the project; typed line ranges (`@a.ts:12-40`), which omp
  doesn't resolve over RPC. omp reads mentions only in a message that starts a turn, so a steer's
  or a follow-up's mentions are paths only. Explicit attachments require agreement to send
  just paths on these routes. Restoring unread snapshots after a restart and suppressing
  omp’s own raw HTTP 400/413 diagnostic files are not supported.

### 6.2 Pasting images

- **In omp:** an image pasted from the clipboard attaches to the prompt as `#1`, `#2`, …, with
  a thumbnail and its size above the text and a matching `#1` marker inline where it was
  pasted.
- **In ompi today:** done in part. Pasting an image attaches it as a thumbnail above the text
  (`onPaste`, with a fallback to the native clipboard when WebKit hides a screenshot).
- **Built as W42:** each picture has its number, and pasting one writes `[Image #N]` where the
  caret is. omp gets the marker as plain text; it doesn't bind it to the picture.

### 6.3 Pasting long text

- **In omp:** pasting a long text ("Pasted 309 lines") opens a choice:
  - **Attach as a wrapped block:** the text in `<attachment>` tags, collapsed to a chip;
  - **Attach as local file:** saved as `local://paste-<number>.md`, which the prompt references;
  - **Paste inline:** collapsed to an inline chip;
  - **Insert as editable text:** the raw text, uncollapsed.
- **Built as W42:** a paste of more than 10 lines or 1,000 characters folds to a token
  (`[Pasted 309 lines #1]`), expanded when sent; at 100 lines omp's choice opens (a block, a file
  in the session as `local://paste-N.md` written through the bridge, inline, editable text).
  omp's defaults; shortcut: its `paste.*` settings aren't read.

### 6.4 A suggested next prompt, taken with Tab

Built as W35 ([plans/W35-empty-composer.md](../plans/W35-empty-composer.md)), with §6.5 and
§7.2's "Prompt history".

- **In omp:** when the composer is empty, omp shows a suggested next prompt as its placeholder
  ("Go with the proposed decisions and start the probe."); Tab takes it into the composer. A
  side turn on the session's model writes it, at the lowest effort, after a turn ends
  (`modes/controllers/composer-prediction-controller.ts`, prompt
  `prompts/system/composer-prediction-user.md`); `composer.predictions` (on by default),
  `composer.predictionAlternatives` (up to four, off by default), `composer.predictionTimeoutMs`
  (15 s). Its cost counts in the session's usage (`composer-prediction`). Source read at 19.5.1,
  11 December 2026.
- **The user's view (11 December 2026, with a picture of Tern):** "tab complete on empty
  composer". When the composer is empty, the suggestion shows as its placeholder, and Tab takes
  it. This replaces the earlier note that Tab might not be the right key.
- **In ompi today (W35):** after a turn, the bridge runs omp's own side turn (its prompt, word for
  word); the suggestion is the empty composer's placeholder with a Tab mark, and Tab or → puts it
  in. One suggestion, not omp's alternatives. Its reply is journaled in the session file as omp
  journals it, so a reload shows it again.

### 6.5 A recap after a pause

- **In omp:** after the session has been idle a while, omp writes a short recap of where things
  stand and shows it as a muted row with a history icon at the end of the conversation ("Building
  ompi feature by feature. W33 … is committed. W34 … is planned but uncommitted. Next: you
  approve or change its decisions…"). `recap.enabled` (on by default), `recap.idleSeconds`
  (240; 1, 2 or 4 minutes offered). The recap is kept in omp's `history.db`, not in the session
  file; the newest one is shown again when the session is resumed
  (`modes/utils/ui-helpers.ts`, `listSessionRecaps`; prompt `prompts/system/recap-user.md`).
- **The user, 11 December 2026:** "tern/omp would have this autocomplete and summary feature when
  you stop for a set duration on the current conversation", with a picture of the row.
- **In ompi today (W35):** the bridge turns omp's own idle scheduler on, held while a draft is
  written or a request waits; the recap is one muted row with a history icon at the
  conversation's end until the next message. ompi reads it from the session file, where omp
  journals the side turn's reply (`model_usage`, purpose `recap`); idle compaction stays off.

## 7. The rest of omp's docs

Added 6 December 2026. Every user-facing page of <https://omp.sh/docs> was read and held against
ompi's code, area by area. An entry is here when omp offers something a GUI could show, control
or set, and ompi has no interface for it or only part of one.

- **RPC** after a slash command means omp advertises it to a host. ompi may intercept it
  (§8). A dedicated RPC operation is different again: for example, `/clear` isn't advertised
  but `clear_context` exists. Neither is a substitute for an interface.
- **Raw key:** the setting can be changed in Settings › omp settings, which lists every omp key
  (`OmpSection.vue`), and nowhere friendlier.
- Everything said about ompi is read from its code, not tried in the app. Whether a feature can
  work in the RPC mode ompi runs omp in is unchecked unless the entry says otherwise.
- Already in §1–§6 and not repeated: artifacts, computer use, Agent Hub, collab, `/export`,
  `/share`, `/dump`, session import, `--restore`, `@` mentions, paste handling, the suggested
  next prompt.

### 7.1 Seeing what omp is doing

The user's notes on this are in `sidenotes/ui-ux/watching-the-work.md`.

| What | In omp | In ompi today | Missing |
|---|---|---|---|
| **Running jobs** (the user, 6 December: "omp shows me what jobs are running"; `ui-ux/screenshots/11-omp-running-jobs.png`) | While omp waits: "waiting on 2 of 3 jobs, 1 done" over one tile per job, with its name, a spinner or a check, how long it has run and its latest progress line. When one ends: a row with its name, "finished", duration, cost and the first line of its result. Above the composer: the running job (name, time and requests, the call it is on, model, context used) beside "16 done" with their names, and a bar of running against done. `/jobs`, `/jobs full`, `/jobs kill <id>` or `all` (RPC). A shell command over 60 s becomes a job. | **Done** (`plans/JOBS-TODOS.md`): the line above the composer (count, the job in front, its last printed line, time); Overview › Jobs with Stop and the ones that ended; the `wait` row "Waiting on 2 of 3 jobs · 1 done" with a tile per job. Subagents stay in Agents. | A finish row with duration and cost; a latest line for jobs other than shell commands (omp doesn't give extensions one). |
| To-do list | The `todo` tool and `/todo` manage the current branch’s tasks. | The work line and Session › To-do, including editing, reordering and conflict review (W72). | Atomic compare-and-set requires omp support. Changes made outside the `todo` tool show at once ([W83](../plans/W83-what-fills-the-context.md)). |
| Pictures and tables a tool returns | `read` returns images, PDF pages, video frames, SVG renders, SQLite rows, archive listings; `eval` returns screenshots and figures. | **Pictures done** (7 December): under the call (`ToolCard.vue`), open by default in Preview. A saved session's `blob:sha256:` references are read from omp's blob store (`omp_blob`, `OmpImage.vue`). `eval`'s tables, JSON and Markdown views show in place of their text (W44). | Tables for `read`'s SQLite rows. |
| What a call is for | Each call carries a short purpose ("Locating the P1 exit line"). | **Done** (W32): the purpose is the row's wording, and ompi asks omp for it. | — |
| `eval` cells | Python or JavaScript in a kernel that keeps state; browser and desktop control run inside it. | **Done** (W44): "Ran Python" or its purpose, exit code and time; opened, the code highlighted, its output, tables and pictures. | Status events (`statusEvents[]`). |
| Shell calls | Command, live output, exit code, whether it read, wrote or ran a program, and a diff of each file it changed. | **Done** (W44): exit code in red, "timed out after N s", time; changed files with diffs, counted in Changes; "Cut short · Open the full output". | omp 19.5.1 sent no `changes[]` in the probe, so the changed files weren't seen. |
| Services | omp starts a dev server as a named service, waits for a port or a log line, reads its logs, restarts or stops it. | **Done** (W44): "Started web · ready" on its row, "N services running" by the composer, Session › Services with state, log, Restart and Stop. | Its port; readiness after a restart. |
| Commands that need typing | A command that asks for input opens a Console to type into; `pty.notify` tells you when it waits. | **Done** (W81): omp asks for a terminal of ompi's own (`ask_in_terminal`), and you answer there. | — |
| How much tool activity shows | `display.toolActivity`: detailed, concise or hidden; a key cycles it; another shows or hides thinking. | **Done** (W44): Settings › Appearance › Tool calls has Hidden, and the header a switch for the session. | — |
| Web search | Results with their sources and the engine used. | **Done** (W44): the answer, then each source as a link with its site and date, and the engine. Not seen in the app. | — |
| Debugger | The `debug` tool launches or attaches, sets breakpoints, steps, reads stack and variables; one session at a time, and a stopped program stays paused. | **Done** (W44): words for each action, "Stopped at …", stack and variables, "Paused" while stopped. Action names are guesses; not seen. | "Paused" only on the newest debug call; a way to end it from the row. |
| Language servers | `/session` lists each server, its file types and state (available, connecting, ready, error with a reason). | **Done** (W44): Session › Language servers with state and Reload; `lsp` rows say what was asked. Not seen in the app (the harness runs without them). | Their file types. |
| Problems after an edit | After a write omp gets the file's diagnostics. | **Done** (W44): "N errors", "N warnings" on the row, the messages under the diff; problems omp finds later are rows ("Problems in a.ts"). Error and warning are told apart by their words. | — |
| Structural edits | `ast_edit` first shows a proposal (files, count, before and after), then "Accept" or "Discard" with a reason. | **Done** (W44): "Proposed 12 replacements in 4 files", replacements per file; `resolve` and `reject` rows. | — |
| Checkpoints | omp marks a point and later folds the investigation into a short report (`checkpoint.enabled`). | **Words done** (W44): "Set a checkpoint: …", and `rewind` opens to its report. | A marker in the tree. |
| CI | omp follows a commit's workflow runs; the card updates as jobs run and shows the end of a failed log. | **Done** (W44): a live card, jobs with their step and time, a failed job's log tail, Open. GitLab pipelines too. Not seen. | — |
| Pull requests and issues | `pr://N`, `issue://N`, `mr://N`, lists and search; omp checks a PR out into its own worktree, creates and updates PRs. | **Done** (W44): a card for a `pr://`, `issue://` or `mr://` read (title, state, author, branch, Show in Git, Open), and a checkout's worktree with "Open a session there". Not seen. | Lists and search as cards; several checkouts at once. |
| A stream rule firing | "Injecting rule: <name>"; the partial reply is dropped and omp retries. | **Done** (W44): a row "Rule applied: … · omp dropped the reply and tried again". Not seen. | The rule's text. |
| Advisor notes | Notes with a severity (nit, concern, blocker); held ones wait as cards for the next message. | **Done** (W43): note cards with their severity. | — |
| Compaction | A divider naming the method and the tokens saved; older turns fold behind it; the summary can be read; Esc cancels one in progress. | **Done** (W40, W44): "Compacting…" at once; the row names the method and "42k → 8k tokens" and opens to the summary; Stop on the alert. Not seen with a real compaction. | Older turns folding behind it. |
| Switching to a fallback model | omp falls back along `retry.fallbackChains` and reverts later. | **Done** (W44): rows "Switched to X: reason" and "Back on X". Not seen. | — |
| Usage limit reached | A message with the time until reset. | **Done** (W44): on the stopped turn, "resets in …" counting down, Switch model, Send when it resets, Spend a saved reset, Usage. Not seen. | Told by status 429 or the error's words; a saved reset is offered for Claude and Codex accounts without counting them. |
| Tools without wording | | **Done** (W44): words and an icon for `ast_grep`, `ast_edit`, `debug`, `github`, `gitlab`, `checkpoint`, `rewind`, `context_notes`, `new_context`, `manage_skill`, `security_scan`, `generate_image`, `tts`. | — |

### 7.2 Steering a turn and the composer

| What | In omp | In ompi today | Missing |
|---|---|---|---|
| Edit a queued message | A key pulls the last queued message back into the prompt. | Send queues while working. Expand the queue to Edit, Remove or Send now. Both Stop paths and separate recovered drafts with pictures (W72, W73). | — |
| Continue or retry | `.` or `c` continues after an interrupt; `/retry` (RPC) reruns a failed turn. | Built as W42: Continue on a stopped turn (RPC `resume`), Retry on a failed one (`/retry`). | — |
| Pause everything | `/pause` freezes the main agent, subagents and advisor until resumed. | "TUI only". | A pause and resume control. |
| Side questions | `/btw <question>`, or a leading `?`, asks against the current context without touching the transcript, even mid-turn; the answer can be copied, followed up, branched from, or sent in as steering. Bare `/btw` lists earlier ones. | Built as W42: `?q` and `/btw q` answered in a card over the composer, streaming; Ask more, Copy, Send as steering, and Earlier for the history. | Branching from an answer. |
| A background tangent | `/tan <work>` starts a full background agent with the conversation as context. | "TUI only". | The command; the agent would show in the Agents list. |
| Run a command yourself | `!cmd` runs in your shell and adds the output to the conversation; `!!` keeps it out. `$code` and `$$` do the same in the Python kernel. | Built as W41: `!cmd` and `!!cmd` through omp's `bash`, shown as rows; a terminal of one's own in the sidebar. | `$code` and `$$`. |
| Send later | `/schedule <2h30m, 14:05 or reset> <prompt>`; `list`; `cancel`. `reset` waits for the usage limit. | Built as W42: Send later by the send button (in 30 minutes, an hour, 2 hours, at a time, when the usage limit resets) through omp's scheduler; "1 message at 14:05" on the live line opens the list with Cancel; omp is kept running while one waits. | — |
| Force a tool | `/force <tool> [prompt]` (RPC). | Sent as typed. | Optional: a tool picker for the next message. |
| Prompt history | Up in an empty prompt browses earlier prompts; Ctrl+R searches them; a cleared draft comes back with Up. | ↑ and ↓ in an empty composer recall this project's prompts from omp's own history (W35); Ctrl+R searches them with omp's search (W42). A cleared or closed draft comes first (W77). | — |
| Double Escape | On an empty prompt: rewind, open the tree, or nothing (`doubleEscapeAction`). | Escape stops a turn or dismisses a request. | The shortcut. |
| Model tags | `^opus`, `^slow:high` in a prompt name a model for a delegated step; `^` opens a picker. | Built as W42: `^` lists the models and writes `^provider/id`. | Thinking levels after the model. |
| Issue and PR references | `#123` completes to an issue or PR; `pr://`, `issue://` in prompts. | Built as W42: `#` lists them (from `gh`), and a sent `pr://N` is a chip that opens the pull request in Git. | — |
| Magic keywords | `ultrathink`, `chillax`, `orchestrate`, `workflowz`, `jevify` add hidden instructions; the prompt marks a recognised one. | Built as W42: a line under the text names each one and what it does; the sent message tints it. | — |
| `/skill:` mid-sentence | Works anywhere in the prompt. | The `/` menu only opens at the start. | Completion mid-sentence. |
| Talking to agents | `@agent message` from the main prompt; `@` also finds live omp sessions on the machine (`task.crossInstance`). | An opened agent can be steered while it runs. | `@agent` from the main composer; a picker of live sessions. |
| Find in the transcript | A key searches the transcript; others jump to the previous or next prompt you sent. | Built as W42: ⌘F finds in the conversation ("3 of 4", Enter and ⇧Enter); ⌥⌘↑ and ⌥⌘↓ jump between your prompts. | Filling the field from the selection. |
| Live voice | `/live` in the terminal; RPC `live_start` or `live_connect`, `live_mute`, `live_stop`. | The slash command says "TUI only". | A separate call with mute, end and transcript. |
| Replies read aloud | `speech.*` (which messages, voice, speed). | Raw keys. | A switch in the session; voice and speed. |
| How steering is delivered | `steeringMode`, `followUpMode`, `interruptMode` (at once, or after tools finish). | Raw keys. | A labelled setting. |
| Vim keys | `tui.vimMode`. | Nothing. | ompi's own, if wanted. |

### 7.3 Modes

| What | In omp | In ompi today | Missing |
|---|---|---|---|
| Which mode is on | The status line names it: Plan, Goal, Loop, Vibe, Prewalk, paused. | Built as W43: the Mode button names Prewalk, Goal or Loop over the chosen mode, in the warning colour while paused. | Vibe. |
| Plan review | Notes on a line or section, editing the plan, deleting a section and undo, copy, a choice of which model carries it out, context use shown on "keep context". `/plan-review` reopens it. | Built as W43: notes on selected text (sent in omp's feedback format), editing the plan before approval, "Carry it out with" omp's role models, and Review the plan on the stopped turn after the review was closed. | Deleting a section; notes beside their text; context use on "keep context". |
| Plan paused | `/plan` goes active, paused, off. | omp 19.5 has no paused plan state any more (W43 §2.2). | — |
| Goal mode | `/goal <objective>`; `set`, `show`, `pause`, `resume`, `drop`, `budget <N>`; states active, paused, budget-limited, completed; tokens used and time. `/guided-goal` interviews first. | Built as W43: Mode › Goal… (objective, budget); "Goal · 12.4k of 50k tokens · 6m" on the live line, opening Pause, Resume, Change budget, Drop; a row when it ends. omp goes on by itself (`rpc` added to `goal.continuationModes` by ompi's overlay). | `/guided-goal`. |
| Loop mode | `/loop [count or duration] [--while or --until '<cmd>'] [prompt]` resends a prompt after every turn. | Built as W43, driven by ompi (omp has none over RPC): Mode › Loop… (rounds, time, until or while a command succeeds, or never; compacting between rounds); "Loop · round 3 of 10" on the live line with Resume and Stop. | `loop.mode: reset`; a loop surviving a reload of the window. |
| Autoresearch | `/autoresearch <goal>` (RPC): benchmark, change, measure, in a loop on its own branch, with a dashboard. | Sent as typed; extension widgets show as plain lines. | The dashboard; start, stop, clear; a warning that it resets the worktree. |
| Ratchet | `/ratchet` (RPC) builds an evaluation for a model-driven flow and improves the flow against it, after three approvals. | Sent as typed. | Unknown until tried; the approvals may arrive as ordinary dialogs. |
| Vibe mode | `/vibe`: the session directs persistent worker sessions; leaving kills them. | "TUI only". | The mode, a workers list, the kill count on leaving. |
| Prewalk | `/prewalk [into]`, `restart`, `off` (RPC): plan on one model, switch to a faster one at the first edit. `prewalk.auto` lets a judge model decide per task. | Built as W43: a Prewalk switch in the model popover; "→ smol" on the model button while armed; omp's notices; the handoff as a row. | Choosing the target; `restart`; `prewalk.auto` and the settings as a group. |
| Advisor | `/advisor on`, `off`, `status`, `dump`, `configure` (RPC): a second model reviews each turn. `WATCHDOG.md` sets what it looks for; `WATCHDOG.yml` holds several advisors. | Built as W43: an Advisor switch in the session's controls, its state in its colour; notes as cards in the conversation (Nit, Concern, Blocker); Session › Advisor (model, context, tokens, spend, each advisor) with "Edit what it looks for" opening `WATCHDOG.md`. | Its transcript; the tuning keys as a group; the roster editor (`WATCHDOG.yml`); "held" on a note. |

### 7.4 Sessions and the tree

| What | In omp | In ompi today | Missing |
|---|---|---|---|
| Pins | `/pin`, `/unpin` (RPC) keep a session at the top of the list. | **Done** (W50): Pin and Unpin on a session's row, title and the palette, in omp's `session-pins.json`; pinned first in its project and Home, with a pin. | omp's lock on the file isn't taken. |
| Unfinished sessions | The picker marks interrupted, aborted and error. | **Done** (W50): a closed session's row says Failed, Stopped, Cut off or No reply in place of its age. | — |
| Unsaved session | `--no-session`. | Conversations without a project (W23): an empty folder each, saved, deleted by hand or with Delete all…. `--no-session` not used: an idle process ompi stops would lose it. | A conversation that leaves no file at all. |
| A session whose folder is gone | omp offers to re-root it. | ompi starts omp in the recorded folder. | Noticing, and offering a folder. |
| Generate a title | `/rename` with no title (RPC). | Rename by typing. | "Generate name". |
| `/delete` typed | Deletes the session and starts a new one. | "TUI only", though the sidebar can delete. | Route it to ompi's delete. |
| Move a session | `/move <path>` (RPC); `omp mv` moves a project folder with its sessions. | Move to another folder… (the palette, `/move` typed bare) and, since W50, Move to another project… on any session's row: a folder dialog, then `/move`, in a background omp for a closed session; the session follows, with a row "Moved to …" (W16, [plans/W16-worktrees.md](../plans/W16-worktrees.md)). | `omp mv`. |
| Worktrees | `/wt [branch]` (RPC) moves the session and its uncommitted changes into a new worktree; `omp worktree` lists and clears them; `worktree.onStart`. | Move to a new worktree… (the palette, an open session's row, `/wt` typed bare) asks for the branch and says what goes along; the session follows and lists under its project with a branch mark; This session has a Folder line; the Git view lists the repository's worktrees with Open a session there and Remove… (W16). | `worktree.onStart` and `onExit` (they act only in omp's terminal); `omp worktree clear` across repositories; merging a worktree's branch back. |
| More folders in a live session | `/add-dir`, `/remove-dir`, `/dirs` (RPC). | Project settings edits the list passed at start; Session shows each folder's state (W66). Give it a folder… in No project. | Add or remove a folder just for this running session. |
| Move between machines | `omp session pack`, `unpack`, `moved`; `omp session lease` and RPC `get_session_lease` check ownership. | W72 checks ownership and offers read-only history when blocked. | Export and import a bundle. |
| Fork beside the original | `/fork pane`, `window` or `tab`. | Fork replaces the session in its tab. | "Fork into a new tab". |
| Fork a session file | `omp --fork <file>`. | Nothing. | "Open a copy of a session file…". |
| The session's scratch files | `/local [name]` opens a `local://` file. | The Artifacts tab covers `local/artifacts/` only. | A browser for the rest. |
| Trace | `/trace` (RPC) opens the session's trace in omp's dashboard. | Nothing. | A link. |
| Storage cleanup | `omp gc` reports, `--apply` cleans; `gc.*` keys. | **Done** (W50): Settings › Storage, the sizes, `omp gc`'s report in words, Clean up, and the archive and blob keys. | The stale, compress and strip keys; a list of archived sessions (W50.D7). |
| Profiles | `--profile <name>`: separate sign-ins, sessions, settings and caches. | Nothing; one data folder. | A profile switcher. |
| Restart | `/restart` restarts omp and resumes the session and its subagents. | Plugin changes can restart open sessions (`usePluginChanges.ts`). | "Restart this session" on demand. |
| Rewind | Into a new session, with Undo. | In place, with a preview and confirmation. | Undo; a decision on which behaviour `/rewind` has. |
| Tree filters | Every entry, with filters: default, no tools, user only, labelled only, all. | User turns, with search and labels. | A filter, at least "labelled only". |
| Branch summary | On switching: none, summarize, or summarize with your own prompt. | "Switch here" and "Summarize and switch". | The prompt; reading the summary. |
| Answer a question again | Enter on a past `ask` answer reopens it; a new answer makes a branch. | Nothing. | "Answer again". |

### 7.5 Context and memory

| What | In omp | In ompi today | Missing |
|---|---|---|---|
| Context by file | `/context` (RPC) shows what each loaded file and skill uses, and how often the session compacted. | The breakdown by category, free space, the threshold (`OverviewPanel.vue`). | **Done** ([W83](../plans/W83-what-fills-the-context.md)): what the conversation holds, by tool, and the compaction count. Not per file: files and skills were 0.3% of the window. |
| Larger window | `/extended-context on`, `off` (RPC), possibly at a higher price. | Sent as typed. | A switch by the model or the context meter. |
| How to compact | `/compact` (RPC) advertised `remote`, `snapcompact`, `handoff`, `shake`, `smolscan`, `soft` in the probe. | **Done** (W82): Make room… offers this session's methods and a note, and waits behind a turn. | — |
| Handoff | `/handoff [focus]` compacts with a summary. `/handoff --local` saves a brief without a model call or a session change. | Session › Context › Save handoff, with Open and Reveal (W72). | — |
| Shake | `/shake elide`, `images`, `thinking` (RPC) drops heavy content without summarizing; only tool output can be recovered. | **Done** (W82): Make room… › Drop without summarising. | — |
| Compaction settings | Method order, keep-recent tokens, idle threshold and delay, auto-continue, per-model thresholds. | Curated: on or off, threshold, mid-turn, recent messages kept, order of methods (W82). Idle compaction is off in ompi's sessions (W35.D5). | Per-model thresholds, auto-continue. |
| Memory | `/memory` (RPC) advertises maintenance and Hindsight's `mm` commands in 19.8.4. | [W9](../plans/W9-memory.md): Settings › Memory and the Memory view (search, add, edit, forget, clear, reports and files). `/memory` opens it even with arguments. | Hindsight's mental models; export and import; derived facts; every project's memory from Settings. |

### 7.6 Accounts, models and usage

| What | In omp | In ompi today | Missing |
|---|---|---|---|
| Signing in | `/login [provider]`: browser, device code, key entry, or pasting a redirect. `/logout`. Several accounts per provider, rotated on limits. | Settings › Accounts (W8): the accounts omp holds, with Sign out; keys omp reads from the environment; "Add an account…" for every provider `/login` offers, browser or key, and an API key for any provider omp takes one for. `/login` and `/logout` open it. | `/login <provider>` starting that sign-in directly; the order accounts rotate in. |
| First run | A wizard: sign in, pick a default model. `/setup`. | A session omp can't start for want of a model says so and opens Accounts; Accounts itself starts without a model (W8.4). | Picking a default model as part of it. |
| Providers in the model list | Not-configured providers, "included" plan models, "using your plan". | A provider strip with counts, ending in "Add a provider…" (Accounts). | Locked providers listed with "sign in"; the badges. |
| Limiting providers and models | `disabledProviders`, `enabledModels`, `modelProviderOrder`. | Raw keys. | Switches and an order. |
| Refresh the model list | `omp models refresh`; it also reports `models.yml` errors. | Read once per app run. | Refresh; the errors. |
| Sign-in expiring | A warning in the last 7 days of a Claude sign-in. | Nothing. | The warning, with "sign in again". |
| Roles | Roles for image and speech too; ordered lists and `@role` aliases; saved globally or per project; new custom roles. | 13 roles, one model each, saved globally. | Those. Also `off` for the default thinking level and `auto` per role. |
| Cycle models | A key steps through `cycleOrder`. | Nothing. | The shortcut and the order. |
| Presets in a session | `/modelpreset switch <name>` (RPC); `--preset` at start. | Presets are saved and applied in Settings, for new sessions. | Applying one to the open session. |
| Fallback chains | `retry.fallbackChains` per role, model or provider; usage-aware fallback with a reserve and a confirmation. | Raw keys. | A list per role; the settings as a group. Not checked: whether the confirmation arrives as a dialog. |
| Speed | `/ultrafast`, `/slow` (RPC) beside `/fast`; `tier.*` defaults per provider. | Fast switch; others by typing. | Show which speeds apply, including always-fast models (§24). |
| Sampling | `/sampling temperature`, `top_p`, `top_k` (RPC; not on the docs' slash page). | Sent as typed. | Optional. |
| Usage | Per account, with amounts and units; history; use by client; `omp usage invalidate`. | Usage shows quotas, reset times, a year of history and model shares. | Usage by client; invalidate cached usage. |
| Saved resets | `/usage reset` (RPC) lists saved rate-limit resets and spends one. | Spend a saved reset on the usage-limit card for Claude and Codex (W44). | Count per account and a way in from Usage. |
| Spending caps | `--warn-cost`, `--max-cost`; a request already in flight can exceed the cap. | No session spend control. Goal's token budget is different. | Warn or stop new requests at a dollar amount. |
| Local engines | Ollama, llama.cpp, LM Studio and Apple on-device are found by themselves; addresses by environment variable. | Their models appear in the pickers. | Found or not, the address, look again. |
| Custom providers | `~/.omp/agent/models.yml`, edited by hand. | Nothing. | At least "Open models.yml" and whether it is valid. |

### 7.7 Code, git and GitHub

| What | In omp | In ompi today | Missing |
|---|---|---|---|
| Git view | `/git [revision]`: files and diffs, staging by file, hunk or line, discard and commit. | Stage by file or hunk, discard, write a message, amend, fetch, pull, push, stash and switch branches. History opens commits in tabs. | Stage by line; open a revision directly from `/git <revision>`. |
| Commit | `/commit [instructions]` (RPC) commits only what omp and its subagents wrote; it never pushes. | Its bubble shows as typed; the commit reads "Committed *subject* · N files", opening to the hash and files; the Git view's Have omp commit its work… sends it (W10). | Nothing. |
| Review | `/review` (RPC): local changes, a commit, a branch, a PR or MR; findings with priority, confidence, file and lines, and a verdict. | W17 ([plans/W17-review.md](../plans/W17-review.md)): Review… in the Git view, Review changes… in the palette, `/review` typed; omp's questions as request cards in plain words; the verdict and findings drawn where the reviewers ran, with Fix this, Fix these…, Show in Git at the lines, Copy and Reveal. ompi turns on omp's `task.structured` so reviewers report as data. | A review of a pull request in its own checkout; a security scan (`security-reviewer`); `/green`; a list of requests. |
| Annotate | `/annotate` (RPC): notes on lines of a diff, a file or a reply, sent back to omp. Over RPC it sends nothing: its notes are written in a terminal overlay (W17 §2). | Sent as typed. | Notes on lines, written in ompi (on the Git view's diff) and sent in omp's format. |
| Until CI is green | `/green` (RPC) fixes and pushes until the branch passes. | Sent as typed. | The command with its push warning. |
| Fix diagnostics | `/cleanse [request]` with parallel subagents. | "TUI only". | The command. |
| Write an AGENTS.md | `/init` (RPC). | Sent as typed. | "Create AGENTS.md" for a project without one. |
| Undo an edit | None in omp: ask it, or discard in `/git`. | Throw away this file's changes… in Session › Changes and the Git view: git's unstaged change, after asking (W10). Rewind is conversation only. | Undoing one edit's lines when later edits touched the file; saying that rewind leaves files as they are. |
| Branch and status | The status line shows the git branch, its state, and the PR. | The Git view shows the branch, changes, merge or rebase in progress and the branch's pull request (`GitHead.vue`). | — |
| GitHub and GitLab | Off by default (`github.enabled`, `gitlab.enabled`); need `gh` or `glab` signed in. | Raw keys. | Switches with "found and signed in" shown. |
| Which browser | The user's own Chrome through an extension (`omp browser-relay install`), a CDP address, or omp's own. `/browser headless` or `visible` (RPC). Inside Tern, Tern's picture-in-picture. | On macOS, ompi answers as Tern: a main session's pages show live in a picture-in-picture over the conversation while omp works in them, and live in their sidebar tabs, and the user can use them (W34; `src-tauri/src/tern/`, `BrowserPip.vue`). There, omp's request log sees every load, a page whose process crashes is loaded again and omp is told, and a page stuck in a script fails omp's calls at once (W55, [plans/W55-browser-engine.md](../plans/W55-browser-engine.md)). Otherwise headless or visible; each tab omp holds is a sidebar tab with omp's latest screenshot of it, and the pages visited (W20; `BrowserTabView.vue`, `BrowserPanel.vue`). | Which browser is in use, the relay switch, a warning when it is the user's real Chrome; screenshot history; live pages on Windows (W34.4); subagents' pages live. |
| Merge conflicts | omp numbers conflict blocks; `conflict://N`. | [W71](../plans/W71-conflict-resolution.md): accept a whole file or combine changes in a three-way editor. Apply one file at a time, then review before continuing. | [External Git for unsupported layouts](../plans/W71-conflict-resolution.md#8-findings-and-limits). |
| Pull requests in tabs (the user, 12 December) | `gh` through omp's `github` tool: list, read, check out, create, edit, comment, review, merge, close. | **Built** ([W47](../plans/W47-pull-requests.md), [W70](../plans/W70-pull-request-workflow.md)): repository-bound tabs, comparison and publication, editing, line reviews and threads, protected merges and separate branch cleanup. | [Live verification limits](../plans/W70-pull-request-workflow.md#6-findings), including second-account verdicts. |
| More in tabs (the user, 12 December: sidebar tabs are underused; W47.D7) | — | **Done** (W49, [plans/W49-more-in-tabs.md](../plans/W49-more-in-tabs.md)): commits (from History, a request's Commits, a commit's parents, `git` rows), a file's change ("Open in a tab", with the hunk actions in the working tree) and issues (`issue://` links, the issue card, a request's "Closes #N") open as sidebar tabs. | Agents and review findings stay where they are (W49.D1); an issues list (W49.D5); issue writes not run against GitHub. |
| SSH hosts | `/ssh add`, `list`, `remove` (RPC). | Sent as typed. | A hosts list. |

### 7.8 Subagents

Agent Hub is §3.

| What | In omp | In ompi today | Missing |
|---|---|---|---|
| Agent definitions | `/agents`: every definition and where it comes from; enable or disable; per-agent model, prewalk and advisor; "New agent…"; `omp agents unpack`. | "TUI only". | Settings › Agents. |
| Idle, parked, revived | Idle agents take follow-ups; parked ones return when messaged; aborted ones can be revived. | W39 shows the states, steers running agents and messages finished or parked ones (§3). | Reviving an aborted agent specifically wasn't checked. |
| Per-agent switches | With an agent in focus, `/switch`, `/effort`, `/tools`, `/context`, `/dump` apply to it. | Nothing. | Model and thinking per agent. |
| Which model ran it | The role, the resolved model, whether it was a fallback. | The resolved model. | Role and fallback. |
| Isolation | `task.isolation.*`: a task runs in its own copy of the repo and its changes are applied back. | Raw keys. | The switch; an "isolated" mark; the result of applying. |
| Limits | `task.maxConcurrency`, `maxRuntimeMs`, `maxRecursionDepth`, `eager`, `async.enabled`. | Raw keys. | A Tasks group. |

### 7.9 Approvals and safety

| What | In omp | In ompi today | Missing |
|---|---|---|---|
| Ask and remember | `tools.approvalMode: always-ask-cached`: a prompt offers "Approve Directory: <folder>", "Approve File", "Always Approve Directory: <folder>", "Always Approve File" (the last two across sessions), "Approve Once" and "Deny". `/forget-approvals` (RPC). | **Done (W11):** a fourth level, "Ask and remember", sets that mode; its card is Allow once, Remember… (this folder or this file, for this session or always; ompi's "Always allow <tool> here") and Deny; "Forget remembered approvals" in the access menu and palette. W7 had found the mode overridden by ompi's overlay and its choices mislabelled. | A list of what has been remembered (omp keeps it in `approval-cache.db`, with no RPC to read it). |
| Deny with a reason | Typing a message turns Deny into "Deny and send message". | Deny. | "Deny and tell omp why". |
| Rules per tool | `tools.approval.<tool>`: allow, prompt or deny, in every mode. | "Always allow here" from a card, removable in Settings › Projects. | An editor for any tool and all three, per project and global. |
| Shell rules | `bash.patterns` in order; `bash.gitGuard`; `bash.allowCompoundCommands`. | Raw keys. | A rule list; "always allow this command". |
| Restricted folders | `tools.restrictedFolders` prompt in every mode. | Raw key. | A folder list; the reason on the card. |
| Tool interceptor | `toolInterceptor.rules` block matching calls with a message to the model. | Raw keys. | A rules editor; "blocked by a rule" on the row. |
| Why it asked | A fixed order decides; subagents don't ask and fail closed on `prompt` rules; some calls ask even at full access. | The card shows omp's options. | The reason on the card; that note by the access level. |
| Network and privacy | `startup.checkUpdate`, `update.auto`, `providers.webKeyless`, `models.offline`, `dev.autoqa` and others; no telemetry. | Raw keys. | A "Privacy and network" group. |
| Secret redaction | omp can offer to protect a paste, store a secret or use it only in this session. `/secrets` uses hidden input. | `@s:` completes saved names. No protected entry dialog. **Do not paste values into a slash command** (§24). | Protected entry, list and removal by name, session-only storage and the paste choice. |
| Security scans | `/security plan`, `scan`, `status`, `cancel`, `scans`, `show`, `validate`, `disposition`, `compare`, `export`, `import` (RPC); off until `security.enabled`; sends repository content. | Sent as typed. | Start a scan with its scope; progress and cancel; scans and findings with severity, validation and disposition; compare; export and import. |

### 7.10 Configuration and extensions

| What | In omp | In ompi today | Missing |
|---|---|---|---|
| What is loaded | `/extensions` lists every context file, skill, rule, command, MCP server and extension with its source and state, and switches items off. | **Done (W5):** the session's Loaded tab lists them by kind with their source, state and file, and switches them on and off (global, applied to open sessions at once). `/extensions`, `/status` and the palette open it. | MCP servers' switches (in `mcp.json`) and live state; a whole source on or off. |
| Context files | `AGENTS.md`, `CLAUDE.md` and their variants, the user's own, `RULES.md`, `contextFiles.extra`; `SYSTEM.md` and `APPEND_SYSTEM.md` change omp's instructions. | Nothing. | Which a session loads, in order; open and edit; that edits need a new session. |
| Settings: changed and where | `/settings` shows what differs from the default; values come from global, project, overlay, environment or flag. | Every key, searchable, written globally; reset to default. | A "changed" mark and the default; which layer a value comes from; project settings. |
| The settings people change | The docs name about 25. | Compaction, roles and presets are curated. | Curated groups for interaction, tools and safety; a note on keys that only affect the terminal. |
| Starting without things | `--no-context-files`, `--no-skills`, `--no-rules`, `--skills <patterns>`, `--tools`, `--no-lsp`. | Nothing. | Options when starting a session. |
| Tools in use | `/tools` (RPC); switches under Available Tools. | Sent as typed. | The session's tools, built-in and MCP, and why one is off. |
| Skills | Listed with source and state; registry search, install, update; review or forget learned skills; `/skillful` (RPC). | Skill commands in the `/` menu and palette, per-skill switches in Loaded; `/skills` is "TUI only". | Registry and learned skills. |
| Stream rules | Files in `.omp/rules/`; `omp ttsr list`, `test`, `scan`; `/omfg <complaint>` drafts one and asks where to save it. | Raw keys; `/omfg` is "TUI only". | A Rules section: list, on and off, try a text, edit; "stop this happening again". |
| MCP: beyond the user file | Servers from project files and other tools' configs, with live state; `/mcp enable`, `disable`, `reconnect`, `reload`, `reauth`, `unauth`, `resources`, `prompts` (RPC). | Add, edit, remove and test in the user's `mcp.json` (`McpSection.vue`). | Project scope; every server with its source and state; a switch; reload for the open session; sign in and out; resources; the full tool list. |
| Plugins | `/marketplace` browses and installs; `/plugins` lists, enables and disables (RPC); `omp plugin features`, `config`, `doctor`. `/reload keep` replaces `/reload-plugins`. | Settings › Plugins: Installed (W21) with switches, features, settings, Check, Upgrade, Remove, Check for updates; Find (W22), pi's catalog and the marketplaces added, installing after a warning. Bare `/plugins` and `/marketplace` open them. Creator Mode (W24): omp makes a plugin and offers it; views in sidebar tabs; load failures shown. | Installing for one project; updates noticed without asking; a plugin's terminal drawing (renderers, overlays), which RPC doesn't carry; publishing a made plugin. |
| Shortcuts | Remapped in `keybindings.yml`. | A read-only list: "They can't be changed yet." | Remapping. |
| Header contents | The status line's segments can be chosen: git, PR, token rate, time spent, cache hit rate, host and more. | Fixed: project, title, context, cost. | Optional: more of them, and a choice. |

### 7.11 Install, update and diagnostics

| What | In omp | In ompi today | Missing |
|---|---|---|---|
| Updating omp | `omp update`, `--check`, channels stable and canary; `update.auto`. | About checks for omp updates and installs them, or names the program that owns omp ([W84](../plans/W84-install-omp.md)). | Choose a channel. |
| A project folder that is gone | omp needs its folder. | A new session there says "failed to start omp: No such file or directory", which reads as if omp were missing (seen 31 December 2026). | Say that the folder is gone, and offer Folders…. |
| What changed | `/changelog` (RPC). | Sent as typed. | Release notes after an update. |
| Optional parts | `omp setup python`, `omp setup speech`, with `--check`. | Nothing. | Their state and "install". |
| Diagnostics | `/debug`: logs, system information, report bundles; `/dump anon` (RPC) writes a redacted session for a bug report. | `/debug` is "TUI only". | "Report a problem" that gathers them. |
| Recording | `/record`, `omp play`, `omp clip`. | "TUI only". | Probably nothing: it records the terminal. |

## 8. Slash commands: where each one goes

19 December, omp 19.8.4. `get_available_commands` in a clean `rpc-ui` session with the
ompi bridge returned **58 names** before aliases: 52 built-ins, two extension commands
(`ompi`, `autoresearch`), three custom commands (`green`, `review`, `annotate`) and one file
command (`init`). The stripped-down offline harness returned 55, without those three custom
commands. Projects, skills, plugins and MCP prompts can change this list.

For **bare names without attachments**, [the router](../app/utils/omp/slash.ts) kept seven
of the 58 local, including the internal `/ompi`, and passed 51 through. This measures
routing, not whether a command's picker or result works in the app.

- **Local among the 58:** `plan`, `memory`, `move` (`cd`), `wt` (`worktree`), `marketplace`,
  `plugins` (`plugin`), `ompi`. With arguments, the middle four from `move` through `plugins`
  pass through. `memory` still opens Memory. See §24 for `plan`.
- **Passed through:** `add-dir`, `advisor`, `annotate`, `autoresearch`, `browser`, `changelog`,
  `commit`, `compact`, `computer`, `context`, `dirs`, `dump`, `effort`, `export`,
  `extended-context`, `fast`, `force` (`force:`), `forget-approvals`, `fresh`, `green`,
  `handoff`, `init`, `jobs`, `mcp`, `model` (`models`), `modelpreset`, `perf`, `pin`,
  `prewalk`, `ratchet`, `reload` (`refresh`), `remove-dir`, `rename`, `retry`, `review`,
  `sampling`, `security`, `session`, `shake`, `share`, `skillful`, `slow`, `ssh`, `stats`,
  `switch`, `todo`, `tools`, `trace`, `ultrafast`, `unpin`, `usage`.
- **Local outside the 58:** `new`, `fork`, `tree`, `branch` (`rewind`), `extensions`
  (`status`), `hub` (`subagents`), `queue`, `resume`, `settings`, `hotkeys`, `login`, `logout`,
  `git`, `quit` (`q`), `exit`. The composer handles `/btw` and `/btw question` before this
  router. `join`, `collab` and `leave` stay local even with attachments; other slash drafts
  with attachments pass through the router.
- **Local terminal-only notice** when not advertised: `agents`, `cleanse`, `clear`, `copy`,
  `debug`, `delete`, `goal`, `guided-goal`, `live`, `local`, `loop`, `omfg`, `open`, `pause`,
  `plan-review`, `record`, `restart`, `schedule`, `setup` (`providers`), `skills`, `tan`,
  `vibe`. This is about the spelling, not the feature: Goal, Loop, plan review and Send later
  already have controls. `precise` and `secrets` don't get this notice (§24).

## 9. Performance, left by W25

Updated by [W75’s native comparison](../plans/W75-performance.md#results), production frontend in macOS WKWebView.

| What | Measured | Where to start |
|---|---|---|
| Memory after closing growing histories | Six rests at Home: 403 → 733 MB RSS, 333 → 520 MB footprint. No reply or control samples left at the end. | Compare longer rests across launches and identify retained owners before changing lifetimes. |
| First question and busy tabs | Choices visible in 18–48 ms, but repeated frames over 50 ms. One switch to a background request took 109 ms. | Separate first mounts and layout from switching and compositor work. |
| Single heavy turns while scrolling | Mixed fast traversal had a 100 ms frame. At 1,000 turns the oldest boundary still took about 10 s to reach. | Measure the heavy mount and traversal separately; preserve Find and reading anchors. |
| Long code after busy sessions | 5,000 lines visible in 420–428 ms in fresh comparisons. Colour still takes about 3.6 s; after eight tabs one 200-turn run hit a 161 ms frame. | Trace worker delivery, memory pressure and the growing fence together. |
| Typing during a reply | Plain input p95 sometimes exceeded 20 ms at 40 and 200 turns. Fewer Markdown toolbar updates did not guarantee faster keys. | Pair scheduled key latency with missed frames, separating editors. |

## 10. Errors, left by W26

From `plans/W26-error-handling.md` §6, 9 December 2026.

| What | Seen | Where to start |
|---|---|---|
| A slash command the bridge answers stays as a message being sent | `/forget-approvals` ran and said so, and its bubble stayed, in a running session too (W26.2, in the harness) | How `prompt_result` is counted against `bridgeResults` in `session-state.ts` |
| The "omp stopped" alert sits under the header | Its title is cut off at the top of the conversation (W26.0 screenshots) | `SessionTab.vue`'s `mt-(--ui-header-height)` |
| A turn with no word from omp for minutes | Not told apart from a model thinking or a tool running (W26.D9) | A line by the composer after some minutes of silence |
| Errors from Rust are strings | Nothing acts on them but one regex for "no model" (W26.D10) | Error codes, once something needs them |
| The plugin restart waits for a turn to end with no limit | It shows as restarting; Stop ends the turn | A limit, or "restart when this turn ends" as a line by the composer |
| Not run in the built app | A real sync failing into "This conversation may be out of date" (the alert was shown by hand in W26.4), its Try again, and a click on Copy details (its function was run) | A sync made to fail in the built app |

## 11. Windows, left by W27

From `plans/W27-windows.md` §6.7, 10 December 2026.

| What | Seen | Where to start |
|---|---|---|
| The installer isn't code-signed | SmartScreen warns (W27.D12); README says how to get past it | A code-signing certificate, then `bundle.windows` in `tauri.conf.json` |
| Revealing a file outside the home folder | The opener's scope is `$HOME/**`: a project on `D:\` can't be shown in File Explorer (nor `/Volumes/…` on macOS) | `src-tauri/capabilities/default.json` |
| One folder, two names | A Windows short name (`RUNNER~1`) and its long one stay two projects; only the file system can tell them | Rust naming the folder (`canonicalize`) where a project is made |
| A project's settings by its spelling | Saved settings and hidden projects are keyed by the exact path text, so a project whose shown spelling changes loses them | `useWorkspaces.ts` `prefs` and `hidden`, keyed by `sameFolder` |
| Worktree links by exact text | `useWorkspaces`' links match a session's folder as spelled | The same, with `sameFolder` |
| The perf harness and `test:record` | macOS only (W27.D11) | `test/perf/run.ts`, the `test:record` script's `sed` |
| Linux | Built, never run (W27.D10) | The AppImage, then the window's buttons |
| Not seen in the window | When W27 was called done, 11 December: the title strip and buttons on the user's PC, a dropped file (and at 125 % and 150 %), the chords WebView2 or Windows take, Creator Mode's link without Developer Mode, printing, notifications' name, what the installer shows (plan §6.7) | One walk on a build unzipped whole |

## 12. Palettes, left by W31

From `plans/W31-palettes.md` §6, 11 December 2026.

| What | Seen | Where to start |
|---|---|---|
| An accent of one's own has straight-mixed shades | Nuxt UI's lighter and darker steps of a palette's own accent are sRGB mixes toward white and black, not Tailwind's tuned ones | `SHADES` in `app/utils/palettes.ts` |
| A plugin view's accent after a Tailwind accent changes | The view is sent the page's colours as `<html>` changes; a Tailwind accent's shades land in a `<style>` a moment later | `PluginViewStage.vue`'s watch, after the head's style |
| Other apps' theme files | Only ompi's own palette file is read (W31.D10) | A reader per format beside `readPaletteFile` |
| Not seen | When W31 was moved to Done, 11 December: the system switching light and dark while ompi is open (the browser host can't), and the built app (plan §6.3) | One look in the built app at dusk, or by switching the system's appearance |

## 13. Conversations, left by W29

From `plans/W29-conversations.md` §6, 11 December 2026.

| What | Seen | Where to start |
|---|---|---|
| Not seen | When W29 was moved to Done: switching to another version's file in a running session (the e2e host has no model), the outline at 4,000 entries and the Steps filter's cost there; what `/resume` lists for this store; a fork whose parent file is gone (plan §6.1–6.2) | A real session with versions in two files; a long recorded conversation |

## 14. A turn's work, left by W32

From `plans/W32-work-rows.md` §6, 11 December 2026.

| What | Seen | Where to start |
|---|---|---|
| Not seen | The built app; a remote model's long gaps between steps and a turn of dozens of parts; a subagent's thread; a thought streaming under Thinking › All (plan §6.4) | One long turn in the built app with a model that thinks between calls |
| What intents cost | ompi now turns on `tools.intentTracing` for its sessions, over the user's own setting: each call carries a sentence, a few output tokens | A count over a long session; a setting, if it shows |
| A step with two thoughts | It is one part under its first thought (`segments`) | Splitting steps by part, if models interleave thoughts and calls in one message often |
| The contract test after `/move` | Fixed 12 December: the move's entry is looked for by its type, and the test gives the session a message first, since omp 19.5 moves an empty session without one (`session-move-notice.ts`, `isEmptySession`) | — |

## 15. Git and GitHub, left by W33

From `plans/W33-git-window.md` §6, 11 December 2026.

| What | Seen | Where to start |
|---|---|---|
| Not seen | The built app; Windows; a rebase that stops; History at tens of thousands of commits on screen; the live line during a slow fetch or push (plan §6.4) | One walk in the built app on a real repository with a remote |
| GitHub's changing actions | New pull request, Merge…, Approve and the other reviews, Check out, Close, Reopen, Mark ready: not run against a real request | A throwaway repository on GitHub |
| Bring back after a partial pop | A stash that came back with a conflict has already put its untracked files back; Bring back then fails ("already exists") until they go | Offer Drop, or apply without the untracked part |
| Scroll on the way back | Going back from a commit keeps History's list but not where it was scrolled to | Keep the pane's scroll per part |
| Left out (W33.D14) | GitLab; issues; CI runs outside a request; tags made, deleted and pushed; remotes added and removed; interactive rebase; blame; comments on a request's lines; a three-way conflict editor | — |

## 16. The shell, left by W58

From `plans/W58-shell.md` §5–§6, 13 December 2026.

| What | Seen | Where to start |
|---|---|---|
| The top row on Windows | Not seen: the row lies under decorum's 32 px bar, which lets clicks through but on its buttons; the row's right 140 px are left to them, and the row's empty part drags the window | `main.css`, the `data-os="windows"` block |
| Tabs in another order | A tab keeps the place it opened in; it can't be dragged | `TopTabs.vue`, `useTabs.ts` `tabs` |
| Two tabs side by side | tabs.md's shape B | `sidenotes/tabs.md` |
| A switch that hides the row | The row is always there (W58.D1) | Settings › Appearance |

## 17. Projects, left by W56

From `plans/W56-projects.md` §4–§6, 13 December 2026.

| What | Seen | Where to start |
|---|---|---|
| Not seen | The native window; a session started with a missing folder (its row seen only in the contract test); Windows | One walk in the dev build with a project of two repositories |
| Tags to pick from, or to filter the sidebar by | Tags are free words (W56) | `ProjectFoldersModal.vue` |
| A session started in another of the project's folders | Always the project's own (W56.D3) | `newSessionIn`, `projectFor` in `useTabs.ts` |
| A folder's earlier sessions under the project | They stay under the folder's own project (W56.D2) | `useWorkspaces.ts` `all` |
| Two projects with one home folder | A project is its home folder (W56.D1) | — |
| A project kept as a file to share; a folder dropped onto a project | Not built | — |

## 18. The living composer, left by W59

From `plans/W59-living-composer.md` §5–§6, 13 December 2026.

| What | Seen | Where to start |
|---|---|---|
| The GPU while typing | About 5 points of a core more than the composer without it; not frames (15 fps changed nothing); likely the rim written each frame | `rim()` in `useField.ts`; `bun test/perf/run.ts --build dev --runs idle@t40,type@t200,type@t200+life` |
| A run's cost | Not measured; the patch adds no frames while streaming | The perf harness's streaming runs with `+life` |
| Your try of it | Timings and strengths are the plan's guesses (§3.2) | The dev build; `ENDING_MS` and the numbers in `life()` |
| Technical | Waits for the look to be settled (W59.D5) | `paintWindow` in `useField.ts` |
| Not seen | A failed run's colour on screen; reduced motion; the dark palette; the native window | The dev build |

## 19. The branch list, left by W57

From `plans/W57-branch-dropdown.md` §5–§6, 13 December 2026.

| What | Seen | Where to start |
|---|---|---|
| The picture's buttons by the field: the list as a window of its own, its settings | Not built | `GitBranches.vue` |
| Branches grouped by the part before a `/` | Not built | `branchRows` |
| Choosing or dropping what a branch follows | Not built; "Follows …" opens that branch's menu | `GitBranches.vue` `menu` |
| Untracked files in what differs from the working tree | Left out, said in the tab | `GitCompareTab.vue` |
| Favourites and folded groups kept with ompi's settings, so they move with them | Kept in local storage on this computer | `useLocalStorage` in `GitBranches.vue` |
| Not seen | The dark palette; the native window; a remote that needs signing in | The dev build |

## 20. The top row and notifications, left by W60

From `plans/W60-top-row-and-notifications.md` §5–§6, 13 December 2026.

| What | Seen | Where to start |
|---|---|---|
| The list across launches | Kept while ompi runs (W60.D4) | `notes` in `useNotifier.ts` |
| Notifications for more than the two moments (an update of ompi, a job ending, omp's reports) | Not built | `notificationFor` |
| The open tabs' dropdown (the user's first idea) | Dropped for the buttons (W60.D1) | `TopTabs.vue` |
| Not seen | A system notification; a question's notice; Windows; the native window | The dev build |

## 21. The dancing lights, left by W61

From `plans/W61-dancing-lights.md` §5–§6, 13 December 2026.

| What | Seen | Where to start |
|---|---|---|
| Lights in Technical | Not built, with W59's Technical part | `paintWindow` in `useField.ts` |
| Fireflies drifting at rest | Superseded by W62: the lights always move | — |
| Not seen | A failed run; reduced motion; the native window | The dev build |

## 22. The top row and the composer, left by W62

From `plans/W62-shell-and-composer.md` §6, 14 December 2026.

| What | Seen | Where to start |
|---|---|---|
| The lights' cost at rest | The lights now stop drawing when typing stops. The matrix stays visible. | `workers/lights.worker.ts` |
| "No session for tab …" | Fixed: the pane takes its session as it mounts (`sessionFor`); never reproduced, so the fix rests on reading the code | `TAB_KINDS.session` in `useTabs.ts` |
| Not seen | The native window (the 44 px row with the window's buttons needs the app rebuilt); reduced motion; a failed run | The dev build |

## 23. Several folders, left by W66

From `plans/W66-multi-folder.md` §6, 19 December 2026.

| What | Seen | Where to start |
|---|---|---|
| A session that starts in another of the project's folders | Not built (W66.D6): the bridge and omp's prompt call the first folder the working folder | `projectInfo` in `utils/projects.ts` |
| A reviewer that answers relative paths in another repository | Asked for whole paths; a relative one opens in the session's folder | `reviewArgs` in `utils/omp/review.ts` |
| One commit across several repositories | Not built | `GitPanel.vue` |
| Not seen | A folder inside another and two folders of one last part in the app (tests only); ahead and behind; the native window; Windows | The dev build |

## 24. omp parity pass

W68, 19 December 2026. Installed omp and [npm stable](https://www.npmjs.com/package/@oh-my-pi/pi-coding-agent/v/19.8.4)
both reported **19.8.4**. Compared the [changes since 19.4.7](https://github.com/can1357/oh-my-pi/blob/v19.8.4/packages/coding-agent/CHANGELOG.md),
[tagged docs](https://github.com/can1357/oh-my-pi/tree/v19.8.4/docs),
[RPC contract](https://github.com/can1357/oh-my-pi/blob/v19.8.4/docs/rpc.md) and
[command handlers](https://github.com/can1357/oh-my-pi/tree/v19.8.4/packages/coding-agent/src/slash-commands)
with ompi through W67. §§3, 5, 7 and 8 above include the corrections. No app behavior changed.

### Where a control could become a prompt through W67

[W69](../plans/W69-command-safety-and-models.md) fixed the routes below, added Extended context
and pinned favorites. [W76](../plans/W76-attachment-limits-and-model-context.md) adds exact
profile-level model input overrides. These do not change server limits. Protected secret
entry and Precise itself still require the terminal.

- **Secrets and Precise.** `/secrets add` should open hidden input. `/precise` should turn
  on a mode that checks the agent's work. Both handlers are terminal-only; neither name was
  advertised. Both returned `send` from `routeSlash`, with and without attachments.
  [Composer](../app/components/session/Composer.vue) calls `prompt` on that path. omp's
  `acp-builtins.ts` returns `false` for a terminal-only handler, leaving the input to
  `session.prompt`. A value typed after `/secrets` could become conversation text. The
  routing check used no secret and made no provider request. Protect the draft locally;
  don't assume redaction will catch it. Keep genuine project and extension commands working.
- **Plan on and off.** omp now accepts `/plan on`, `/plan off` and `/plan <task>` over RPC.
  [SessionTab](../app/components/tabs/SessionTab.vue) treats every nonempty argument as a
  task. When Plan is off, `/plan off` can **enter Plan and send “off”**. The explicit switches
  should be idempotent, with no prompt. Keep ompi's existing tool restrictions and review
  flow in [useSession](../app/composables/useSession.ts).
- **Reload.** `/reload-plugins` was removed and still routes as text. `/reload keep` defers
  context changes until the next refresh; `/reload` applies them now at a cache cost;
  `tree` includes live subagents. These choices belong with Loaded.

### Interfaces omp can support now

[W72](../plans/W72-queue-and-session-control.md) built queue controls, to-do editing, local
handoff, clear, reconnect, ownership checks and explicit continuation of unanswered turns.
Full tool and subagent recovery still needs an exclusive, fail-if-held restore path in omp.

| Where | What the user still needs | What to respect |
|---|---|---|
| Model picker | Show available speeds and actual speed. | `get_state` distinguishes `fastModeSupported`, `fastModeEnabled` and `fastModeActive` (even always-fast), plus Slow support and state. |
| Composer | A live voice conversation. | With `live_connect` the client owns audio and must actually mute its microphone track. No microphone or account was tested. |
| Composer and questions | Respect large-paste preferences; edit a folded paste; paste a picture into an ask answer or note. | 19.8.4 adds `paste.autoFileThreshold` (2,000 lines by default, 0 disables). [ompi](../app/utils/omp/composer-extras.ts) uses a fixed 100-line menu threshold. Check the form response format before promising image answers. |
| Loaded and Settings | Switch or reconnect an MCP server, see its source and sign-in state; manage registry and learned skills. | `/mcp` advertises these operations. Loaded points to a switch that Settings › MCP servers doesn't have; that editor manages only the user file. Loaded already switches individual skills. |

**Not a missing interface just because the transport differs:** Plan, Advisor, Computer use,
Goal, Loop, side questions, scheduling and agent follow-ups already have controls. New state
fields can simplify some reads; they don't replace the bridge's actions or safety checks.
Conversely, the terminal's Pause all, Vibe, Precise and live Collab hosting have no equivalent
dedicated RPC operation in this version. Probe before designing around them.

**Evidence and limits.** Used disposable home, agent and project folders, `omp --mode rpc-ui`
with the bridge, negotiated v2, enabled ask dialogs and read commands and state. A lease query
with the new session's own ID returned one held and none unknown. Compared with the offline
[test harness](../test/omp-rpc.ts). Matched all 78 wire command names to the RPC dispatcher;
checked routing locally, not by executing the advertised commands. UI coverage is from code,
not a native walkthrough. No live models, external accounts or user sessions were exercised.
