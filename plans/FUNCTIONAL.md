# ompi — functional plan

Written 5 December 2026. Status: plan only; no app code has changed. This plan runs **before** `plans/UI-OVERHAUL.md`.

## 1. Purpose

The UI overhaul can only be as good as the functions under it. This plan makes sure that every function the new UI calls:

1. **works** against the omp that is actually installed (19.4.4),
2. **is as free of bugs as we can make it**, starting with the ones already found,
3. **is reliable** under reloads, crashes, slow replies and concurrent use,
4. **actually exists**, either in omp or built here, with a tested contract the UI can call.

Each phase in §7 ends with an exit check for these four points. The catalogue in §6 is the contract the UI plan builds on.

### Where the facts come from

- **ompi**: a full read of the Rust host, the bridge, `app/utils/omp/*`, the composables and the components' script blocks. `bun test app` was run (14 pass); `cargo test` was not.
- **omp**: a read of omp's source at tag v19.4.4, the installed version.

Nothing about omp in this document has been exercised against a running omp yet. Statements about omp are "read in source" unless marked otherwise, and each phase starts by exercising what it depends on. `plans/PLAN.md` was tested on omp 18.8.9 and several of its findings are now stale (§2).

## 2. What omp 19.4.4 actually provides

This is the "actually exists" check for each designed feature.

