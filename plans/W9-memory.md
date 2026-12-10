# W9 — Memory — plan

Written 7 December 2026. Status: done (W9.0–W9.4, §6). Direction: interface first, commands
second (`AGENTS.md`), and its rule "What earns space". Backlog:
`sidenotes/missing-features.md` §7.5 "Memory", §5 "Tools without wording" (`recall`, `retain`,
`reflect`, `memory_edit`, `learn`).

## 1. What it is for

omp can remember across sessions: what you told it, what it decided to keep, what past sessions
were about. In ompi none of that can be seen or reached. Memory is off unless someone edits a raw
config key; when it is on, the model's memory calls show as a wrench and raw arguments; and there
is no way to look at what omp holds about a project, correct it, or wipe it, short of typed
`/memory` commands that answer in Markdown.

## 2. What omp gives a host (19.4.8: source read, and probed, §6)

**Off by default, everywhere.** `memory.backend` defaults to `off`; this machine has never set it.
For a host over RPC omp holds it at `off` only while no config sets it: once `config.yml` has
`memory.backend`, ompi's sessions run it too (probed).

**Four kinds, one at a time:**

| `memory.backend` | What it keeps | Where | What the model gets | What a host can do |
|---|---|---|---|---|
| `mnemopi` | What the model or the user saves; finished turns, every 4 user turns (`autoRetain`, on); facts a background model call pulls out of them (the `memory` model role). At most 1,000 not yet summarised per project: older ones are deleted, as are any older than 24 hours; at a session's start, those older than 12 hours are summarised and kept (§6) | SQLite, one file per project: `<agent>/memories/mnemopi/banks/<folder>-<hash>/mnemopi.db` | `recall`, `retain`, `reflect`, `memory_edit`; memories recalled into a session's first turn | Counts, search, save, change or forget one memory, read the file |
| `sharpshooter` | Decisions the user had to repeat or correct: a small model reads every prompt, and every 5 minutes merges what it found into three files | `<agent>/memories/sharpshooter/<folder>-<hash>/architecture.md`, `product.md`, `style.md` | The three files in the system prompt; no tools | Line counts, the waiting queue, a text search, read the files |
| `local` | Summaries of earlier sessions (idle 12 h or more), written by a model when a session starts; lessons from `learn` | `<agent>/memories/--<path>--/memory_summary.md`, `MEMORY.md`, `learned.md` | The summary in the system prompt; `learn` only with `autolearn.enabled` | Save a lesson, read the files |
| `hindsight` | Whole transcripts, sent to a Hindsight server | The server (`hindsight.apiUrl`, by default `localhost:8888`) | `recall`, `retain`, `reflect`; "mental models" | Nothing structured; its mental-model commands refuse outside the terminal |

**How a host reaches it:**

