# W16 — Worktrees, and moving a session — plan

Written 8 December 2026. Status: **done**, 8 December 2026 (§6). Decisions taken (§4, the
defaults).
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space". Backlog:
`sidenotes/missing-features.md` §7.4 "Worktrees", "Move a session".

## 1. What it is for

Two sessions in one checkout change the same files. A git worktree gives a session a copy of the
repository on a branch of its own. omp makes one with `/wt` and moves the session into it, and
`/move` takes a session to any folder. Both can be typed in ompi today, both work, and after
either ompi is wrong about where the session is: the tab, the sidebar and every path ompi builds
still point at the folder it left (found in W10, `plans/W10-git.md` §6).

So W16 is a fix first, then the actions, then a list.

## 2. What omp gives a host (19.4.8: source read; to be probed, §6)

**`/wt [branch]` and `/move <path>` run over RPC** (`slash-commands/builtin-lifecycle.ts`).

| | `/wt [branch]` | `/move <path>` |
|---|---|---|
| Does | Makes a branch at the current commit (`wt/<date-time>` when none is named), a worktree for it in `~/.omp/wt/<branch>-<hash>`, and moves the session there | Moves the session to an existing folder |
| Uncommitted changes | Come along (the worktree starts as a copy, so ignored files such as `node_modules` and `.env` come too, `worktree.clone`). They stay in the checkout it left unless `worktree.cleanSource` is on | Untouched |
| A running turn | Stopped first | Stopped first |
| Refuses | A folder that isn't a repository, a repository with no commit, a branch that exists | A path that isn't a folder; a session another omp holds |
| Says | "Moved to worktree … on branch … (…, uncommitted changes carried over)", then warnings | "Moved to …" |

**What a host is told.** Only the command's text (`command_output`), a `session_info_update`
and a `config_update`. No frame carries the folder, and `get_state` has no folder field. What
changes:

- the session file moves to the new folder's place in omp's store, under the same name;
  `get_state.sessionFile` has the new path, and the file's header keeps the old one in
  `previousSessionFiles`;
- a `custom_message` entry `session-move` with `details: { fromCwd, cwd }` is added, shown to
  the model as "This session's working directory moved from … to …";
- the bridge's `sessionManager.getCwd()` is the new folder (the Git view already reads it).

**For a list and cleanup:**

| Need | Where it comes from |
|---|---|
| A repository's worktrees | `requireGit(cwd).worktrees()` → `[{ path, head?, branch?, detached }]`; `linkedWorktree()` → `{ root, primaryRoot }` (the Git view's "A worktree of …" uses it). Both in the `vcs` binding the bridge already loads |
| Removing one | `worktreeRemove(path, force)`, `worktreePrune()` in the same binding |
| Whether one has uncommitted changes, or was moved | `inspectSessionWorktree()` in `session/session-worktree`; whether it loads from an extension is not tried (`worktree/git-managed` did not, W10.0) |
| All of omp's worktrees, any repository | `omp worktree list --json` → `[{ path, kind, parentRepo?, branch?, orphanReason? }]`; `omp worktree clear [--all] [-n] --json` |

**Settings:** `worktree.onStart` (off, ask, create: "fresh interactive sessions" start in a
worktree), `worktree.onExit` (keep, ask, remove, force), `worktree.cleanSource`,
`worktree.clone`, `worktree.base`. Only the terminal reads the first two (§6): under RPC they do
nothing.

**Not there:** nothing merges a session's worktree branch back; that is git, or asking omp.
Task isolation (`task.isolation.*`) and PR checkouts make worktrees of their own kinds in the
same folder.

ompi today: a tab keeps the folder it was opened with (`SessionTarget.cwd`) for good. Every
folder that has sessions is a project in the sidebar, so a moved session would show under a new
project named after the worktree's folder. ompi reads `custom_message` entries only as agent
mail.

## 3. Design

By the rule, each thing on its level:

