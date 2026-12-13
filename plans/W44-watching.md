# W44 — Seeing what omp is doing — plan

Written 12 December 2026. Status: built 12 December; seen in the harness with gemma (§6).
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space".
Asked for by the user on 12 December, choosing the backlog's §7.1 ("Seeing what omp is doing",
`sidenotes/missing-features.md`). The user's notes: `sidenotes/ui-ux/watching-the-work.md`.

## 1. What it is for

Every turn is made of tool calls, and too many of them still read as their raw name and JSON, or
say less than omp knows: a shell call without its exit code or the files it changed, code without
its output per cell, a web search without its sources, an edit without the problems it caused, a
CI run without its jobs. Around the calls, omp says things ompi doesn't show at all: a stream rule
firing, a switch to a fallback model, a usage limit with its reset time, a checkpoint and the
report that folds an investigation. W44 shows each of these as what it is.

## 2. What there is

### 2.1 In ompi

- **Rows** (`tools.ts` `toolCallView`, `ToolCard.vue`): an icon, a verb and a subject, or the
  call's intent as its sentence (W32, with `tools.intentTracing` on in ompi's overlay). Under the
  row: an edit's diff, or text blocks (the command, the output, raw arguments), pictures, a
  wait's jobs. `github` has its own wording (`githubRow`); `run_watch` says only passed or failed.
- **Without wording:** `ast_grep`, `ast_edit`, `debug`, `gitlab`, `checkpoint`, `rewind`,
  `context_notes`, `new_context`, `manage_skill`, `security_scan`, `generate_image`, `tts`: a
  wrench, the name, raw arguments.
- **Rows in the conversation:** compaction ("Context compacted · N tokens before"), model changes
  ("Model: x"), the summary of an abandoned branch. omp's `custom_message` entries are hidden
  unless ompi knows their type.
- **Settings › Appearance:** tool calls Folded / Preview / Expanded; thinking; working.
- **Failures:** a failed turn's error in red with Retry; "Retrying (n/m) in N s" while omp retries.

### 2.2 In omp (source and docs read at 19.5.1, 12 December 2026; not run)

Three read-only scouts read omp's tools and ompi's rows; some omp files are missing from the
checkout, so those facts are from omp's docs.

- **`eval`:** one call is one cell. `details.cells[0]`: `code`, `language`, `title`, `output`,
  `status`, `durationMs`, `exitCode`, `views[]` (a table, JSON or Markdown in place of printed
  text), `statusEvents[]` (agents started, MCP progress, to-dos, logs). Files it changed are in
  `details.changes[]`. A long output spills to `local://N.log`.
- **`bash`:** `details.exitCode` (only when not 0), `timedOut`, `wallTimeMs`, `access` (read,
  write or execute), `changes[]` (each file the command changed, with its diff),
  `changesOmitted`, `service {name, state, ready, pid}` for a named service, and the text ends
  `[raw output: local://<id>.log]` when it was cut.
- **Services:** `bash` with a `name` starts a dev server as a service, ready on a port or a log
  line; `read proc://<name>` shows its state and logs, `write proc://<name>/kill` stops it.
  omp's `o2ctl services` isn't offered over RPC; the bridge may reach `launch/services.ts`
  (`listServices`, `serviceLogTail`, `restartService`, `stopService`) — to be probed.
- **Commands that wait for input:** omp's PTY console needs its terminal; over RPC a `bash` with
  `pty` falls back to no PTY. Nothing for a host to draw.
- **`web_search`:** `details.response`: `provider`, `answer`, `sources[] {title, url, snippet,
  publishedDate}`, `citations[]`.
- **`lsp`:** the action (definition, references, rename, diagnostics…) is in the arguments;
  results are text. The servers and their state (`ready`, `connecting`, `error` with a reason)
  are behind the tool's `status` action, which the bridge can run.
- **Problems after an edit:** `edit` and `write` carry `details.diagnostics {summary,
  messages[], errored}`; late ones arrive as a `custom_message` `lsp-late-diagnostic`.
- **`ast_edit`:** a preview first (`applied: false`, `totalReplacements`, `filesTouched`,
  `fileReplacements[]`), then the model calls `resolve` or `reject` with a reason; the user isn't
  asked. `ast_grep`: `matchCount`, `fileCount`, `fileMatches[]`.
- **`debug`:** `details.state` (stopped, running, terminated), the location in the text, breakpoints,
  stack frames, variables; a stopped program stays paused until the model acts; no host hook to
  end it.
- **`checkpoint` / `rewind`:** a checkpoint marks a point (`details {goal, startedAt}`); rewind
  drops the exploration from the active path, writes a `branch_summary` with the report and a
  `custom_message` `rewind-report`.
