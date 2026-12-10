# W23 — Conversations without a project — plan

Written 9 December 2026. Status: done 9 December 2026; the decisions as proposed (§4), the
user's word given.
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space". The
user put it on the roadmap on 9 December 2026: "conversations without a project: ask-and-ditch
sessions tied to no folder, with a warning about them", with three things to plan: where omp
runs them, what they can't do, and what the warning says.

## 1. What it is for

Every session in ompi belongs to a folder. To ask something that has nothing to do with any
project (a concept, a draft, a quick calculation) the user picks a project anyway. The question
then sits in that project's list, omp reads that project's instructions and files for it, and
whatever omp writes lands in that project's folder.

A conversation without a project starts from nothing: no folder of the user's, no project
instructions, nothing to clean out of a repository afterwards. It is asked and, usually, thrown
away.

## 2. What omp gives a host

Read in omp 19.4.9's source and help on 9 December 2026; nothing run yet (W23.0).

| Question | What omp does | Where |
|---|---|---|
| Can a session have no folder? | No. A session always has a working folder, and its file is stored under a name made from that folder | `session/session-paths.ts` `sessionDirForCwd` |
| What omp's own terminal does for "nowhere" | Started in the home folder, it moves itself to `~/tmp`, `/tmp` or the system's temp folder, unless `--allow-home` or `--cwd` is given | `cli/startup-cwd.ts` |
| A session nothing is saved of | `--no-session`: kept in memory only, gone with the process | `omp --help` |
| A session with no tools | `--no-tools` allows only the built-in tools named in `--tools`, and loads no extensions; it can't be combined with `--extension`, which is how ompi's bridge loads | `docs/cli-reference.md` |
| A session whose folder is gone | In a terminal omp asks to move it to the current folder. Over RPC it never asks and keeps the session where it was. ompi starts omp inside the session's folder (`current_dir`), which fails when the folder is missing | `main.ts` `keepSessionInPlace`; `src-tauri/src/host.rs` |
| Moving a session to a folder | `/move <folder>` over RPC; ompi already offers it (W16, `useMoveSession.toFolder`) | W16 |
| Memory | `memory.backend`, off by default, and off for RPC hosts unless they turn it on; it can be set for one session through a `--config` overlay or the bridge (W9) | `memory-backend/settings.ts` |

Two consequences:

- **"No folder" has to be a folder ompi makes**, empty, and kept for as long as the conversation
  is.
- **`--no-session` doesn't fit ompi.** ompi stops a session's process after ten idle minutes
  and starts it again from its file when the user comes back. A conversation with no file would
  be lost the first time that happened.

## 3. Design

| What | Level | Where |
|---|---|---|
| Starting a conversation without a project | Reference, asked for | Home's project picker ("No project"), the sidebar's New session menu, the palette, a key |
| What "no project" means for this conversation | Needs the user, once | The conversation's empty state, before the first message |
| That this conversation has no project | Reference | Where the project's name is in the header: "No project", which opens what that means and what can be done about it |
| omp about to write a file or run a command there | Needs the user | The approval, as in any session; these start on "Ask first" |
| The conversations without a project | Reference | A "No project" group in the sidebar, shown only while there are any; Home's recent conversations |

### 3.1 Where omp runs them

Each conversation gets an empty folder of its own under ompi's data folder
(`…/no-project/<id>/`), made when the conversation starts. omp runs there like anywhere else,
and saves the session in its own store as usual. Deleting the conversation deletes its session
and that folder.

To ompi the folders under `no-project/` are one place, "No project": they aren't projects, don't
show in Settings › Projects or among Home's project cards, and their sessions group together.

### 3.2 What they can and can't do

| | In a project | Without one |
|---|---|---|
| The model, thinking, plan mode, modes | Yes | Yes |
| Skills, rules, MCP servers and plugins of the user's own | Yes | Yes |
| The project's instructions (`AGENTS.md`), skills, rules, MCP servers | Yes | None: there is no project |
| Seeing the project's files, `@` to mention one | Yes | The folder is empty; a file is attached, or a folder added (below) |
| Tools: reading, writing, running commands, the web, the browser | Yes | Yes, anywhere the access allows; it is not a sandbox |
| Access when it starts | The project's (Edits allowed by default) | Ask first |
| Artifacts | Yes | Yes; they live with the session |
| Git view, worktrees, review | Yes | "This folder isn't in a git repository" |
| Memory | As set | Off: nothing recalled into it, nothing kept from it (W23.D5) |
| Staying around | Until deleted | Until deleted; Delete all… on the group (W23.D3) |

Two ways out, both from the header's "No project":

- **Move to a project…**: omp's `/move` to a project's folder. From then on it is that project's
  session; its own folder goes if omp left nothing in it.