| What | Level | Where |
|---|---|---|
| The session moved | What happened in the conversation | A row: "Moved to a worktree on branch `wt/…`", "Moved to `~/code/other`" |
| A move that fails | Needs the user | In the conversation at once, in omp's words |
| Which folder and branch this session is in | Reference | Session › This session; the Git view; a branch mark on its row in the sidebar |
| The repository's worktrees, and removing them | Reference | A folded section of the Git view |

### 3.1 Following a move (W16.1)

- The session's folder is asked of omp when the session starts and whenever a `session-move`
  message arrives, and everything that used the tab's first folder uses it: paths in Changes,
  This session's Branch line, Reveal, attached files, the project in the header, a new session
  "in this project", the restart of its process.
- The row in the conversation, drawn from the `session-move` entry, so it is there after a
  reload. omp's "Moved to …" text under the command says the same and goes; its refusals stay.
- The tab is saved as soon as its file's path changes: omp deletes the old file, and a tab
  saved with it opens as a new, empty session. Opening a saved file that is gone looks the
  session up by its id (in the file's name) before starting a new one.
- The sidebar lists a session that is in a worktree under the project of the main checkout, with
  a branch mark, not as a project of its own. ompi keeps the link the first time it sees it, so
  the session stays there after the worktree is removed.
- Session › This session gets a Folder line beside Branch when the session isn't in the
  project's own folder.

### 3.2 Moving (W16.2)

- **Move to a new worktree…** on the session (its menu, the palette, and `/wt` typed with
  nothing after it). It asks for the branch name, filled in as omp would, and says what will
  happen: where the copy goes, that uncommitted changes come along and whether they stay here,
  and that a running turn is stopped. Then it sends `/wt <branch>`.
- **Move to another folder…** beside it (`/move` typed with nothing after it): a folder dialog,
  then `/move <path>`.
- `/wt name` and `/move path` typed in full are sent as typed.

### 3.3 The repository's worktrees (W16.3)

- In the Git view, folded: each worktree's branch, its folder, the sessions in it, and whether
  it has uncommitted changes. From the `vcs` binding's `worktrees()`, not `omp worktree list`,
  which calls a `/wt` worktree a "pr-checkout" (§6), so no kind is shown.
- On a row: **Open a session there**, Reveal, **Remove…**, which asks first and says what goes
  (the folder, and its uncommitted changes when it has any; the branch and its commits stay).
  ompi refuses while one of its sessions runs there: git removes a clean worktree under a
  running session without a word (§6).

## 4. Decisions (defaults taken 8 December 2026)

| # | Question | Default |
|---|---|---|
| W16.D1 | How ompi learns the folder | From omp itself, through the bridge, at start and when the session file's path changes; the saved `session-move` entry draws the row. The other way: ompi works it out from the session file's place in omp's store |
| W16.D2 | Where a worktree's sessions list | Under the main checkout's project, with a branch mark. The other way: a project of its own, as would happen today |
| W16.D3 | Where "in a worktree" shows for the open session | Session › This session, the Git view, and the sidebar mark. Not the header, as with the branch (W10.D5). The other way: the branch beside the title in the header |
| W16.D4 | Starting a session in a worktree | Not built: start one, then move it. The other way: a "in a new worktree" choice on New session |
| W16.D5 | `/move` | In W16: it breaks ompi the same way and is fixed by the same change |
| W16.D6 | Where the list is | A folded section of the Git view, for this repository. The other way: Settings, for every repository, from `omp worktree list` |
| W16.D7 | Merging a worktree's branch back | Not built; the row names the branch, and asking omp does it (as W10.D4) |
| W16.D8 | Task isolation, PR checkouts, ovnfs checkouts | Not in W16: listed as git lists them, no kind and no actions of their own |
| W16.D9 | The `worktree.*` settings | Stay raw keys; W16 only reads `worktree.cleanSource` (from `omp config list --json`, as Settings does) to word its question |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W16.0 | Probe, in a repository made for it: (a) `/wt` and `/move` end to end: the frames in order, the new session file, the `session-move` entry as ompi parses it now, what the tab, header and sidebar show; (b) closing and reopening a moved session, and a restart of its process; (c) the refusals: no repository, no commit, an existing branch, a turn running; (d) what loads from the bridge: `worktrees()`, `worktreeRemove`, `session/session-worktree`; what `omp worktree list --json` calls a `/wt` worktree; (e) removing one with uncommitted changes, and one a session runs in; what happens to its branch; (f) whether `worktree.onStart` and `onExit` act under RPC | Done, §6 |
| W16.1 | Following a move: the session's folder, the row, the saved tab, the sidebar's grouping, the Folder line | Done, §6 |
| W16.2 | Move to a new worktree…, Move to another folder…, and the bare commands | Done, §6 |
| W16.3 | The Git view's Worktrees section: list, open a session there, remove | Done, §6 |
| W16.4 | Backlog and docs (the palette's items came with W16.2) | Done, §6 |

## 6. Findings

**W16.0, done 8 December 2026,** with omp 19.4.9 (updated from 19.4.8 since the plan), a
throwaway extension beside the bridge, and omp spawned as ompi spawns it (`--mode rpc-ui`, the
default session store, `--resume` on a file).

**(a) `/wt` and `/move` end to end.** Both answer the prompt with `prompt_result`
(`agentInvoked: false`), then: `session_info_update` (the same session id), the `session-move`
message as `message_start`/`message_end` (`role: custom`, its text for the model), the
`command_output` ("Moved to worktree /Users/…/.omp/wt/w16-probe-e267f3a on branch w16-probe
(cloned via apfs, uncommitted changes carried over)." or "Moved to /private/var/…"), then
`config_update` and `available_commands_update`. Afterwards `get_state.sessionFile` is the new
path and the bridge's `sessionManager.getCwd()` the new folder. In the file the entry is
`custom_message`, `customType: session-move`, `display: true`, `details: { fromCwd, cwd }`;
ompi parses it as `other` today, so nothing shows after a reload. The file moves to the new
folder's place in omp's store under the same name; **the old file is deleted**; the `session`
header (line 2, after a `title` line) has the new `cwd` and every earlier path in
`previousSessionFiles`. Worktrees go to `<omp's config folder>/wt/<branch>-<hash>`. The checkout
left keeps its uncommitted changes (`worktree.cleanSource` off).

In ompi today (e2e, the workspace made a repository, `/wt w16-e2e` after one reply): the
command's output shows under its bubble; the header still says "workspace"; This session says
"Branch main · clean", from the tab's first folder, which is wrong; the Git view is right
("w16-e2e", "A worktree of workspace", `notes.md` changed), as it asks the bridge; the session
is gone from the sidebar, under no project. After a page reload: "Untitled session", the `/wt`
bubble and its output gone (slash commands aren't saved), no row for the move.

**(b) Reopening.** `--resume <file>` opens the session in its own folder (the header's `cwd`),
whatever folder the process starts in, so a restart needs only the right file. `--resume
<id prefix>` finds a moved session from any folder. The risk is the tab: ompi saves a tab's
file only when tabs change, not when the file's path does (`useTabs.persist`, read, not run),
and the host starts a new session when the saved file is missing (`host.rs`). A session nothing
was saved in yet (no reply) has no file at either place after a move.

**(c) Refusals,** all as `command_output`, no error flag, the session untouched: "Worktree
creation failed: Not inside a git repository: …", "… Cannot create a worktree: … has no
commits.", "… Branch 'taken' already exists; pick another name.", "Directory does not exist:
…", "Usage: /move <path>". **A turn running** is stopped (its `prompt_result` reads
`aborted`), then the move goes ahead.

**(d) What loads.** `requireGit(cwd)` from `@oh-my-pi/pi-natives/vcs` has `worktrees()`,
`worktreeAdd`, `worktreeRemove`, `worktreePrune`, `worktreeToGit` and `linkedWorktree()`.
`worktrees()` → `[{ path, head, branch: 'refs/heads/…', detached }]`, the main checkout first;
from a worktree, `linkedWorktree()` → `{ root, primaryRoot }`. `session/session-worktree` loads,
but `inspectSessionWorktree` takes omp's own record of a worktree the terminal made, not a
path: not needed, `git status` of the folder says whether it has changes. `omp worktree list
--json` lists a `/wt` worktree as `kind: "pr-checkout"` (it calls every linked worktree in that
folder so), with `parentRepo` and `branch`.

**(e) Removing.** `worktreeRemove(path, false)` on a worktree with changes returns `false` and
removes nothing; with `force`, `true`, the folder and its changes gone. The branch stays either
way. A clean worktree a session runs in is removed without force, and omp doesn't notice: the
session goes on in a folder that is gone.

**(f) Settings under RPC.** `worktree.onStart` and `worktree.onExit` are read only by
`modes/interactive-mode.ts`; RPC never acts on them. The bridge can't read settings from the
session object (nothing there); `omp config list --json` has them.

Design corrected above: §2 (the settings), §3.1 (the folder on `session-move`, the success text
replaced by the row, saving the tab on a new file and finding a moved one by id, the Branch
line), §3.3 (`worktrees()` and no kind, refusing removal under a running session), W16.D8, D9.

**W16.1, done the same day.** The session's folder is the newest `session-move` entry's `cwd`
(`useSession`: `target` is reactive, so everything reading `target.cwd` follows); a
`custom` message outside a turn syncs the entries, as no `turn_end` comes. The row reads "Moved
to a worktree on w16-e2e" when the folder is a known worktree, else "Moved to ~/…"; omp's
"Moved to …" text is dropped, its refusals stay. The tab is saved when its file or folder
changes. A saved file that is gone opens where omp moved it: the same name in another of the
store's folders (`sessions::moved`; by name, not by id as §3.1 said, since the name is kept).
The session index reads each session's folder's `.git`: a worktree's names
`<checkout>/.git/worktrees/<name>`, so its sessions list under the checkout's project with a
branch mark ("In a worktree on …"), and the header, Home's cards and the project menu count
them there. ompi keeps each link in `workspaces.json` once seen. This session gains a Folder line
outside the project's own folder, and its Branch line reloads on a move. The e2e host lists a
worktree of its workspace too.

Checks: Rust test (a worktree's checkout and branch; a moved file found), unit tests (the row;
the move's frames: a sync, omp's report dropped, a refusal kept), contract test (`/move` to a
repository: the bridge's `git.status` has its root and branch; the entry parses). e2e, the
workspace made a repository, `/wt w16-e2e` after one reply: header "workspace", the row, This
session "Branch w16-e2e · 1 changed" and the Folder line; after stopping and restarting the
harness the tab came back on the moved session, listed under workspace with the mark; a file
the model then wrote went to the worktree, and Changes listed it. Not checked: Reveal (Finder
can't be driven), and the fallback from a stale file in the app (the Rust test covers it).
Seen, not changed: the typed `/wt` bubble stays under the row until a reload, as every slash
command's does.

**W16.2, done the same day.** **Move to a new worktree…** and **Move to another folder…** are in
the palette's This session group and on an open session's row in the sidebar (a closed session's
row doesn't have them: it would have to open first), and `/wt` or `/move` typed bare (their
aliases `/worktree` and `/cd` too) open them; with an argument they go to omp as typed
(`useMoveSession`, `slash.ts` `MOVES`). The worktree question fills in omp's own default branch
(`wt/<date>-<time>`) and says that omp copies the project to a new worktree in its own folder
(not the exact path: omp's folder follows its config root), how many uncommitted changes go
along and whether they stay here (`worktree.cleanSource`, from `omp config list`), and that a
running turn is stopped. Outside a repository ompi says so instead of asking. The folder one is
the folder dialog. Fixed on the way, found by this e2e:

- After a live move the session's file path stayed the old one (omp's `config_update`, which
  refreshed it, comes before the move): the tab's title fell back to "Untitled session" and the
  row's menu didn't know the session was open. The `session-move` message now also refreshes the
  state, outside a turn only.
- A tab's title read the tab's first file, not the session's current one.
- The session watcher reported files under the path the OS resolves (`/private/var/…`), the list
  under the store's own (`/var/…`): where they differ (the e2e store, a symlinked home), a moved
  session showed twice. Reports are now put back under the store's own path (`watch.rs`, its live
  test checks it).

e2e, the workspace a repository: `/wt` typed bare opened the question ("Its uncommitted change
goes along and stays here too.", `wt/20261208-103746` filled in), `w16-e2e` moved it; the palette's
item with `w16-e2e` again showed omp's refusal ("Worktree creation failed: Branch 'w16-e2e'
already exists; pick another name."); the sidebar row's Move to another folder… (the harness's
picker answers with the workspace) moved it back; `/move` typed bare did the same from a third
worktree. Each time one row, the mark only in a worktree, the title kept. Not checked: the
answer outside a repository, and `worktree.cleanSource` on.

**W16.3, done the same day.** Bridge VERSION 15: `git.worktrees` (the `vcs` binding's list, the
main checkout first, each with its branch and how many files it has changed, from its own
status; `null` when its folder can't be read) and `git.worktreeRemove` (never the main checkout
nor the session's own; paths compared resolved, since git names the main checkout as opened,
`/var/…`, and a session may sit under `/private/var/…`). Two binding findings: it removes a
worktree whose only changes are new files without `force`, so the bridge counts changes itself
and refuses unless forced; and it can leave git's record of a removed one, which the list then
kept, so the bridge prunes after removing. The Git view has a folded **Worktrees** section when
there is more than the main checkout: each one's branch, "main checkout" or "this session", how
many files it changed, its folder and how many sessions list there; on hover and in its menu
**Open a session there** (a new session in that folder, under this project), Reveal, Copy path
and **Remove…** (`removeWorktreeQuestion`: "Its folder … goes, and with it its uncommitted change,
which can't be brought back. The branch extra and its commits stay."). ompi refuses while one of
its tabs has a session there.

Checks: unit test (the question), contract test (a worktree with a new file listed with 1
change; the main checkout refused; removal refused without force, done with it; the list back to
the main checkout; the branch kept). e2e, the workspace a repository with a worktree `extra`
made by git: the section listed main ("this session") and extra ("1 changed"); Open a session
there opened one in extra (This session: "Branch extra · 1 changed", the Folder line); Remove…
while it was open said "A session is open in that worktree"; after closing it, the question
above, then Remove: the folder gone, git's list down to main, the section gone, the branch
`extra` kept. Seen: a worktree git's own CLI made names its checkout resolved
(`/private/var/…`), so in the e2e workspace (under `/var/…`) its sessions didn't group under
the project and the header named the worktree's folder; worktrees `/wt` makes, and any under a
path without a symlink, aren't affected. Not changed.

**W16.4, done the same day.** Backlog §7.4's "Move a session" and "Worktrees" rows say what is
built and what is left (`omp mv`; moving a closed session; `worktree.onStart`/`onExit`, which act
only in omp's terminal; clearing across repositories; merging a branch back); its command list
names the bare `/wt` and `/move`. W16 moved to Done in `ROADMAP.md`.

**Not in W16:** more folders in a live session (`/add-dir`); a session whose folder is gone;
moving a project with its sessions (`omp mv`); task isolation's switch and results; push, pull
and merge.
