# Running jobs and the to-do list — plan

Written 7 December 2026. Status: done, P0–P3 (§6–§9). Direction: interface first, commands second
(`AGENTS.md`). Today both are only reachable by typing `/jobs` or `/todo`, whose answers show as
plain text above the composer.

## 1. What was asked

1. **"omp shows me what jobs are running"** (`sidenotes/ui-ux/screenshots/11-omp-running-jobs.png`):
   while omp waits, a tile per job with its name, time and latest line; above its composer, the
   running job beside "16 done".
2. **The to-do list** (`sidenotes/missing-features.md` §7.1): omp's TUI keeps the agent's list in
   view, with what's done and what's in progress.

## 2. What omp gives a host

Read from omp's source at 19.4.8 (`/tmp/omp-src`, `packages/coding-agent/src`), then tried on the
installed omp, now 19.4.8 (§6). What the probe changed is marked "P0".

| Need | Where it comes from | Live? |
|---|---|---|
| To-do list | `get_state` → `todoPhases: { name, tasks: { content, status, details?, notes? }[] }[]`, status `pending`, `in_progress`, `completed` or `abandoned` (`rpc-types.ts:247`) | Each `todo` tool call's result carries `details.phases`, the whole list after the change (`tools/details/todo.ts`, `TodoToolDetails`) |
| Changing the list | `set_todos { phases }` replaces it and records it on the branch (`rpc-types.ts:92`) | Answers with the new list |
| Jobs | **No job list in RPC.** `get_state.hasPendingAsyncWork` is a yes/no, and `agent_end` carries `awaitingAsyncWork: true` (with `isTerminal: false`) when a turn ends with jobs still running. The extension API has `ctx.getAsyncJobSnapshot()` → `{ running, recent, delivery }`, each `{ id, type, status, label, intent?, command?, caption?, startTime, endTime?, completionPercent?, agentId?, ownerId }` (`agent-session-types.ts:92`) | No event for extensions. **P0:** a backgrounded `bash` call keeps sending `tool_execution_update` frames after its `tool_execution_end`, with `details.async { state, jobId, type }` and the output so far as its text, until it completes or is cancelled |
| Stopping a job | `ctx.cancelAsyncJob(id)`, as `/jobs kill <id>` (since 19.3.0). **P0:** returns `true`; the job moves to `recent` as `cancelled` | — |
| A job's latest output line | **P0:** for `bash` jobs, the last line of those `tool_execution_update` texts. Other job types: not in the extension API | Live, per update |

ompi today: `SessionState` (`utils/omp/schema.ts`) parses neither `todoPhases` nor
`hasPendingAsyncWork`; omp's `setWidget` lines show raw, in mono, above the composer
(`SessionTab.vue`); subagents already have the Agents list and the "N of M agents running" strip.

## 3. Design

### 3.1 To-dos

- **State:** `todoPhases` from `get_state` on attach and refresh; after that, each `todo` tool
  result's `details.phases` replaces it. A turn replayed from the transcript takes the last one.
- **Above the composer**, beside the agents strip: the task in progress and "3 of 8 done". It
  opens the list.
- **In the side panel's overview**, a "To-do" section: phases, each task with its state (a ring
  while in progress, a check when done, struck through when abandoned), its details on hover.
- **The `todo` tool row** in the transcript says what changed ("Done: run the tests") instead of
  the raw result.

### 3.2 Jobs

- **The bridge** (`src-tauri/resources/ompi-bridge.ts`) gains `jobs` (the snapshot) and
  `jobs.cancel { id }`. It pushes the snapshot as `ompi-jobs:` whenever it changes: it polls once
  a second while any job runs, and starts polling after a tool call ends or a turn ends.
  `hello` reports whether `getAsyncJobSnapshot` exists, so an omp without it shows nothing.
  <!-- ponytail: 1 s poll in the bridge, since omp has no job event for extensions; an event if omp adds one -->
- **A `bash` job's output** comes from its own `tool_execution_update` frames (keyed by `jobId`),
  not the bridge: they arrive live and need no poll.
- **Above the composer**, the agents strip becomes the work strip: "2 jobs running · 16 done",
  the one in front with its intent (or label), how long it has run, and for `bash` its last line.
- **In the side panel**, a "Jobs" section: running jobs with a timer, `completionPercent` for
  subagent jobs, the caption when omp gives one, and Stop; then recent jobs with how they ended and
  how long they took. A subagent job opens its agent in the Agents list instead of repeating it.