- **CI:** `github` `run_watch` streams `details.watch` (runs, jobs, steps, failed log tails) every
  3–15 s; `gitlab` `pipeline_watch` the same for pipelines.
- **Pull requests and issues:** `read` of `pr://N`, `issue://N`, `mr://N`; `github` `pr_checkout`
  answers with the worktree's path.
- **Stream rules:** a `ttsr_triggered {rules: [{name, description, content}]}` frame; the partial
  reply is dropped and retried; the file keeps a `ttsr_injection` entry.
- **Compaction:** frames name the method (`action`: remote, handoff, shake, snapcompact…); the
  entry keeps `summary`, `tokensBefore`, `tokensAfter`, `method`. The plain `abort` cancels one
  in progress (`AgentSession.abortCompaction`).
- **Fallback model:** `retry_fallback_applied {from, to, reason}` and
  `retry_fallback_succeeded`; a `model_change` entry with `role: "fallback"` and `fallback {from,
  trigger, reason}`; the revert is another `model_change` with that role.
- **Usage limit:** `get_state.usageLimit {resetsAtSec, allowanceLeftPercent}` (Claude, past the
  limit); `resolveRateLimitResetAt()` through the bridge for any provider; saved resets with
  `/usage reset <provider>/<id>`.
- **How much shows:** `display.toolActivity`: detailed, concise (one row per call, no output),
  hidden.

## 3. Design

By the rule, each thing on its level:

| What | Level | Where |
|---|---|---|
| A call's facts (exit code, files changed, sources, problems, counts) | Reference | On its row, opened from it |
| A usage limit reached | Needs the user | In the conversation where the turn failed: the reset time counting down, and what to do |
| A switch to a fallback model, a stream rule firing | Reference | A row in the conversation where it happened |
| A debug session paused, CI running, a service starting | Live | Its row while it is true; a running service on the live line |
| Language servers, services | Reference | Session view |

Drawn in [mockups/W44-watching.svg](mockups/W44-watching.svg).

### 3.1 Code (`eval`)

- The row is the intent, or "Ran Python" / "Ran JavaScript" with the cell's title. Opened: the code
  highlighted in its language, then its output; a table, JSON or Markdown view in place of the text
  it replaced; pictures; the files it changed as diffs; "exit 1" or the error when it failed.

### 3.2 Shell (`bash`)