| UI feature | Exists in omp? | How ompi reaches it | Consequence |
|---|---|---|---|
| Questions (single, pick-any, free text, number) | Yes | The `ask` tool now sends one `extension_ui_request` with `method: "form"` and an HTML `<form>`. Reply is `{data}` or `{cancelled}`. | ompi must parse, render and validate the HTML form itself. Today's `ask`/`questions` handling is dead code for the tool, and an unanswered `form` hangs the turn. |
| Card deck | Yes, since 19.4.0 | Same `form` frame, using `<booldeck>` with `<card>` children. Reply is `true`/`false` per card; skipped cards are omitted. | Buildable as designed. |
| Note on a chosen option | **TUI only** | omp drops notes over RPC; the reply carries `data` only, and unknown fields fail the whole call. | Cannot be sent as part of the answer. Workaround in §4.4. |
| Approvals | Yes | Over RPC as a plain `select` with English option labels and no call id. Through the extension API as `tool_approval_requested` with `approvalId` and `toolCallId`, answered by `ctx.resolveToolApproval`. | Move approvals to the extension route. Fixes the label-matching bug and the guess about which call an approval belongs to. |
| "Workspace only" access | **No** | omp has no sandbox or path allowlist. Its own docs say approval policy "is not process or filesystem containment". The default mode is `yolo`. | The mockup's promise cannot be kept for shell commands. See §4.3 and decision F1. |
| Plan mode | Internals only | Not exposed over RPC. The bridge keeps calling `setPlanModeState`, `setPlanProposalHandler` and friends; all still exist under the same names. | Keep the bridge route; it stays the most fragile dependency. omp does not block `bash` while planning. |
| Custom modes | **No** | omp has model roles and model presets, switchable over RPC, but no user-defined mode. | ompi owns the definition and storage of modes (§4.5). |
| Session tree, switch branch, labels | Yes, native RPC | `get_tree`, `navigate_tree`, `set_label`, `branch`, `fork`. | Replace the bridge's `goto` and `label` with RPC and shrink the bridge. |
| Rewind | Conversation only | `navigate_tree` moves the leaf inside the file. omp's own `/rewind` creates a new session file. **No file or checkpoint restore exists.** | The rewind UI must say plainly that files are not restored. |
| Browser view | **Not observable over RPC** | No command or event reports tabs, URL or frames. The browser is now driven from `eval` cells, and the default engine is omp's own headless WebKit, which has no debugging endpoint. | A live view only works if ompi owns the browser. Reduced scope in §4.7. |
| Usage | Yes, outside RPC | `get_session_stats` over RPC for the current session. `omp usage --json` for quota windows and `omp stats --json` for history, as separate processes. | Buildable; Rust runs the two CLI commands. |
| Artifacts | No concept | A session's files are in the directory next to its `.jsonl`; `local/` holds plan files and tool-output spills. | Rust lists the directory and filters out spill logs. |
| Session rename and title | Yes | `set_session_name`; RPC modes do not auto-title, so ompi must ask for one. | New function; nothing exists in ompi today. |
| Model picker, thinking, fast mode | Yes, native RPC | `get_model_picker` (the TUI's ranking), `set_model`, `set_thinking_level`, `set_fast_mode`. | Use `get_model_picker` instead of fetching and grouping the 1.6 MB catalogue. |
| Turn completion | Changed | `agent_end` can now be non-terminal. `prompt_result` and `session_settled` are the reliable signals. | The session state machine must switch to them. |

## 3. What is wrong in ompi today

The audit produced 38 concrete findings. The ones that would break the new UI or lose user work:

**Broken on omp 19 right now**
- "Always allow here" answers the literal `Approve`; omp 19 labels the once-option `Approve Once` when grants exist, and any unknown value is a deny (`SessionTab.vue:46`).
- `form` dialogs are not recognised by Rust or the frontend, so an `ask` call blocks omp with nothing on screen (`host.rs:26`, `schema.ts:133`).
- An ask answer that has both a picked option and typed text is rejected by omp (`SessionDialogs.vue:39`).

**Reliability**
- The idle reaper never fires: `session_detach` has no caller, so every opened session keeps its omp process (about 360 MiB each) until its tab closes (`host.rs:292`).
- RPC requests have no timeout, in Rust or TypeScript. A hung omp or a dropped chunked reply leaves the UI waiting forever (`host.rs:186`, `host.ts:40`).
- A failed `start()` leaves the session stuck: the handle stays set, Restart does nothing and the process leaks (`useSession.ts:315`).
- Frames are handled without ordering. Text from the next turn can be wiped while the previous turn's sync is awaited (`useSession.ts:155`).
- Reattaching mid-turn shows idle and sends the next prompt as a fresh one instead of a steer (`useSession.ts:325`).
- A webview reload resets a live session's access scope to the workspace default, and can turn a planning session into full access (`commands.rs:60`).
- A bridge call can outlive its own 30 s timeout and never settle (`bridge.ts:26`).
- `Host::open` can spawn two processes for one key under concurrent opens (`host.rs:87`).

**Missing functions the README or old plan imply exist**
- Rename, auto-title, a session-folder watcher, forks nested under their parent, cost and stats, opening URLs (`open_url` is only a toast), native notifications.

**Structure**
- Real logic lives in `.vue` files where it cannot be tested: approval answers, ask assembly, slash-command routing, image encoding, tree layout, diff parsing.
- `goto` and `context` capabilities are hard-coded true; goto-based actions are never gated.
- No integration test drives an omp process, real or fake, and there is no CI.

The full list with file and line references is in §8.

## 4. Design decisions

### 4.1 Minimum omp version: 19.4.0

Raise `MIN_VERSION` from 18.8.9. The `form` ask (19.1.0), the card deck (19.4.0) and native tree RPC are all required. Supporting both protocol eras would double the test matrix for no user benefit. ompi refuses older versions with a clear message.

### 4.2 Where each responsibility lives

- **Rust host**: process lifecycle, framing, request correlation and timeouts, overlays, file I/O, running `omp usage` and `omp stats`.
- **Bridge (omp extension)**: only what RPC cannot do — plan mode, assistant-message edits, context breakdown, approval events, the browser tab list, mode instructions. Everything else moves to native RPC.
- **`app/utils/omp/*`**: pure, tested logic — parsing, the session reducer, form parsing and validation, tree building.
- **Composables**: thin reactive wrappers over the above.
- **Components**: no protocol knowledge.

### 4.3 Access

omp cannot confine an agent to a folder, so ompi will not claim it does. Three levels, set explicitly on every session because omp's own default is full access:

| Level | omp mode | What it means, stated honestly |
|---|---|---|
| Ask first | `always-ask` | Asks before every edit and command. |
| Edits allowed (default) | `write` | Edits files freely; asks before commands. |
| Full access | `yolo` | Never asks. Shown in the warning colour. |

On top of the mode, the bridge adds a **file guard**: a `tool_call` hook that intercepts file tools targeting a path outside the session's workspace roots and raises an approval ("Allow this folder", which runs `/add-dir`; "Switch to full access"; "Deny"). This is the mockup's outside-workspace card.

The guard covers file tools only. A shell command can still touch anything once approved, and the UI copy has to say so (decision F1).

Access state is persisted per session and re-applied on reattach, including the plan-mode clamp.

### 4.4 Questions

- A pure module turns the form HTML into a typed model (fields, options, required, min/max/pattern, decks) and validates answers before sending, because omp fails the whole call on one bad value with no retry.
- The HTML is model output: parse it with `DOMParser` into the typed model and render from the model. Never insert it into the page.
- The host adds "Other" to option groups, as omp's TUI does.
- Rich content inside questions (lists, tables, images, SVG, mermaid) is supported in stages: text, lists and code first; images, SVG and mermaid later.
- **Notes.** Since omp drops notes over RPC, ompi sends them as a steer message immediately after the form reply ("Notes on my answers: …"). The model sees them in the same turn, but they are not attached to the tool result. This is an approximation of the mockup, and worth raising upstream.
- Timeouts are honoured, and re-answering a past ask from the tree is disabled because omp refuses it over RPC.

### 4.5 Modes

A mode is an ompi-side record: `{id, name, plan: boolean, instructions?, modelRole?, thinking?}`.

- **Build** and **Plan** are built in. Plan uses the bridge's plan-mode route.
- A custom mode (Writing, Discuss) is instructions plus an optional model role and thinking level. Switching applies the model with `set_model`/`set_thinking_level`, and the bridge injects the instructions as context on the next turn.
- Modes are stored in ompi's store, not in omp's config, and the active mode is recorded per session.

### 4.6 Rewind

Rewind is `navigate_tree` to the chosen turn: the conversation moves, the abandoned turns stay in the tree, and the user message's text comes back as a draft. Files are not restored. Building file undo from the before/after data in tool results is possible but is out of scope here.

### 4.7 Browser

In order of certainty:

1. **Tab list and current URL** — the bridge imports omp's tab supervisor and reports `listTabs()`. This uses internals and needs exercising.
2. **Last screenshot** — taken from `eval` tool results when the agent captures one.
3. **Open in a window / take over** — send `/browser visible`; omp shows a real window the user can use.
4. **Live view** — only possible if ompi launches its own Chromium and points omp at it with `browser.cdpUrl`. This is a spike, not a commitment, and it changes which engine omp uses.

The mockup's live preview is therefore reduced to "URL, tabs and last screenshot" unless the spike in step 4 succeeds.

### 4.8 Session runtime without tabs

The tab strip goes away, so "one process per open tab" becomes "one process per live session":

- A session manager keeps the current session and recently used ones attached, up to a cap. Others are detached and stopped by the idle reaper, which this plan makes work.
- A session with a pending request or a running turn is never stopped.
- Sidebar rows show running and needs-input state from `omp:status`, whether or not the session is on screen.

## 5. Test strategy

Reliability claims need tests that can fail. Three layers:

1. **Unit tests** for everything pure: the session reducer, form parsing and validation, tree and transcript building, overlay bodies, version gating. Logic moves out of `.vue` files so it can be covered.
2. **A fake omp.** A small script that speaks the RPC protocol from recorded transcripts: `ready`, negotiation, chunked replies, events, dialogs, crashes, hangs and slow replies. Rust integration tests drive the real `Host` against it, and TypeScript tests drive the session reducer with the same recordings. This is what makes timeouts, reattach, crash recovery and frame ordering testable.
3. **Contract tests against real omp**, opt-in and local, using a local model so they cost nothing. They assert that the commands and shapes in §6 exist on the installed omp. Run them whenever omp is upgraded.

Add CI that runs lint, typecheck, `bun test` and `cargo test` on every push. Contract tests stay local.

## 6. The function catalogue

This is what the UI plan may call once this plan is done. "Today" is the state before any work.

### Sessions and projects

| Function | Source | Today |
|---|---|---|
| List projects and their sessions, kept current | Rust index plus a folder watcher | Exists; no watcher, refresh is manual |
| Open, resume, close, delete a session | Rust host | Exists; resume can fail hard on an unrestorable model |
| Rename a session; generate a title after the first turn | RPC `set_session_name`, `/rename` | Missing |
| Fork a session; show forks under their parent | RPC `fork`; index `parentSession` | Fork exists; nesting missing |
| Running / needs-input state for any session | `omp:status` | Exists |
| Search sessions in a project | Frontend over the index | Missing |
| Add a project folder | Workspace store | Exists |

### Turn and transcript

| Function | Source | Today |
|---|---|---|
| Send a prompt with files and images | RPC `prompt` | Exists; large pasted images throw |
| Steer or queue while streaming; remove or promote queued | RPC `steer`, `follow_up`, queue commands, `queue_update` | Partly |
| Abort | RPC `abort` | Exists |
| Streaming text, thinking and tool progress, in order | Session reducer | Exists; ordering bug |
| Know when a turn has really finished | `prompt_result`, `session_settled` | Uses `agent_end` |
| Edit and resend a user turn | RPC `navigate_tree` then `prompt` | Exists through the bridge; races with abort |
| Edit an assistant message | Bridge | Exists |
| Copy a message | Frontend | Exists |
| Retry, compact | RPC | Exists |

### Requests

| Function | Source | Today |
|---|---|---|
| Tool approval with a stable id and its tool call | Bridge approval events | Guessed from an English title |
| Answer once / for the session / always here / deny | `resolveToolApproval`, workspace overlay | "Always" is broken on omp 19 |
| Outside-workspace file approval | Bridge file guard | Missing |
| Questions: parse, validate, answer, cancel, time out | Form module | Missing for the `form` frame |
| Card deck | Form module | Missing |
| Notes on answers | Steer after reply | Missing |
| Plan review: read, approve, refine, approve in a new session | Bridge plus Rust file read | Exists; not transactional |
| Requests survive reload and are replayed | Rust dialog tracking | Exists for five methods; not `form` |

### Composer controls

| Function | Source | Today |
|---|---|---|
| List, apply, create, edit and delete modes | ompi store, bridge, RPC | Plan toggle only |
| Model list with ranking and search | RPC `get_model_picker` | Uses the full catalogue |
| Set model, thinking level, fast mode | RPC | Model and thinking exist |
| Read and set the access level; survives reload | Overlays plus persisted state | Exists; reset on reload |
| Slash commands and file mentions | RPC `get_available_commands` | Exists; TUI-only list is a stale snapshot |

### Right sidebar and usage

| Function | Source | Today |
|---|---|---|
| Context percentage and breakdown | `get_state`, bridge | Exists |
| Changed files in the session | Derived from tool results | Missing |
| Tree: read, switch, summarise and switch, label, search | RPC `get_tree`, `navigate_tree`, `set_label` | Exists through the bridge |
| Rewind to a turn | RPC `navigate_tree` | Exists as "continue from" |
| Artifacts: list, open | Rust directory listing | Missing |
| Browser: tabs, URL, last screenshot, show window | Bridge, tool results, `/browser visible` | Missing |
| Session cost and tokens | RPC `get_session_stats` | Missing |
| Quota windows and resets | `omp usage --json` | Missing |
| History by day and by model | `omp stats --json` | Missing |

### App

| Function | Source | Today |
|---|---|---|
| Appearance settings: preset, theme, accent, persisted | ompi store | Theme only |
| Open a URL from omp | Tauri opener | Toast only |
| Notify when a background session needs input | Tauri notification | Plugin loaded, unused |
| Detect omp, its version, and re-check without restarting | Rust | Result cached for the app's lifetime |

## 7. Order of work

Each phase is mergeable on its own and ends with lint, typecheck, all tests green, and its exit check.

**F0 — Test harness and CI.** Build the fake omp and the recording format, wire Rust and TypeScript tests to it, add CI. Record a baseline session from real omp 19.4.4.
*Exit:* a test can start a session, stream a turn and observe a crash, all against the fake.
*Done 5 Dec 2026.* Fake omp `test/fake-omp.ts`, format `test/recording.ts`, recorder `test/record.ts` (`bun run test:record`), baseline `test/recordings/omp-19.4.4-turn.jsonl`, scenarios in `test/scenarios/`, host tests in `src-tauri/src/host_tests.rs`, CI in `.github/workflows/ci.yml`. The host now takes an `Events` seam instead of `AppHandle`, and `SpawnArgs` carries the program and environment. Fixed on the way: writes to an exited session were accepted and dropped; the crash message could miss the stderr tail.

**F1 — Stop the bleeding.** Fix what is broken today: request timeouts in Rust and TypeScript; the stuck session after a failed start; frame ordering; reattach state; scope reset on reload; the reaper; the bridge timeout; the double spawn; the large-image paste; uncaught fire-and-forget calls. Each fix lands with a test that fails without it.
*Done 5 Dec 2026.* Requests time out in Rust (60 s default, `timeoutMs` per call; compaction 10 min), so the frontend needs no timer of its own. Opens are serialised per key. The reaper now keys off a `visible` flag the tab strip sets (`session_visible`), not off `detach`. `session_open` on a live key leaves the overlay alone and returns the scope the process runs with; `start()` takes it, re-applies the plan clamp if needed, closes the process if any step fails, and takes the phase from the host. Frames are handled one at a time. Bridge calls settle at their timeout even when the send hangs. Images are encoded in slices. Unawaited actions in the palette, shortcuts, sidebar, composer and dialogs report failures in a toast. `createSession` takes the host as a parameter so `useSession.test.ts` can drive it. Not covered by tests: the `Runs` scope memory in `commands.rs` (needs an `AppHandle`) and the Vue call sites.
*Exit:* every "Reliability" item in §3 has a regression test.

**F2 — Align with omp 19.4.** Raise the minimum version. Move turn completion to `prompt_result` and `session_settled`. Replace the bridge's `goto` and `label` with native RPC. Recognise the `form` method in Rust so it is tracked and replayed. Probe commands and capabilities at start instead of assuming; gate every optional feature on a real probe. Stop calling `get_state` after every event if it proves heavy.
*Exit:* contract tests pass against the installed omp; the bridge has two fewer internal dependencies.
*Done 5 Dec 2026.* Minimum omp is 19.4.0 (README updated). Rust tracks `form` dialogs (needs-input, replay on attach). The bridge (version 2) no longer has `goto` or `label`, so it no longer touches `appendLabelChange` or its own `navigateTree` route; ompi calls native `navigate_tree` and `set_label`. Its `hello` probes `context` by loading the module instead of reporting `true`. One change from the plan as written: the idle phase still follows the terminal `agent_end` (that is when the agent yields), and `session_settled` now drives what needs a quiet session: the reaper only stops settled sessions, and `get_state` is fetched once per settled stretch instead of after every `agent_end`. Overlapping state refreshes are merged and no longer block the frame queue. `get_state` has no lighter form in omp 19.4.4; it always carries the system prompt and tool schemas. Editing a message mid-turn now waits for the aborted turn to end, since `navigate_tree` refuses while busy. Contract tests: `bun run test:contract` (7 tests, opt-in, needs omp and a model it can start with; no prompt is sent).

**F3 — Session reducer.** Move the session state machine out of `useSession.ts` into a pure reducer with explicit states (starting, idle, streaming, waiting on a request, exited) and typed events. Move protocol logic out of components.
*Exit:* the reducer is covered by tests replaying recordings; components contain no protocol strings.
*Done 5 Dec 2026.* `app/utils/omp/session-state.ts`: `reduce(state, event) → { state, effects }`. Stored activities are starting, idle, streaming and exited; "waiting" is derived (`statusOf`: idle or streaming with a dialog open), so it can never disagree with the dialog list. Events are frames plus lifecycle (`starting`, `started`, `failed`, `exited`, `synced`, `answered`, `state`, `plan`…); effects are `sync`, `reload`, `refresh-state`, `abort`, `bridge-reply`, `find-plan` and `then` (dispatch after the earlier effects finish). `useSession` keeps only I/O, persisted entries, the bridge and scope; every other piece of state is a read-only view of the reducer state. Exiting now also clears the retry and compaction flags, status chips and widgets (finding 20). Tests replay every recording plus the crash, background-work and dialog scenarios. Protocol knowledge moved out of components into `requests.ts` (approval options, answers, dialog views), `tools.ts` (tool-call views, diff parsing) and `slash.ts` (routing, suggestions). Fixed on the way: "Always allow here" now answers with the one-call option omp offers (`Approve Once` when a grant exists; finding 2), and typed text replaces picks in an ask answer, which omp otherwise rejects (finding 12). Not covered: the components themselves, and a run of the real app.

**F4 — Requests.** Approvals through bridge events with ids. The form module: parse, model, validate, answer, deck, "Other", timeouts. Notes as a steer. The file guard and access levels. Plan review made transactional.
Also from the first real-app run (5 Dec 2026, local gemma4):
- An approval replayed after a webview reload shows as a loose select dialog ("Allow tool: bash / Command: ls"), not inline on its tool call: the live tool call is not rebuilt on reattach. Rebuild it, or tie the dialog to the call by id, so it renders as the inline card.
- The user's prompt is not shown while its turn streams; a new tab even keeps its empty state. It appears only once the first `turn_end` syncs entries. Show it optimistically from `prompt` until the entries replace it.
- Model picker prices show float noise (`$0.0499999999999999996/$0.15 per M`). Round for display.
- A thick grey horizontal scrollbar sits under the tab strip.
*Harness, built first (5 Dec 2026).* `bun run e2e` serves the webview's commands from the real `Host` over a token-guarded localhost WebSocket (`src-tauri/src/e2e.rs`, cargo feature `e2e`, binary `ompi-e2e`), and a dev-only Nuxt plugin routes the page's IPC there (`app/utils/e2e/ipc.ts`). `session_open`, `scope_set` and `workspace_rules_set` were split into functions both front ends share. Exercised in a headless browser with gemma4: start, stream, approve, reload mid-approval (replayed, reproducing the loose-dialog finding), finish. This is how F4's exit check runs.
*Done 5 Dec 2026, with gaps noted below.*
- **Forms.** `form.ts` ports omp's parser and answer rules: hidden values, "Other", decks, and flagged-not-blocked hints. Forms render from the model, never from the HTML (`FormDialog.vue`). Notes go as a steer after the reply.
- **Approvals by id.** Bridge v3 listens for `tool_approval_requested`, which omp awaits before it opens the dialog. It sends an `ompi-approval:` note, and the host swallows it and tags the next `select` with that title with `approval: {approvalId, toolCallId, toolName}`. The tag is kept on the stored frame, so a replay after a reload carries it. `approvalsByCall` pairs tagged dialogs by call id and falls back to the title for untagged ones. Answers still go through the select labels, which cover once, session, grants and deny, so `resolveToolApproval` isn't needed. Cost: any approval handler turns off omp's speculative tool execution.
- **File guard.** A bridge `tool_call` hook covers `read`, `write`, `edit`, `grep`, `glob`, `ast_grep` and `ast_edit`. It asks when one of their paths falls outside cwd and the extra directories, unless the run overlay says `yolo`; the bridge reads the overlay itself, from omp's `--config` arguments.
  - "Allow this folder" calls `sessionManager.addWorkspaceDirectory` directly, because `/add-dir` refuses while streaming.
  - "Switch to full access" sends `ompi-access:`, which becomes the reducer's `full-access` effect.
  - "Deny" blocks the call with a reason.
  - omp runs `tool_call` hooks before `tool_execution_start`, so the guard card is a loose dialog, not inline.
- **Access level.** Saved per session file in `tabs.json` (`access`), and reused when the session is resumed.
- **Plan approval.** Now all or nothing: if the overlay write, `new_session` or compaction fails, the bridge re-enters plan mode, the clamp comes back, and the review stays open. Unit test in `useSession.test.ts`.
- **Run findings.** All four are fixed: the inline replayed approval, the optimistic prompt (`prompted` event), price rounding (`utils/price.ts`) and the tab strip scrollbar.
- **Exercised in the browser against omp 19.4.4 and gemma4:**
  - The guard: allow (the folder was added and the read ran), full access (the level switched and the read ran).
  - omp approvals inline, a reload mid-approval (replayed inline, access kept), and deny.
  - A form answered with "Other", a form reloaded mid-question, a form cancelled (omp ends the turn), and a note sent as a steer.
- **Not exercised end to end:**
  - A form timeout: omp's ask timeout comes from a setting, so the model can't trigger it.
  - The plan-approval rollback (unit-tested only).
  - Guard denial (the block path matches omp's own deny).
*Exit:* each request type is exercised end to end against real omp, including cancel, timeout and reload mid-request.

**F5 — Sessions and projects.** Rename and titles, the folder watcher, fork nesting, the session manager that replaces tabs, recoverable resume.
*Exit:* sessions created or renamed in the omp TUI appear in ompi without a manual refresh; idle sessions are stopped and resume cleanly.
*Done 5 Dec 2026, with gaps noted below.*
- **Folder watcher.** `src-tauri/src/watch.rs` watches omp's session store with `notify`. It collects changes for 400 ms, rereads each touched session file's head, and emits `omp:sessions {upserted, removed}`. Only `.jsonl` files directly inside a project folder count. `useWorkspaces` merges the report (`utils/sessions.ts`, `mergeSessions`).
- **Titles.** omp only auto-titles in its TUI, so after the first settled turn of a prompt sent in ompi, an unnamed session is sent `/rename`. The new name comes back as `session_info_update`, and omp's one-line report is not shown as command output. Sessions that are only opened are never titled, so no model call is spent on them.
- **Rename.** Available from the sidebar menu (`set_session_name`). A session that isn't running is renamed through a short-lived omp process, since omp owns the file format.
- **Forks.** Nested under their parent with `nestSessions`. omp's `parentSession` is the parent's file for a fork and its session id for a continuation; continuations happen when omp resumes a file another process holds. An active fork lifts its parent.
- **Live status.** Sidebar rows show running and needs-input state from `omp:status`, by session file.
- **Session cap.** Beyond the 4 most recently shown sessions, a hidden session that is settled and waiting on nothing is stopped. The check runs when a tab is shown, when its session finishes starting, and on every status change. Showing the tab again resumes it.
- **Unrestorable model.** When omp can't restore a session's model, the error card names the model and offers "Choose a model".
  - The list comes from `omp models --json` (`omp_models` command), so it needs no running session.
  - The session reopens with `--resume` and `--model`.
  - ompi then calls `set_model`, because `--model` alone isn't written to the file and the next restart would fail again.
- **Findings fixed:**
  - 9: the palette passes a real workspace id.
  - 15: a replaced tab gets a new process key.
  - 17: a `cancelled` reply from `fork` or `new_session` is an error.
  - 21: tabs opened while the store loads are kept.
  - 22: overlay temp files have unique names.
  - 23: the workspace overlay is rebuilt from stored rules on every open.
  - 24: workspace ids are two 32-bit hashes.
- **Access level.** Saved per session file (since F4).
- **Exercised in the browser against omp 19.4.4 and gemma4:**
  - Sessions created with the omp CLI appeared within about two seconds, and so did a rename of a closed session.
  - A fork nested under its parent.
  - With five sessions open, the least recently shown quiet one was stopped, and a stopped one resumed with its conversation when shown.
  - A session whose model was set to a missing one recovered through "Choose a model", recorded the new model, and restarted normally afterwards.
- **Fixed in the harness:** it canonicalised its workspace to `/private/var/…` while omp records `/var/…`, which hid every session.
- **Covered afterwards (same day):**
  - **Rename in the omp TUI.** Driven through a pseudo-terminal, since tmux isn't installed: `omp --resume <file>`, then `/rename Renamed in the TUI`. The sidebar showed the new name without a refresh.
  - **Auto-titling, live.** The e2e host now gives its sessions a roles overlay (`--model`, default `ollama/gemma4:latest`, for omp's default, `tiny`, `smol` and `commit` roles), so titles use the local model. The first turn titled the session "Explain hash map usage and definition".
  - **Reload.** A new `session_live` command lists running processes by key. After a reload, ompi reattaches every tab that still has one, so they count toward the cap and show status, and closes processes no tab owns. In the browser, the four tab processes kept their pids and a stray process opened under an unknown key was closed. Showing a fifth tab then stopped a hidden quiet one.
- **Not covered:** the tab strip is still there. Replacing it is the UI plan's Phase 2; the cap and live status above are what that needs.

**F6 — Composer functions.** Modes (store, apply, custom instructions), `get_model_picker`, fast mode, persisted access level, a live TUI-only command list.
*Exit:* a custom mode survives restart and visibly changes the model's behaviour in a real session.
*Done 5 Dec 2026.*
- **Modes.** A mode is `utils/modes.ts`: name, instructions, an optional `provider/id` model and thinking level, and a plan flag. Build and Plan are built in.
  - Custom modes and the active mode per session file live in `modes.json` (`useModes`).
  - They are edited under Settings › Modes, and a Mode menu replaces the composer's Plan button.
  - Switching mode toggles plan mode to match, sends `mode.set` to the bridge (v4), then applies the model and thinking level.
  - A session starts in its recorded mode, and the bridge gets it again (`restore: true`) at every process start.
- **How the instructions reach the model.** Two channels, because models differ:
  - The bridge's `before_agent_start` hook appends them to the system prompt of every request.
  - The first turn after a change, and after a restart, also carries them as a hidden `ompi-mode` context message.
  - Measured: through omp's Ollama path, gemma4 ignores system-prompt additions and even a full replacement ("4"), but follows the context message ("Arr! Four.").
  - Leaving a mode sends a message that its instructions no longer apply.
- **Model picker.** Uses omp's `get_model_picker`, so ranking, search, role chips and thinking levels match the TUI ("409 models, ranked by omp"; "sonnet" gave 11). Recovering a session whose model omp can't restore still lists `omp models --json`, which needs no process.
- **Fast mode.** A checkbox in the thinking menu (`set_fast_mode`). omp refuses it for a model without a fast tier, and the toast shows omp's reason.
- **Slash commands.** Routed by omp's live command list. ompi's own commands (`/plan`, `/new`, `/fork`…) are handled first. A command omp lists goes to omp, and the 18.8.9 snapshot only catches commands omp doesn't list (finding 31).
- **Access level.** Persisted per session since F4.
- **Exercised in the browser against omp 19.4.4 and gemma4:**
  - Created a Pirate mode ("Begin every reply with Arr!") and switched to it: "Arr! Paris, ye scallywag!"
  - Closed the tab, which stopped the process, then reloaded and reopened: the session came back in Pirate mode, a second hidden mode entry showed the bridge got it again, and the reply was "Arr! Mercury, ye landlubber!"
  - The picker and search ran through omp, and fast mode was refused for gemma4.
- **Found on the way:** Nuxt UI's select can't hold an empty-string value (the thinking "keep" option now uses a sentinel), and a hot reload can drop a half-filled form's state (dev only).

**F7 — Sidebar and usage functions.** Changed files, tree over RPC, artifacts listing, session stats, quota windows, history. Browser steps 1–3 from §4.7, with the live-view spike reported separately.
*Exit:* each function returns real data from the installed omp.
*Done 5 Dec 2026, with one gap from omp and the spike left open.*
- **Changed files.** `utils/omp/insights.ts` (`changedFiles`) reads `edit` results (`path`, `op`, `diff`, `move`/`sourcePath`, `perFileResults`) and `write` results (`resolvedPath` plus the call's content) along the active branch. It skips failed calls, `errorKind`, synthetic results and omp's internal URLs (`local://`, `proc://`, messages). A file created and then deleted drops out. Each row reveals the message that made its latest change.
- **Tree.** It was already read from `get_entries`; switching and labels have been native since F2. New in F7:
  - Search across all branches (`searchTree`, by text or label).
  - "Continue here with a summary": `navigate_tree` with `summarize`, a 10-minute timeout, and a Stop action (`abort_branch_summary`).
  - `get_tree` is covered by the contract test.
- **Artifacts.** `src-tauri/src/artifacts.rs` lists the session's `<stem>/` folder (three levels deep, hidden files skipped, newest first) and reads one file: text up to 512 kB, images as base64, everything else reported as binary. Names must stay inside the folder (unit-tested with `..` and absolute paths). Files open in place or reveal in Finder.
- **Session stats.** RPC `get_session_stats`, parsed leniently (`utils/omp/usage.ts`).
- **Quotas.** `omp usage --json` (`omp_usage` command): every limit window of every signed-in account, with its reset time.
- **History.** `omp stats --json` (`omp_stats` command), by model and by local day, with cost per model within each day.
  - **Gap:** in omp 19.4.4 this report always covers the last 24 hours.
    - Longer ranges exist only in omp's stats dashboard server, which always opens a browser.
    - Its `@oh-my-pi/omp-stats` package can't be imported by an extension: omp maps only its core `pi-*` packages for extensions.
    - Worth raising upstream: a `--range` flag on `omp stats --json`.
- **Browser (§4.7 steps 1–3).**
  - Bridge v5 imports omp's tab supervisor and answers `browser.tabs` (`listTabs`); its `hello` probes this as `browser`.
  - The visited URLs and the last screenshot come from `eval` results: browser calls leave `statusEvents` with `op: 'browser'`, and a screenshot comes back as an image block.
  - "Show in a window" and "Run headless" send `/browser visible|headless`. This is omp's global setting, and the toast says so.
- **Side panel.** Graph, Context, Changed files, Artifacts, Browser and Usage, as icon tabs. These are function surfaces; the UI plan restyles them.
- **Exercised in the browser against omp 19.4.4 and gemma4.** One turn wrote `notes.md` and used the browser on example.com. Each panel then showed real data:
  - Changed files: `A notes.md +2`.
  - Artifacts: omp's `changes.jsonl`, opened in place.
  - Browser: the live tab ("Example Domain", webkit), the screenshot and the visited URL.
  - Usage: this session's tokens and tool calls, three live quota windows, and the last 24 hours by model and by day.
  - Graph: search found a message, and switching to another branch with a summary added gemma's branch summary.
  - The browser switch toggled `browser.headless` to false and back to true.
- **Contract tests:** `get_session_stats`, `get_tree`, `browser.tabs`, and the `omp usage` and `omp stats` JSON shapes (8 tests, all pass).
- **Found on the way:**
  - Each `browser` call inside `eval` asks for its own approval. It shows as a loose dialog, because it isn't a top-level tool call.
  - omp's per-day token totals include cache reads but its overall totals don't, so day rows show requests and cost only.
- **Not done:** the live-view spike (§4.7 step 4). It is open as its own task. omp's `browser.cdpUrl` setting exists, and omp's default engine is headless WebKit, so pointing omp at an ompi-owned Chromium changes the engine it uses.

**F8 — App functions.** Appearance store, URL opening, notifications, re-detecting omp.
*Done 5 Dec 2026.*
- **Appearance.** `utils/settings.ts` holds preset (Minimal, Default, Technical), theme (System, Light, Dark) and accent (black and white, or one of eleven Tailwind palettes).
  - Stored in `settings.json` (`useSettings`). A bad value falls back on its own, so one unknown value doesn't reset the rest.
  - A localStorage copy is read synchronously, so the first paint is right.
  - The theme goes through Nuxt's color mode; the palette's light/dark actions write back to the setting.
  - The accent becomes Nuxt UI's `primary` and replaces the black/white `--ui-primary`. Tailwind now keeps every palette variable (`theme(static)`), because before that only the colours already in use existed.
  - The preset is only `data-preset` on `<html>` for now. What each preset changes is the UI plan's work.
  - Edited under Settings › Appearance.
- **Links.** `app/plugins/links.client.ts` catches every link click, middle clicks included, in the capture phase.
  - Web and mail links open in the user's browser through the opener.
  - Relative links, `file:`, `javascript:` and links to the app's own address do nothing.
  - The click is also stopped from propagating: Nuxt UI's link component otherwise pushes a router entry even when the default is prevented.
  - Rust adds a navigation guard (`lib.rs`) that only allows the app's own address: `tauri://localhost`, `tauri.localhost`, or the dev server in a dev build. It reads that address from config, because the webview has no URL before its first load.
- **omp's `open_url`.** omp sends it only during a provider sign-in, so it shows as a toast with an "Open in browser" button, and only for `http(s)` addresses. Nothing opens unasked.
- **Fixed on the way:** the capability granted `opener:allow-open-url` without a URL scope, so no link could ever have opened. It now also has `opener:allow-default-urls` (http, https, mailto, tel). The e2e harness couldn't catch this, because it stubs the opener.
- **Notifications.** `utils/notify.ts` decides and `useNotifier` sends, from `omp:status`.
  - It notifies when a session starts waiting on the user (a question or an approval).
  - Optionally it also notifies when a turn finishes (off by default).
  - Only for a session that isn't in the front tab, or any session while the window is unfocused.
  - Permission is requested the first time there is something to send. Settings › Notifications has both switches and "Send a test".
  - Clicking a notification doesn't open its session: the desktop notification plugin has no click event.
- **Re-detecting omp (finding 28).**
  - Discovery is cached, failures included, until `omp_redetect` runs it again.
  - The login shell gets 10 s and each `omp` call 20 s; after that the process environment is used.
  - The session-store watcher starts on redetect if omp was missing at launch, and moves if the data folder changed.
  - "Check again" is in Settings and on the sidebar's "omp isn't available" and "too old" alerts. Both alerts also re-check when the window regains focus.
  - Running sessions keep the binary they started with.
- **Exercised in the browser against omp 19.4.4 and gemma4:**
  - Violet accent and Light theme, the Technical preset, and a reload keeping all three.
  - gemma's reply `[Example](https://example.com/) and [local](src/app.ts)`: Example opened outside; local did nothing, with a left or a middle click.
  - An approval in a background tab sent one notification ("Ping pong check: Needs your answer to continue."). The same approval in the front tab sent none.
  - "Check again" re-ran discovery: 127 ms, against 1 ms for the cached `omp_info`.
- **Real app (`tauri dev`):** the page loaded through the guard and resumed a session.
- **Not covered:**
  - The bundled `tauri://` address (unit test only).
  - Opening a link in the real app, beyond the scope fix above.
  - The discovery failure path (it needs a missing omp).
  - The system notification permission prompt itself.

The UI plan can begin once F4 is done; F5–F8 can overlap with its early phases, since Phase 1 (tokens) and Phase 2 (shell) of the UI plan need only F1–F3 and the session manager from F5.

## 8. Full findings list

Kept here so nothing from the audit is lost. References are to the code as of commit `fb91baf`.

**Highest impact**
1. Idle reaper never fires — `host.rs:217`, `:292`; `host.ts:29`.
2. "Always allow here" denies on omp 19 — `SessionTab.vue:46`; `ToolCard.vue:56`.
3. Failed `start()` is unrecoverable — `useSession.ts:315`, `:327-330`, `:364`.
4. No RPC request timeout — `host.rs:186-197`; `host.ts:40`.
5. Bridge call can hang past its timeout — `bridge.ts:26-43`.
6. Reload resets scope; plan clamp not re-applied — `commands.rs:60-61`; `useSession.ts:305-314`, `:323`.
7. Reattach mid-turn shows idle — `useSession.ts:325`.
8. Frame handling not serialised — `useSession.ts:155-162`, `:316`.
9. Opening a temp-dir session from the palette fails — `useActions.ts:54`; `overlays.rs:53`.
10. Large pasted image throws — `Composer.vue:125`, `:137`.
11. `form` dialog blocks with nothing shown — `host.rs:26`; `schema.ts:133`.
12. Ask answer with option plus text is rejected — `SessionDialogs.vue:39-43`.
13. If the bridge fails to load, `/ompi …` probably reaches the model as a prompt — `useSession.ts:318`.

**Races and lifecycle**
14. Concurrent `open` for one key can double-spawn — `host.rs:87-91`.
15. Reusing a key while the old session closes — `useTabs.ts:119`; `host.rs:265`, `:448`.
16. `editUser` does not wait for the abort to finish — `useSession.ts:425-431`.
17. `fork` and `new_session` can return `cancelled`; ignored — `useSession.ts:276`, `:438`.
18. `approvePlan` is not transactional — `useSession.ts:268-287`.
19. One failed sync skips the next — `useSession.ts:110-123`.
20. Flags not reset on exit — `useSession.ts:375-386`.
21. Tab restore is asynchronous and can overwrite — `useTabs.ts:206-213`.
22. Overlay temp file name is fixed — `overlays.rs:82`.
23. Workspace overlay never rebuilt from stored rules — `commands.rs:57-59`; `SessionTab.vue:43-44`.
24. Workspace ids are a 32-bit hash of the path — `useWorkspaces.ts:54`.

**Swallowed errors**
25. `answer` removes the dialog before sending — `useSession.ts:393`.
26. Fire-and-forget calls without a catch — `useActions.ts:67-76`; `app.vue:27`; `Composer.vue:109`.
27. `refresh_session_file` always returns Ok; unparsed frames dropped silently — `commands.rs:104`; `host.rs:345`, `:359`.
28. omp discovery cached for the app's lifetime; login shell has no timeout — `omp.rs:28-32`, `:57`.
29. A failed send loses attachments — `Composer.vue:72-83`.

**Version and internals coupling**
30. Minimum version is the only gate — `omp.rs:9`.
31. TUI-only command list is an 18.8.9 snapshot — `Composer.vue:23-27`.
32. Approvals matched by English title — `live.ts:85`.
33. Timeouts enforced only for loose dialogs — `SessionDialogs.vue:22`.
34. Bridge `goto` lacks omp's busy guard.
35. Native RPC now covers `goto`, `label`, rename, stats and more.
36. `get_state` now returns the system prompt and tool dump, and is called after every turn — `useSession.ts:127`, `:163`, `:183`; `host.rs:239`.
37. `Promise.withResolvers` needs a recent WebKit — `bridge.ts:25`.
38. The chunk reassembler rejects a frame arriving mid-sequence — `host.rs:356`.

**Security note.** The webview can send any RPC frame, and omp 19.4.4 has a `bash` RPC command, so the webview's authority is wider than the README implies. F2 adds an allowlist of RPC commands in Rust.

## 9. Decisions

All four were settled by the user on 5 December 2026.

- **F1. The access label.** "Workspace only" is dropped, because omp cannot enforce it for shell commands. The default level is named for what it does ("Edits allowed", final wording in the UI work), and the outside-workspace card covers file tools only.
- **F2. Notes.** Sent as a follow-up message right after the answers. Raise the gap with omp upstream.
- **F3. Browser.** Ship URL, tab list and last screenshot. The live view through an ompi-owned Chromium is a separate spike.
- **F4. Minimum omp version is 19.4.0.**

## 10. Not in this plan

- File undo for rewind.
- A provider login flow (`login`, `logout` exist over RPC but no UI is designed for them).
- Subagent views, goals, todos, dictation, live voice: omp exposes them; the mockup does not use them.
- Anything visual. That is `plans/UI-OVERHAUL.md`.