- **While omp waits on jobs** (the `job` tool's `wait`), its row in the transcript names the jobs
  and shows which have finished, as omp's tiles do.

## 4. Decisions (defaults taken; say to change)

| # | Question | Default |
|---|---|---|
| D1 | Where jobs and to-dos live | Strip above the composer + sections in the side panel's overview |
| D2 | Can the user edit the to-do list (`set_todos`)? | Not in this plan: read-only first |
| D3 | A job's latest output line, as omp's tiles show | `bash` jobs: yes, from their update frames (P0). Other job types: caption and intent only |
| D4 | Raw `setWidget` lines above the composer | Unchanged: omp sends no `todo` widget over RPC (P0) |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| P0 | Probe the installed omp: `todoPhases` in `get_state`, `details.phases` on a `todo` result, `ctx.getAsyncJobSnapshot()` from the bridge with an async bash running | Frames saved to `test/recordings/` |
| P1 | To-dos: schema, state, strip, side-panel section, `todo` row | Unit tests for the state; e2e screenshot |
| P2 | Jobs: bridge `jobs`, `jobs.cancel`, push; state; strip; side-panel section; Stop | Bridge contract test; e2e with a `sleep 20` async bash |
| P3 | The `wait` row naming its jobs | Unit test on a recorded `wait` |

## 6. P0 findings (7 December 2026, omp 19.4.8, `ollama/gemma4:latest`)

- **To-dos:** `set_todos` answered with the list; `get_state.todoPhases` returned it. Each `todo`
  result's `details` is `{ op, phases, storage: 'session', completedTasks? }`. omp also sends a
  `todo_reminder` frame (`{ todos, attempt, maxAttempts }`) when a turn ends with tasks open.
  No `todo` widget is sent over RPC, so D4 has nothing to hide.
- **Jobs:** with `sleep 60` running in the background, the probe extension's
  `ctx.getAsyncJobSnapshot()` listed it under `running` (`id: 'sleep'`, `type: 'bash'`, `label`
  and `command` the command line, `startTime`; no `intent`, since the model passed none);
  `ctx.cancelAsyncJob('sleep')` returned `true` and it moved to `recent` as `cancelled` with an
  `endTime`. omp then ended the run (`agent_end`, `isTerminal: true`) and settled.
- **Recording:** `test/recordings/omp-19.4.8-jobs-todos.jsonl` (`todo` init and done, then a
  backgrounded `sleep 5` through to completion). It replays with the existing recordings.

## 7. P1 done (7 December 2026)

- **State:** `SessionCore.todos` (`utils/omp/session-state.ts`), from `get_state.todoPhases` and
  each successful `todo` result's `details.phases`; parsing and the summary in `utils/omp/todos.ts`.
  A failed `todo` call, and an omp whose `get_state` has no list, leave it as it was.
- **Above the composer:** "1 of 3 done · Draft the outline · Show" while tasks are open; agents at
  work take the line instead. Show opens the side panel's overview.
- **Side panel:** "To-do · 1 of 3 done" at the top of the overview, by phase (`side/TodoList.vue`).
- **Transcript:** the `todo` row reads "Planned 3 tasks", "Finished Read the brief", "Dropped 2
  tasks" (`todoRow` in `utils/omp/tools.ts`).
- **Checked:** unit tests on the recording and on `get_state`; in the e2e harness with
  `gemma4`, the strip, the section and the rows showed as above, and came back after a reload.
- **Left as is:** the task in a row's sentence is set in the mono face, like a path or command.

## 8. P2 done (7 December 2026)

- **Bridge** (version 7): `hello` reports `jobs`; ops `jobs` (the snapshot, for a page that just
  attached) and `jobs.cancel { id }`. It reads `ctx.getAsyncJobSnapshot()` once a second after a
  tool call or a run ends, sends `ompi-jobs:` only when the snapshot changed, and stops once
  nothing runs and a read brings nothing new (a stopped job's end time arrives a second later).
- **State:** `SessionCore.jobs` and `jobLines` (`utils/omp/jobs.ts`). Subagent (`task`) jobs are
  left out: Agents shows them. A command's line skips omp's own notes (`[took 5.08s]`). When the
  process ends, its running jobs go.
- **Above the composer:** "1 job running · step 9 of 30 · 16s · Show"; agents first, then jobs,
  then the to-do list. A job the model named shows its name before the line.
- **Side panel:** "Jobs · 1 running" at the top of the overview: each running job with its time,
  last line and Stop; then the ones that ended, with how and how long (`side/JobsList.vue`).
- **Checked:** reducer tests (pushes, `task` filtered, garbled push ignored, exit, the recording's
  last line); the contract test against omp 19.4.8 (8 pass, `jobs` and a failed `jobs.cancel`); in
  the e2e harness, a 30-step job counted up live, survived a page reload, and Stop ended it as
  "Stopped" with its 21 s.

## 9. P3 done (7 December 2026)

- **The `wait` row** (`waitRow` in `utils/omp/tools.ts`) reads its details' `jobs`, which omp
  refreshes every half second while it waits: "Waiting on 2 of 3 jobs · 1 done", "agents" when
  every job is a subagent. Under it, while it waits, a tile per job: status, name, time
  (`ToolCard.vue`); once done the tiles fold with the rest. Before its first update the row says
  only "Waiting" (it was "Waiting for the agents", wrong for jobs and messages).
- **omp's wait can return early**, before any job ended (seen in the harness: "Uneventful result
  elided" at 7 s). Done, the row names the jobs that finished and counts the rest: "Waited for
  sleep 20 …", "Waited for a and b · still running", "Waited for a · 1 still running".
- **Checked:** unit tests on the sentences and the parsed jobs; in the e2e harness, two background
  `sleep`s and a `wait` showed "Waiting on 2 of 2 jobs" with both tiles counting, then the two
  waits omp made read as above after a reload. No recording was saved: the unit test's details
  are copied from omp's `JobSnapshot` and the harness run.