- After the command: "exit 2" when it failed, "timed out after 30 s", how long it took.
- The files the command changed: listed under the row with their diffs (as an edit's), counted in
  the turn's changed files and Session › Changes.
- A cut output says so, with "Open the full output" (`local://<id>.log` in the artifact stage).

### 3.3 Services

- A named service's row: "Started dev server · ready on :3000" (or "waiting", "not ready").
- While one runs, the live line says "1 service running"; it opens Session › Services: each
  service's name, state, port, the end of its log, Restart, Stop (W44.D4).

### 3.4 Web search

- Opened: omp's answer, then the sources as links (title, site, date), each opening in the
  browser; the engine named at the foot.

### 3.5 Language servers and problems

- An `lsp` row names what it asked: "Found references to `parseFrame`", "Renamed `x` to `y`".
- An edit or write that left problems says "2 errors" in red on its row; opened, they are listed
  under the diff. Late problems become a row of their own.
- Session › Language servers: each server, its file types, its state; Reload.

### 3.6 Structural edits and search

- `ast_edit`: "Proposed 12 replacements in 4 files", then "Applied" or "Discarded: <reason>" when the
  model resolves it; opened, the replacements per file. `ast_grep`: "Found 8 matches in 3 files".

### 3.7 Debugger

- `debug` rows in words: "Started debugging app.ts", "Set a breakpoint at parser.ts:40",
  "Stopped at parser.ts:41", "Ended the debug session". While a program is stopped, the row says
  "Paused" in the warning colour; the stack and variables open under it.

### 3.8 CI, pull requests, issues

- A `run_watch` or `pipeline_watch` row is a card while it runs: each workflow, its jobs with a
  spinner, a check or a cross, the step in progress; a failed job's log tail; a link to the run.
- A read of `pr://N` or `issue://N` is a card: title, state, author, link; Show in Git for a pull
  request. A `pr_checkout` row has the worktree's path and "Open a session there".

### 3.9 In the conversation

- **Stream rule:** "Rule applied: <name>" with its description, where omp dropped the partial reply
  and tried again.
- **Fallback:** "Switched to <model>: <reason>"; "Back on <model>" when omp reverts.
- **Checkpoint and rewind:** "Checkpoint: <goal>" where it was set; the rewind's report as a row
  that opens to it.
- **Compaction:** the row names the method and "42k → 8k tokens"; "Read the summary" opens what the
  model now sees. While one runs, Compacting… has Stop.

### 3.10 Usage limit

- A turn that failed on a usage limit shows, in place of the plain error: "Usage limit reached ·
  resets in 2h 14m" counting down, with Switch model, Send when it resets (W42's Send later),
  Spend a saved reset (when the account has one), and Usage (W44.D3).

### 3.11 How much shows

- Settings › Appearance › Tool calls gains "Hidden" (prose only); the conversation's header has a
  quick switch between the setting and Hidden for this session (W44.D2).

### 3.12 Words for the rest

- An icon and a verb for each tool still without: `gitlab`, `checkpoint`, `rewind`,
  `context_notes`, `new_context`, `manage_skill`, `security_scan`, `generate_image` (its
  pictures), `tts`.

## 4. Decisions (agreed with the user, 12 December, as proposed)

| # | Question | Agreed | The other way |
|---|---|---|---|
| W44.D1 | Scope | All of §3 | A part of it, the rest left in the backlog |
| W44.D2 | Tool calls hidden | "Hidden" in Settings, and a switch in the header for this session | Settings only |
| W44.D3 | Usage limit | On the failed turn, counting down, with its actions | A banner over the composer |
| W44.D4 | Services | Session › Services, and the live line while one runs | Their rows only |
| W44.D5 | Commands that wait for input | Not in W44: omp's console needs its terminal; over RPC there is nothing to show | — |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W44.0 | The probe, with Claude Haiku: (a) `bash` details with a failing command, a file changed and a cut output; (b) `eval` details; (c) `web_search` details; (d) an edit with an error's diagnostics; (e) a named service, and the bridge listing it through `launch/services.ts`; (f) the `lsp` status action through the bridge; (g) `ttsr_triggered` with a rule; (h) `get_state.usageLimit` and `resolveRateLimitResetAt` | §6 says what holds; the plan changes where it doesn't |
| W44.1 | Code, shell, web search, problems, structural edits, words for the rest | Tests on `toolCallView` with recorded details |
| W44.2 | Services, language servers | The harness |
| W44.3 | Debugger, CI, pull requests and issues | Tests with recorded details |
| W44.4 | Rows in the conversation: rules, fallback, checkpoint, compaction | Tests on `buildItems` |
| W44.5 | Usage limit; how much shows | Tests; the harness |
| W44.6 | README, the backlog | The full checks; the built app |

**Not in W44:** commands that wait for input (W44.D5); tables for `read` of SQLite rows; the
user editing the to-do list; security scans' own view; GitLab beyond words and CI.

## 6. Findings

**The probe (W44.0, Claude Haiku, omp 19.5.1).** Recorded in `test/fixtures/w44-tools.json`.

- `bash` details: `exitCode`, `access` (`read`, `write`, `run`), `wallTimeMs`, `timeoutSeconds`.
  A command that wrote files gave no `changes[]`, so the changed files under a shell row are
  read when omp sends them and were not seen. The cut output wasn't reached either: the text
  ends with `[exit code N]`.
- `eval` details: `cells[] {code, language, output, status, exitCode, durationMs}`.
- `web_search` details: `response {provider, answer, sources[{title, url, publishedDate}]}`.
- A named service: `details.service {name, state, ready, timedOut, pid}`.
- An extension can't import omp's packages (`@oh-my-pi/pi-coding-agent/...` fails to resolve),
  so `launch/services.ts` is out of reach. The bridge reaches services through the agent's own
  tools instead:
  - `read proc://` lists them (`details.proc.daemons[]`);
  - `read proc://<name>` gives the log;
  - `write proc://<name>/kill` stops one.
  - Restart is stop, wait until it is gone, then `bash` with its name and command again; its
    readiness check isn't known, so it isn't waited on.
- These calls ran through omp's approval gate, so pressing Stop asked "Write proc://web/kill?".
  The bridge now runs the tool inside the gate's wrapper (`ExtensionToolWrapper.tool`): the
  click is the approval. A tool's failed result is the op's error.
- The `lsp` status action works through the bridge. A session started with `--no-lsp` has no
  `lsp` tool, and Session › Language servers stays hidden.
- Not reached: an edit's diagnostics, `ttsr_triggered`, a usage limit. Their rows are built
  from omp's types and tested on recorded shapes.

**In the harness (gemma4, 12 December).**

- A failing shell call reads "exit 3" in red; opened, its command and output.
- Code reads with its purpose; opened, the code highlighted, then its output.
- A named service: "Started web · ready" on its row, "1 service running" by the composer, and
  the live line opens Session › Services with its log. Restart (new pid) and Stop work without
  asking. Services are per omp process, so each session lists its own.
- The header's switch hides finished tool calls in the session; Settings › Appearance › Tool
  calls offers Hidden.
- Not seen: web search sources, a debugger, a CI card, pull request cards, a stream rule, a
  fallback, a compaction's summary and Stop, a usage limit, language servers.