- **Give it a folder…**: adds a folder omp may work in (omp's `/add-dir`), without moving the
  conversation.

### 3.3 The warning

Said once, in the conversation's empty state, and again whenever "No project" in the header is
opened. Proposed words:

> omp starts in an empty folder of its own. It doesn't know your projects'
> files or instructions unless you attach a file or give it a folder. It can still read, write
> and run commands on this computer, so it asks first. Nothing from here is remembered in other
> conversations. Delete it when you are done, or move it to a project to keep working on it.

It is not a dialog before each one (that would be in the way of a quick question) and not a
line that stays by the composer (a warning that never goes stops being read).

### 3.4 Ditching

- A conversation's Delete (as for any session) also removes its folder. If omp wrote files
  there, the question says how many.
- The sidebar's "No project" group has **Delete all…**.
- A conversation moved to a project is no longer in the group.

## 4. Decisions (taken as proposed, 9 December 2026)

| # | Question | Proposed |
|---|---|---|
| W23.D1 | Where omp runs them | A new empty folder for each, under ompi's data folder. The other ways: one folder for all (files of different conversations mix, and one can't be thrown away alone), or the system's temp folder (the system empties it under a conversation that is still listed) |
| W23.D2 | Saved or not | Saved like any session, and thrown away by deleting. The other way: omp's `--no-session`, truly nothing kept, which loses the conversation when its idle process is stopped (§2) |
| W23.D3 | When they go | When the user deletes them: one, or all at once. The other way: by themselves some days after their last use, said in the warning |
| W23.D4 | What omp may do there | Everything it may do in a project, starting on "Ask first", since no folder says where its work belongs. The other ways: "Edits allowed" as in projects; or no tools at all, a plain chat, if W23.0 finds a way to do that with the bridge loaded |
| W23.D5 | Memory | Off in these conversations, both ways. The other way: as the user has it set, so a quick question can draw on what omp remembers, and adds to it |
| W23.D6 | The warning | Once, in the empty state, and behind "No project" in the header. The other ways: a dialog before each; a line that stays by the composer |
| W23.D7 | Keeping one | Move to a project… (omp's `/move`). The other way: nothing; copy what matters out by hand |
| W23.D8 | What they are called | "No project". The other way: a name of their own ("Scratch", "Quick questions") |
| W23.D9 | A key | ⌘⇧N, beside ⌘N for a new session in this project; listed in Settings › Shortcuts |
| W23.D10 | Their own model and access defaults | None: ompi's default model, "Ask first". The other way: a "No project" row in Settings › Projects |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W23.0 | Probe: (a) omp over RPC, with the bridge, in an empty folder outside any repository: that it starts, what its prompt tells the model about the folder, what the Loaded view lists; (b) how its sessions show in ompi's session list (their folder), so grouping by the folder's place works; (c) `/move` from such a folder to a project: where the session file and its artifacts end up, what is left behind; (d) a session whose folder was deleted: what ompi and omp do; (e) `memory.backend: off` for one session through an overlay, with memory on elsewhere; (f) `--tools` with the bridge loaded, for D4's other way; (g) the title omp gives a first question | Findings in §6; D2, D4 and D5 confirmed or changed |
| W23.1 | Rust: make and remove a conversation's folder, and say where they live. Workspaces: "No project" as one place (its sessions grouped, kept out of projects). Starting one from Home, the sidebar, the palette and ⌘⇧N, on "Ask first" with memory off | Rust tests (the folder made, removed with its session, never outside its root); unit tests (which sessions are "No project"); e2e: start one from Home, ask, see it in the group and not among projects |
| W23.2 | The empty state's warning; "No project" in the header with Move to a project… and Give it a folder…; Delete with the files counted, Delete all… | e2e: the warning shows before the first message and from the header; a file omp writes lands in the conversation's folder; move to a project and it lists there, its folder gone; delete removes session and folder |
| W23.3 | Settings › Shortcuts; README, the backlog | Docs read against the app |

## 6. Findings

Probed and checked in the test harness on 9 December 2026, omp 19.4.9.

- **An empty folder works as is.** omp starts there over RPC with the bridge, outside any
  repository; the Git view says the folder isn't in one.
- **omp records the folder without macOS's `/private`.** ompi gave omp `/private/var/…` and the
  session says `/var/…`. So ompi keeps the folders' root as the app data path names it, not
  resolved, and rebuilt from its parts (a `$TMPDIR` ending in `/` gave `T//…`, which never
  matched). The real app data folder has no link in it.
- **A deleted folder is made again.** A session whose folder went resumes: the host makes the
  folder before omp starts in it.
- **Memory goes off through an overlay.** `{"memory":{"backend":"off"}}` in a `--config` file
  of its own, given only to these sessions. [Not observed: omp's memory staying empty
  afterwards; the harness has memory off anyway.]
- **`/add-dir` is kept with the session.** omp writes `additionalDirectories` into the
  session's header line, so the added folder is there again on resume. `/dirs` lists both.
- **`/move` works from one.** The session moves into the project's store folder and lists
  there; the access stays as it was ("Ask first") until changed. The empty folder left behind
  is removed at the next start, with any other empty one (a conversation never sent a
  message).
- **Not probed:** `--tools` with the bridge (D4's other way, not taken).

**Not in W23:** a sandbox (omp without access to the rest of the computer); conversations that
leave no trace at all (D2); deleting by themselves (D3); defaults of their own in Settings
(D10); sharing a conversation; Home's recent list showing them (it lists projects' only).