| Need | Where it comes from |
|---|---|
| Whether memory runs, and how much it holds | The extension context: `ctx.memory.status()` → `{ backend, active, writable, searchable, scope, retainBank, recallBanks, workingCount, episodicCount, tripleCount, lastMemory, database }` |
| Search, save | `ctx.memory.search(query, { limit })` (50 at most) → `{ items: [{ id, content, source, timestamp, score }] }`; `ctx.memory.save({ content, context })` → `{ stored, ids }` |
| Change or forget one memory (mnemopi) | The session's `getMnemopiSessionState().editScopedMemory(op, id, { content, importance })`, `op` = `update`, `forget`, `invalidate` → `{ status, bank, store }`; `getScopedMemory(id)` reads one whole |
| A list of everything | Not offered. The project's SQLite file read from outside, read-only, while omp runs: `working_memory` (`id`, `content`, `source`, `importance`, `memory_type`, `veracity`, `valid_until`, `timestamp`, and the session id in `metadata_json`), `episodic_memory`, `facts` |
| Stats, a health check, what the model is told, clear | `/memory stats`, `diagnose`, `view`, `clear`, `sync` as a prompt; each answers a `command_output` in Markdown. `clear` removes this project's memory only |
| Turning it on or off, and its options | No RPC command. From the bridge, omp's setting objects, found by id in `@oh-my-pi/pi-coding-agent/config/registry`'s `all()` (every backend's options are there): `.set(session.settings, value)` applies to the running session at once and writes `config.yml`; `.override(…)` applies to this session only. Or `omp config set`, which new sessions read |
| What shows in a session | Tool calls: `recall { query }`, `retain { items: [{ content, context?, scope? }] }` (details `{ count }`), `reflect { query }`, `memory_edit { op, id, … }` (details `{ status, bank, store }`), `learn`. A `memory_recall` entry in the session file, written at the first prompt before the user's message: `{ query, text, memories: [{ id, text }] }`; no event carries it, so a host reads it with `get_entries`. `notice` events when embeddings or recall fail. Nothing for work in the background, nor for a download or a missing model |

Limits found: edits need a running omp in that project's folder. Nothing tells a host that
memory is quietly doing nothing (sharpshooter without a model) or waiting (the download).

**Two things a person should know before turning it on** (mnemopi):

- It keeps your turns. After one prompt the probe's file held that prompt word for word.
- It calls models by itself: one to pull facts out of what is kept, and for recall by meaning it
  downloads about 440 MB the first time (an embedding runtime and `bge-base-en-v1.5`), during
  which the first recall waits, saying nothing (§6).

ompi today: the memory tools have no wording; `notice` events already show; `memory.backend` is
one of 690 raw keys; the `memory` model role is in Settings › Models.

## 3. Design

By the rule, each thing on its level:

| What | Level | Where |
|---|---|---|
| The model recalling, saving, changing or forgetting a memory | What the model does | A row in the conversation, in words |
| Memories omp put into a session's first turn | What the model was given | One quiet row at the start of the session, closed |
| Memory failing (recall skipped, embeddings refused, a backend that didn't start) | Needs the user | The notice in the conversation, as now |
| What omp remembers about this project; counts; health; the switches | Reference | The Memory view and Settings › Memory, opened when asked for |
| Memory being on | Normal | Not shown anywhere by itself |

### 3.1 In the conversation (W9.1)

Works for any backend, however it was turned on.

- `recall` reads "Recalled 3 memories about *deploy days*" and opens to the memories;
  `retain` reads "Remembered: *This project ships on Fridays*" (and "+2 more"); `reflect`,
  "Thought back over *…*"; `memory_edit`, "Changed", "Forgot" or "Retired a memory"; `learn`,
  "Learned: *…*".
- A session that began with recalled memories gets one row above its first message, "Started
  with 3 memories", which opens to them. Each gets **Forget** with W9.3's bridge ops: a kept turn
  that got something wrong comes back in the next session as a memory (§6).
- Each of these gets **Open Memory**, which opens the view below (W9.4).

### 3.2 Settings › Memory (W9.2)

Memory is omp's, for every project, so the switch lives in Settings.

- **Off** or **On**. On means mnemopi, kept on this Mac. Beside it, in sentences: what is kept
  (what you and omp save, and your finished turns), where (a file per project in omp's folder),
  and which model reads your turns to pull facts out (the memory role, with a link to Models).
- Under On: **Recall at the start of a session**, **Keep finished turns**, **Across projects**
  (this project only; this project and what is marked global; everything together), **Recall by
  meaning** (says it downloads about 440 MB the first time).
- Turning on recall by meaning starts the download at once, through the bridge, with a line
  "Getting recall by meaning ready… 210 of 440 MB" (the size of omp's cache folder, watched),
  so no session's first turn sits waiting for it. Offline it says recall works by keywords.
- **Other ways to remember**: sharpshooter, local and hindsight, each with one line on what it
  keeps and what it sends where; hindsight asks for its address and token. Each says which
  model it uses, and says so plainly when it has none (sharpshooter with only local models:
  omp's own report is "Model: unavailable", and it keeps nothing), with a model picker.
- It says once that omp in the terminal uses the same setting.
- Every switch reaches open sessions at once, through the bridge; the model gets or loses its
  memory tools without a restart.

### 3.3 The Memory view (W9.3)

A view in the side panel, like Session and Artifacts, for the project the session is in.

- One line: "14 remembered · this project".
- **Search**, which asks omp (its own recall, so results are ranked as the model would see them).
- The list, newest first, in three groups: **Saved** (what you or omp chose to keep), **From
  sessions** (kept turns, one row per session and day, opening to the text), **Older,
  summarised** (`episodic_memory`).
- A memory opens to its whole text, when it was kept and from which session (a link that opens
  it), with **Edit** and **Forget**. Facts omp derived are marked as such and aren't editable;
  they go when their source goes. A summarised one can be retired, not edited.
- **Remember something…** adds one.
- The view's menu: **Stats**, **Check** (omp's own reports), **Tidy up now**, **Clear this
  project's memory…**, which confirms with the count.
- sharpshooter and local: their files as documents, read-only, with Clear. hindsight: where it
  is kept and whether it answers. Off: one line and **Turn on in Settings**.

### 3.4 Ways in (W9.4)

The panel's view menu; **Open Memory** on the rows of §3.1; `/memory` typed in the composer opens
the view instead of printing Markdown; Settings › Memory has **Open this project's memory** when
a session is open.

## 4. Decisions (defaults taken; say to change)

| # | Question | Default |
|---|---|---|
| W9.D1 | Who gets memory when it is turned on in ompi | omp itself (its `config.yml`), so the terminal remembers too and shares the same memories. The other way: ompi's sessions only, kept in ompi's settings and applied to each session as it starts |
| W9.D2 | What "On" means | mnemopi: the only kind where a memory can be listed, changed and forgotten. The other three stay selectable under "Other ways to remember" |
| W9.D3 | How far the other three go | sharpshooter and local: their files shown, and Clear. hindsight: status only; its mental models aren't built |
| W9.D4 | Where the list comes from | The project's SQLite file, read-only, from Rust (`rusqlite` is already a dependency). The other way: search only, through omp, 50 at most and nothing without a query |
| W9.D5 | Where memories are edited | In a session's panel, through that session. A project with no session open isn't browsable. The other way: a helper omp per project, as Accounts has |
| W9.D6 | What is on when memory is first turned on | omp's defaults: recall at the start, keep finished turns, this project only, recall by meaning (a download). The other way: start without the download, by keywords |
| W9.D7 | A sign that memory is on | None. The "Started with 3 memories" row is the sign, when there is something to show |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W9.0 | The rest of the probe: (a) recall by meaning: the download, offline; (b) a second session in a project that has memories; (c) options changed in a running session; (d) the SQLite file read from Rust while omp writes 1,000 rows; (e) sharpshooter and local turned on once each | Done, §6 |
| W9.1 | Wording and icons for `recall`, `retain`, `reflect`, `memory_edit`, `learn`; the "Started with N memories" row from `memory_recall` | Done, §6 |
| W9.2 | Settings › Memory; bridge ops for status and for turning memory on and off in a running session | Done, §6 |
| W9.3 | The Memory view: list (Rust reader), search, open, add, edit, forget, clear; the read-only forms for the other kinds | Done, §6 |
| W9.4 | The ways in; `/memory` opens the view; backlog and docs | Done, §6 |

## 6. Findings

**Probe, 7 December 2026.** omp 19.4.8, `ollama/gemma4`, an omp folder of its own (and
`PI_CONFIG_DIR` pointed elsewhere, so its caches didn't touch `~/.omp`), a throwaway extension,
`mnemopi.noEmbeddings` on unless said.

- **Off:** `ctx.memory` exists; `status()` answers `active: false`, "Memory backend is off."; no
  memory tools; `/memory stats` answers "Memory backend is off — there is nothing to show."
- **Turned on in a running session** with `cfgMemoryBackend.set(session.settings, 'mnemopi')`:
  active at once, the session gained `retain`, `recall`, `reflect`, `memory_edit`, and
  `config.yml` got `memory.backend: mnemopi`.
- **A new process** with that config: memory runs, though the first `status()` said "not
  initialised for this session" and it was active 274 ms later. The view has to ask again.
- **Save, search:** `save` returned an id; `search('teal')` found it. gemma then pulled a fact out
  of it in the background ("teal buttons over orange"), which search returns as its own row with
  source `facts`.
- **Edit:** `update` → `updated`, `forget` → `deleted`; the derived fact went with it.
- **The commands:** `stats` and `diagnose` answer tables in Markdown, `view` the text the model
  is given, `clear` "Memory cleared." (counts back to 0, this project's file only); `queue` says
  it isn't available for mnemopi; `mm list` refuses outside the terminal. `diagnose` also lists
  18 "missing tables" in the shared bank, which is an empty file when memory is per project.
- **A real turn:** asked to remember a sentence, gemma called `retain` five times, four refused
  for wrong argument names, the fifth stored it (details `{ count: 1 }`). The session file got a
  `memory_recall` entry. Afterwards the bank also held the turn itself, prompt included, as an
  "episode".
- **Read from outside:** a second process opened the bank read-only while omp ran and listed
  `working_memory` and `facts`.
- **Not importable from an extension:** `@oh-my-pi/pi-coding-agent/mnemopi/settings`. Not
  needed: `config/registry`'s `all()` holds every setting by id.

**W9.0, the same day, same setup.**

- **(a) Recall by meaning.** Off the network (`--offline`): no download, recall by keywords,
  nothing said. On it: saving didn't wait (5 ms); the first search did, 20.8 s, while omp
  fetched a 234 MB runtime and a 210 MB model into `~/.omp/cache/fastembed-runtime` and
  `fastembed`. No notice, no progress, nothing on stderr. Afterwards search found "where is
  staging hosted" → "the staging database lives in Frankfurt".
- **(b) A second session in the same project.** Nothing before the first prompt; at the first
  prompt omp wrote `memory_recall` ahead of the user's message, holding the saved memory and the
  previous session's kept turn, whose answer was wrong ("No information."). The event stream
  carried nothing of it. The model answered "Friday". A session in another folder recalled
  nothing.
- **(c) Options in a running session.** `mnemopi.scoping` set to `global` through `all()`: the
  session moved to the shared bank in 20 ms, and back. `set` writes `config.yml` (a value equal
  to the default is left out); `override` stays in the session.
- **(d) Reading from Rust.** A read-only `rusqlite` connection opened anew every 50 ms while omp
  saved 1,000 memories (434 ms): 450 reads, worst 3 ms, no errors. Fine after omp exited too,
  and on a copy with no `-wal`/`-shm` in a read-only folder.
- **(d) The 1,000 cap.** Those 1,000 saves deleted every older memory in the bank, the saved
  "deploy day" one and its fact included: omp keeps at most 1,000 not yet summarised, and deletes
  those older than 24 hours when it writes. A session's start summarises the ones older than 12
  hours, which keeps them. Unlikely in use (turns are kept every 4 prompts), but the view must
  read `episodic_memory` too, and nothing warns before a deletion.
- **(e) sharpshooter.** With only Ollama models, its model is "unavailable" (`/memory
  diagnose`): it kept nothing, and `/memory sync` still answered "Memory consolidation ran."
  With `sharpshooter.model` set to gemma, a third correction ("For the third time: … only two
  spaces …") became one queued `constraint`, and `sync` wrote `style.md`: "Indentation must use
  two spaces; tabs are forbidden."
- **(e) local.** With `memories.minRolloutIdleHours` at 0 (it is 12 h), a session's start wrote,
  in 30 s: `memory_summary.md`, `MEMORY.md`, `raw_memories.md`, one
  `rollout_summaries/<session>-two_space_indent.md`, and a skill,
  `skills/two-space-indentation-rule/SKILL.md`. `/memory view` showed the summary.
- **Nothing raised a notice** in any of these runs.

Not tried: hindsight (needs a server).

**W9.1, done the same day.** `utils/omp/tools.ts` gives the five tools their sentences (unit
test for each), and a `memory_recall` entry with memories becomes an event row that opens to
them (`transcript.ts`, `MessageItem.vue`; unit test, and none for an empty one). e2e, gemma4, the
harness's omp folder with mnemopi on (keywords, no fact model): a turn read "Remembered Deploys
happen on Fridays."; a new session asked the deploy day, showed "Started with 1 memory", opened
to "Deploys happen on Fridays.", and answered "Fridays". The row appears once the turn's entries
load, not while it streams. Found on the way: a sent message's `[x]` was escaped to `\[x\]` for
its bubble, which W13.5's maths read as a formula; bubbles now escape brackets as entities, and a
`\[` or `\(` after a backslash is no longer maths.

**W9.2, done the same day.** Settings › Memory (`MemorySection.vue`): the switch, what is kept
with a link to Models, recall at the start, keep finished turns, across projects, recall by
meaning, and "Other ways to remember" (Memories, Decisions, Session summaries, Hindsight server),
with sharpshooter's model and hindsight's address and token. Each change is stored with `omp
config set`, then applied to every running session with the bridge's `memory.apply` (bridge 11:
`memory.status`, `memory.apply`, `memory.warm`; capability `memory`), which overrides the setting
in that process; omp restarts its memory to match. Recall by meaning's download runs through
`memory.warm` (one search, not awaited) while Rust's `dir_bytes` measures omp's two cache folders,
which `memory.status` names. Contract test: status, applying `off`, an unknown setting refused.
e2e, gemma4, with `PI_CONFIG_DIR` pointed away from `~/.omp`:

- turning on recall by meaning in Settings showed "Getting recall by meaning ready… 227 of about
  440 MB" rising each second to "Ready." in 12 s;
- a session started with memory off, memory turned on in Settings, then in that session gemma
  called `retain` ("Remembered The staging database lives in Frankfurt.") with no restart. Asked
  with the tool's argument shape spelled out, it had first tried `retain` through `eval` twice;
- Decisions showed its model, "Uses ollama/gemma4:latest" (the "unavailable" wording wasn't seen:
  this omp folder resolves a model);
- the switch off wrote `memory.backend: off`.

Two things learned: with memory on, a session's first turn does the download itself, silently,
if Settings didn't start it first; and the e2e page forwards host commands by name
(`utils/e2e/ipc.ts`), so a new one needs adding there.

**W9.3, done the same day.** The Memory view (`side/MemoryPanel.vue`, `MemoryItem.vue`), in the
panel's view menu. mnemopi: "N remembered · this project", search through omp's recall, Remember
something…, and Saved, From sessions (grouped by session, the session a link) and Older,
summarised; a memory opens to Edit and Forget, a summary to Retire. Its menu has Stats and Check
(omp's reports, headings flattened to fit), Tidy up now, and Clear this project's memory… with
the count. local and sharpshooter show their files as Markdown; hindsight its status; off a line
and Turn on in Settings. The "Started with N memories" row gives each memory Forget. Kept turns,
which omp stores framed as `[role: user] … [user:end]`, read as "You: …" and "omp: …"
(`utils/omp/memory.ts`). The list comes from Rust (`memory.rs`, `memory_list`, unit-tested on a
fixture file): kept memories not yet summarised, and the summaries, newest first, leaving out
retired ones. Changes go through new bridge ops: `memory.search`, `save`, `update`, `forget`
(retire when omp won't delete), `run` (`stats`, `diagnose`, `sync`, `clear`) and `files`; the
contract test calls them with memory off. e2e, gemma4, the harness's omp folder: four prompts
kept one turn; Remember something… added "The staging database lives in Frankfurt.", Edit made
it Berlin, search "Berlin" found it, Forget removed it; Stats showed omp's table; the next
session's "Started with 1 memory" row forgot the kept turn (struck through; the view then read
"0 remembered"); two added memories went with Clear after "omp forgets all 2 memories about this
project"; the local kind's summary showed as a document; off showed Turn on in Settings.

Not done: facts omp derived aren't listed (search shows them, marked); the list reads only the
project's own file, so with "every project together" scoping it lists the shared one; a mounted
view refreshes after a turn, not on a change in Settings.

**W9.4, done the same day.** The Memory view opens from the panel's view menu; from a memory
tool's row (Open Memory under its output, and in its right-click menu); from "Started with N
memories" (Open Memory under the list); from `/memory` typed in the composer, which ompi now
handles instead of sending; and from Settings › Memory's "Open this project's memory", which
goes to the session shown last. e2e, gemma4, the harness's omp folder: each way opened the view;
`/memory` left no message in the conversation.

## 7. Not in this item

Hindsight's mental models; moving memories between machines (export, import); the `autolearn`
settings and the skills `learn` can write; browsing every project's memory from Settings;
subagents' use of memory.
