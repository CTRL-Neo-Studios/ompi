# W16 — Worktrees, and moving a session — plan

Written 8 December 2026. Status: decisions taken (§4, the defaults); W16.0 probe next.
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
`worktree.clone`, `worktree.base`. Whether the first two do anything under RPC is not checked.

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

- The session's folder is asked of omp when the session starts and whenever its file's path
  changes, and everything that used the tab's first folder uses it: paths in Changes and the Git
  view, Reveal, attached files, the project in the header, a new session "in this project", the
  restart of its process.
- The row in the conversation, drawn from the `session-move` entry, so it is there after a
  reload.
- The tab is saved with the new file and folder.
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
  it has uncommitted changes.
- On a row: **Open a session there**, Reveal, **Remove…**, which asks first and says what goes
  (the folder, and its uncommitted changes when it has any; the branch and its commits stay). It
  refuses while a session runs there.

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
| W16.D8 | Task isolation, PR checkouts, ovnfs checkouts | Not in W16: listed with their kind if git lists them, no actions of their own |
| W16.D9 | The `worktree.*` settings | Stay raw keys; W16 only reads `worktree.cleanSource` to word its question |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W16.0 | Probe, in a repository made for it: (a) `/wt` and `/move` end to end: the frames in order, the new session file, the `session-move` entry as ompi parses it now, what the tab, header and sidebar show; (b) closing and reopening a moved session, and a restart of its process; (c) the refusals: no repository, no commit, an existing branch, a turn running; (d) what loads from the bridge: `worktrees()`, `worktreeRemove`, `session/session-worktree`; what `omp worktree list --json` calls a `/wt` worktree; (e) removing one with uncommitted changes, and one a session runs in; what happens to its branch; (f) whether `worktree.onStart` and `onExit` act under RPC | Findings in §6; the design corrected |
| W16.1 | Following a move: the session's folder, the row, the saved tab, the sidebar's grouping, the Folder line | Unit tests for the row and the grouping; contract test: `/move`, then the bridge's folder and the Git view's root; e2e: `/wt`, then Changes, Git, Reveal and the sidebar agree, also after a reload |
| W16.2 | Move to a new worktree…, Move to another folder…, and the bare commands | e2e: each, and a refusal shown |
| W16.3 | The Git view's Worktrees section: list, open a session there, remove | Contract test in a throwaway repository: list, remove; e2e the same |
| W16.4 | The palette; backlog and docs | e2e: each way in |

## 6. Findings

None yet: W16.0 fills this.

**Not in W16:** more folders in a live session (`/add-dir`); a session whose folder is gone;
moving a project with its sessions (`omp mv`); task isolation's switch and results; push, pull
and merge.
