# W10 — The git view — plan

Written 7 December 2026. Status: **done**, 8 December 2026 (§6). Decisions taken (§4, the defaults).
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space". Backlog:
`sidenotes/missing-features.md` §7.7 "Git view", "Commit", "Undo an edit", "Branch and status".

## 1. What it is for

omp changes files, and so does the person beside it. In ompi the only record is Session ›
Changes: the files this session's edit tools touched, each leading back to the message that
changed it. What the working tree looks like now, what a change is line by line, what is staged,
and committing any of it need a terminal, or `/git`, which answers "only works in the omp
terminal UI".

## 2. What omp gives a host (19.4.8: source read, and probed, §6)

**Nothing over RPC.** The protocol has no git command, event or field: `get_state` has no branch
and no folder. `/git` has only a terminal handler. The status line's branch and counts never
leave the terminal.

**Everything through the bridge.** omp's own git engine, the one `/git` runs on, loads in an
extension and works from there (probed):

| Need | Where it comes from |
|---|---|
| Branch; staged and unstaged files with their kind (modified, added, deleted, renamed, untracked, conflicted) and `+`/`−` counts | `GitModel` from `@oh-my-pi/pi-coding-agent/cli/git-tui/state`: `new GitModel(cwd)`, `refresh()`, `loadChangeStats()`, then `branch`, `staged`, `unstaged` |
| A file's diff | `repo.diffText({ files, cached? })` from `@oh-my-pi/pi-natives/vcs` (`requireGit(cwd)`): the unified diff as git prints it. `GitModel.streamContents` gives both sides whole, and marks binary, image, too-large and LFS files |
| Stage, unstage a file or everything | `GitModel.stage(files?)`, `unstage(files?)` |
| Stage, unstage, discard a hunk | `GitModel.applyPatch(patch, { cached?, reverse? })` with a one-hunk patch cut from that diff; applied in-process, no `git apply` |
| Discard a file | `GitModel.discard(files)`: restores tracked files, deletes untracked ones, skips conflicted ones |
| Commit, amend | `GitModel.commit(message, { amend })`. Hooks run (`pre-commit`, `commit-msg`…); `commit.gpgSign` is honoured |
| A written commit message | `generateGitCommit({ cwd, stageIfEmpty: false })` from `…/commit/conventional/service` → `{ type, scope, summary, body[] }`. Its own model: the `commit` role, then `smol`, then the chat roles; needs no session |
| Repository state beyond the list | `repo.operationKind()` (merge, rebase, cherry-pick… in progress), `statusSummary()`, `listBranches()`, `logOnelines(n)`, `worktrees()` |
| What this session changed, by line | omp's journal, `<session>/changes.jsonl`: `ChangeJournal.at(artifactsDir).read()` and `createDraft(…)` from `…/commit/selective/*`. Written by the edit tools and the shell's own redirections; what a formatter, a script or the user changed is "unrecorded" |

**Committing only omp's work** is `/commit [instructions]`, which does run over RPC: it builds a
draft of the lines this session's agents wrote and sends the model a turn that commits them with
`commit.commit(subject, body)` inside `eval`. It never stages, never pushes, leaves the user's
own changes in place, and the result is that tool call's text and details
(`{ sha, subject, paths, parent, amended? }`).

**Not there:** omp's `/git` has no push, pull, fetch, stash or branch switch, and shows no
ahead/behind. Staging by line needs a module that doesn't load from an extension
(`ui/apps/git/document`), so ompi would build those patches itself. omp has no undo for an edit
other than discarding in `/git`.

ompi today: Session › Changes; `/git` answers "terminal only"; `/commit` is sent as typed and
its result shows as a code-running row with raw arguments.

## 3. Design

By the rule, each thing on its level:

| What | Level | Where |
|---|---|---|
| omp committing | What the model does | A row in the conversation: "Committed *subject* · 3 files" |
| A commit that fails (a hook, a merge in progress) | Needs the user | Said where it was asked for: under the commit box, or the failed row |
| Files the latest turn changed | Live | The live line's "3 files changed", as now |
| The branch, the working tree, diffs, staging, the commit box | Reference | The Git view, opened when asked for |

### 3.1 The Git view, to read (W10.1)

A view in the side panel, wider than the lists (its width is kept, like every view's).

- One line: the branch, and "3 changed · 1 staged". It also says, when so: "detached at
  0cf4fdf", "no commits yet", "merging: resolve the conflicts, then commit", "a worktree of
  <folder>". In a folder that isn't a git repository, that is all it says.
- The whole repository is listed, also when the session's folder is inside it; paths are from
  the repository's top.
- **Staged** and **Changes**, each a list of files: the path, what happened to it when it isn't
  a plain edit ("new", "deleted", "renamed from …", "conflict"), and `+12 −3` (none for a new
  file, a binary one or a conflict). A file this session changed has a dot; its menu has **Show
  the change**, which goes to the message that made it (what Session › Changes does).
- A file opens its diff under the lists: old and new line numbers, added and removed lines
  coloured as in the conversation's edit rows. A picture shows both versions; a binary file says
  "binary, changed"; a diff over 900 KB says it is too large to show (a bridge reply can't pass
  1 MiB, §6). A conflict shows the file with its markers and no actions: resolve it in the editor
  or ask omp.
- The list and each file's diff are fetched apart, so a repository with many changes costs one
  list and one diff at a time.
- It is read again when it opens, when a tool call that can change files ends, when a turn ends,
  and when the window comes back to the front. No timer.

### 3.2 The Git view, to act (W10.2)

- **Stage** and **Unstage** on a file and on a hunk; **Stage all**, **Unstage all** on the lists.
- **Discard** on a file and on a hunk, which asks first and says what goes ("3 changed lines in
  app.vue", "delete notes.txt, which git doesn't track").
- The commit box: a summary line and a description; **Write a message** fills them from what is
  staged, with the model omp picks for commits; **Amend** is a switch that fills them from the
  last commit; **Commit** commits what is staged, or everything when nothing is.
- A refusal (a failing hook, a merge in progress, nothing to commit) shows under the box in
  omp's own words.

### 3.3 omp's own commits (W10.3)

- The conversation row for omp's commit reads "Committed *subject* · 3 files", and opens to the
  hash and the paths, instead of a code-running row. omp's `eval` result carries them
  (`statusEvents` with `op: 'commit'`, and a view `{ sha, subject, paths, parent }`, §6).
- `/commit`'s message to the model is a long "## Commit Request" text with the draft in it; its
  bubble shows "/commit" and the instructions typed, and opens to the rest.
- In the view, **Have omp commit its work…** sends `/commit` with what is typed as instructions:
  omp commits only the lines it and its subagents wrote, in this conversation.
- Session › Changes rows get **Show in Git** and **Discard this file's changes…**.

### 3.4 Ways in (W10.4)

The panel's view menu; `/git` typed in the composer; **Show in Git** on Session › Changes and on
an edit row's menu; the palette.

## 4. Decisions (defaults taken; say to change)

| # | Question | Default |
|---|---|---|
| W10.D1 | What runs git | omp's own engine, through the bridge: what `/git` uses, with its hooks, signing and written messages, and no new code in ompi's host. It needs the session's omp running and rests on omp internals, each probed at start so the view hides what a newer omp moved. The other way: ompi's host runs the `git` program itself, independent of omp, with the parsing, patching and messages written by ompi |
| W10.D2 | Where it shows | One view in the side panel, wide: the lists on top, the chosen file's diff under them. The other way: the lists in the narrow panel, a diff opening on the stage as an artifact does |
| W10.D3 | How fine staging goes | A file and a hunk. By line later: ompi would build those patches itself |
| W10.D4 | Push, pull, branch switch, stash | Not built; omp's own git view has none. Asking omp does them in the conversation |
| W10.D5 | Where the branch shows | In the Git view and in Session › This session. Not in the header: a branch is normal state. The other way: beside the project in the header |
| W10.D6 | How a diff looks | Plain, coloured by added and removed, as edit rows are; no syntax colouring, no side-by-side |
| W10.D7 | What the live line's "N files changed" opens | Session › Changes, as now (W12.D2); its rows lead on to the Git view |
| W10.D8 | Review, notes on lines, worktrees, pull requests, CI | Not in W10; they stay in the backlog |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W10.0 | The rest of the probe: (a) a repository with 500 changed files and a 5 MB diff: how long, and how much fits in one bridge reply; (b) renamed, deleted, binary, image and conflicted files, a merge in progress, a detached HEAD, no commits yet, a session in a subfolder, a linked worktree, a folder that isn't a repository; (c) a failing `pre-commit` hook: what comes back; (d) `/commit` end to end: the shapes of its `eval` rows; (e) a one-line patch built by hand through `applyPatch` | Done, §6 |
| W10.1 | The view to read: bridge ops for status and a file's diff; the lists, the diff, when it is read again; what a folder without git shows | Done, §6 |
| W10.2 | Acting: stage, unstage, discard (file and hunk), the commit box, Write a message, Amend | Done, §6 |
| W10.3 | omp's commits: the conversation row, Have omp commit its work…, Show in Git and Discard on Session › Changes | Done, §6 |
| W10.4 | The ways in; `/git` opens the view; backlog and docs | Done, §6 |

## 6. Findings

**Probe, 7 December 2026.** omp 19.4.8, `ollama/gemma4`, an omp folder of its own, a throwaway
extension, a repository with one commit and three changes (one unstaged file with two hunks, one
staged, one untracked).

- **Loads from an extension:** `@oh-my-pi/pi-natives/vcs`; `…/cli/git-tui/state` (`GitModel`),
  `…/cli/git-tui/model/diff-pane`, `…/cli/git-tui/ai-stage`; `…/commit/conventional/service`;
  `…/commit/selective/journal` and `draft`; `…/commit/git/diff`; `…/utils/git-diff-paths`.
  **Doesn't:** `…/ui/apps/git/document`, `…/worktree/git-managed`.
- **Status:** `refresh()` with `loadChangeStats()` took 52 ms: branch `main`, "modified a.txt +2
  −2", "untracked c.txt", staged "modified b.txt +1 −0". An untracked file has no counts.
- **Diff:** `diffText({ files: ['a.txt'] })` returned git's own unified diff, two hunks, in 1 ms.
- **A hunk:** the diff's header plus its first hunk through `applyPatch(…, { cached: true })`
  staged that hunk only (a.txt then showed +1 −1 on each side), 24 ms. omp's
  `stageHunks([{ path, kind: 'indices', indices: [1] }])` staged the remaining one.
- **Discard:** `discard` on the untracked file deleted it.
- **A written message:** `generateGitCommit` answered `{ type: 'style', summary: 'updated casing
  and add sample content to files', body: [] }` in 13 s with gemma, needing no session.
- **Commit:** `commit('probe: stage two hunks\n\n- from the bridge')` made the commit; the tree
  was clean after.
- **The journal** was empty (no agent had edited), and `createDraft(…).summary()` read "HEAD
  6c3b20467b on main · scope: / Selected: nothing".
- **`pi.exec('git', …)`** also runs git from an extension, should a call be missing.

**W10.0, the same day, same setup**, one omp process working on nine repositories made for it
(`GitModel` takes any folder, not only the session's):

- **(a) Size.** 500 changed files: the list in 37 ms, with counts in 202 ms; the whole diff,
  3.5 MB, in 42 ms. A bridge reply of 1,000,000 characters arrived; one of 5,000,000 never did
  (omp's frame limit is 1 MiB, `maxFrameBytes: 1048576`, and nothing reported the loss). So the
  list and each file's diff travel apart, and a diff near the limit isn't sent.
- **(b) States.**
  - A rename reads `renamed renamed.txt` with `origPath: rename-me.txt`; a deletion
    `deleted … +0 −1`.
  - A binary file and an image read `modified … +0 −0`; their content comes back as
    `binary` and `image` on both sides, and git's diff says "Binary files … differ".
  - A conflict reads `conflicted` with no counts and no diff from `diffText`; its content is the
    file with its markers. `operationKind()` said `merge`.
  - Detached HEAD: `branch: null`, `headSync: { kind: 'detached', commit }`.
  - No commits yet: `head: null`, branch `main`, the file `untracked`.
  - A session in a subfolder: the whole repository is listed (`inner/deep.txt`, `top.txt`), with
    `prefixOf` giving `inner/`.
  - A linked worktree: its own branch (`side`) and files, and `linkedWorktree()` names the main
    one.
  - Not a repository: `NotARepository`, "not a repository: /tmp/w10/plain".
- **(c) A failing `pre-commit` hook:** `commit` threw with the hook's own words, "lint failed:
  trailing spaces in a.txt", code `Cli`, and committed nothing.
- **(d) `/commit`, gemma:** after gemma wrote `notes.txt` and README.md had a line added by
  hand, `/commit` sent a "## Commit Request" message listing `✓ notes.txt +1 [Main]` and
  README.md as unrecorded. gemma ran one `eval` cell, `d = await commit.draft()`, `take`, `commit
  ("Feature: Add initial notes file")`; the result's details hold `statusEvents` (`op:
  'commit'`, one per call) and a view `{ sha, subject, paths: ['notes.txt'], parent }`. The
  commit held notes.txt only; README.md stayed changed.
- **(e) One line:** a patch with one of three changed lines in a hunk, built by hand, staged
  exactly that line through `applyPatch(…, { cached: true })`; applying it again was refused,
  `PatchFailed`. So staging by line is possible later with ompi's own patch.

**W10.1, done the same day.** Bridge 12, capability `git`: `git.status` (`GitModel` with its
counts; branch, head, detached, the operation in progress, the main checkout of a worktree;
`{ repo: false }` outside a repository) and `git.diff` (git's diff for one file; an untracked
file as all added; a picture's two versions from the index, the last commit or the disk, 300 KB
each at most; `binary`; a conflict as the file with its markers; `tooLarge` past 900 KB). The
Git view (`side/GitPanel.vue`, `GitDiff.vue`; 440 px to start): the branch and counts, where the
repository stands, Staged and Changes with each file's note and counts, a dot on files this
session changed (their menu has Show the change), and the chosen file's diff with old and new
line numbers, at most 2,000 lines. Read again on opening, at a turn's end, when the session's
changes move, on the window's focus, and with its refresh button. `utils/omp/git.ts` parses the
diff (unit-tested, with where the repository stands); the contract test makes the session's
folder a repository and checks both ops. e2e, gemma4, the harness's folder made a repository
(a changed file, a staged rename, a changed picture), gemma writing `src/hello.js`: the view
listed `src/new.js` "renamed from src/old.js" under Staged, `img/logo.png`, `src/math.js +2 −1`
and `src/hello.js` "new" with the dot under Changes; math.js's diff had its lines numbered on
both sides and coloured; the picture showed before and after; hello.js read as one added line; a
file changed outside ompi appeared after the refresh button; dark mode read the same.

**W10.2, done the same day.** Bridge 13: `git.stage` and `git.unstage` (files, or everything),
`git.discard` (unstaged changes only; an untracked file is deleted; staged changes stay until
they are unstaged, so one click never loses both), `git.apply` (one hunk's patch, cut in `utils/omp/git.ts`
`hunkPatch` from the file's diff, to the index, the working tree, or reversed), `git.commit`
(what is staged, everything when nothing is and it isn't an amend; hooks run, their words come
back as the error) and `git.message` (`generateGitCommit`, staging everything when nothing is,
as `/git` does); `git.status` has the last commit's message for Amend. Commit and Write a
message wait up to 3 minutes, past the bridge's 30 s. A rename's or an untracked file's diff
goes by the whole file: neither has a hunk that applies on its own. The view: the commit box
above the lists (Summary, Description, Amend, Write a message, Commit / Commit all / Amend,
⌘↩ in the description), Stage all and Unstage all on the lists, Stage / Unstage / Throw away on
a row while pointed at and in its menu, and on each hunk; throwing away asks first ("Throw away 2
changed lines in long.txt?", "Delete scratch.txt?"). The contract test goes on in its repository:
commit what is staged, stage and unstage one hunk of two, throw the other away, delete an
untracked file, stage a file and amend, commit everything, and "nothing to commit". e2e, gemma4,
a repository with a two-hunk change, a staged rename and an untracked file: staging the first
hunk put long.txt in both lists; throwing away the second asked, then put line 18 back; Write a
message filled "refactor: renamed module and update content" with two lines in 12 s; a failing
`pre-commit` hook's "lint failed: long.txt has a typo" showed under the box and nothing was
committed; without it, Commit committed both files and the box emptied, the button read Commit
all; Amend filled the last message, and amending with scratch.txt staged put it in that commit.

**W10.3, done 8 December 2026.** Correction to (d): the `statusEvents` hold only a line per
call (`{ op: 'commit', detail: 'commit.commit("…")' }`), and `{ sha, subject, paths, parent }`
is what the call returns to the cell, shown only when the model prints it. What every commit
leaves is the line `commit()` logs into the cell's output: `[main 67ede9ab81] subject`, maybe
`amended …`, then `2 path(s): a, b` (omp's `commit/selective/prelude-definition.ts`). The row
(`utils/omp/tools.ts` `commitRow`, unit-tested): an `eval` call whose code drafts and commits
reads "Committing *subject*", then "Committed *subject* · 2 files" opening to the short hash,
branch and paths ("Made 2 commits · 3 files" for several, "Amended the last commit:" for an
amend), or "Couldn't commit" with the error; its menu has Open Git and Copy hash; code that
commits nothing after all stays "Ran code". `/commit`'s message (`utils/omp/slash.ts`
`typedCommand`) shows as typed, "/commit subject "Add later"", with What omp was sent opening
to the rest; Edit and resend starts from the typed command, and the queued-message line shows
it the same way. The Git view's Have omp commit its work… (when a file this conversation
changed is listed) sends `/commit` with the instructions typed. Session › Changes rows have
Show in Git (the view opens on that file's diff) and Throw away this file's changes… (git's
unstaged change to it, after asking; "Nothing to throw away" when it is committed or staged).
**Bug found and fixed:** every bridge op is a `/ompi` prompt with its own `prompt_result`, which
cleared the pending bubble of the prompt the user had just sent: the Git view reads the
repository as a turn starts, so `/commit`'s bubble went until the turn ended. The reducer now
counts bridge replies and lets each one's result pass (`session-state.ts` `bridgeResults`,
tested). e2e, gemma4, the harness's folder a repository with the user's own change to
notes.md: gemma wrote hello.txt and bye.txt; Have omp commit its work… with "use the subject
"Add greetings"" showed the bubble at once, "Committing Add greetings" awaiting approval, then
"Committed Add greetings · 2 files"; git had exactly those two files in that commit, notes.md
still changed, and the view listed only notes.md. A denied commit read "Couldn't commit".
Show in Git opened hello.txt's diff; Throw away asked, then put hello.txt back to its committed
text; on a committed file it said there was nothing to throw away. Not fixed, seen on the way:
after reloading the page during a turn, the composer kept "Steer the current turn" as its
placeholder once idle (fixed in W15.3).

**W10.4, done the same day.** `/git` opens the view (ompi handles it even where omp's list names
it; it is in the composer's suggestions); the palette's This session has "Show the repository
(Git)"; an edit or write row's menu has Show in Git for each file it changed (none on a failed
one); Session › This session has a Branch line ("main · 1 changed", "clean", "detached at …")
that opens the view, as W10.D5 has it. Show in Git on a file git has no change to says so: "notes.txt
has no change git sees: it is committed, or as it was." Backlog §7.7 rows updated. e2e, gemma4,
the harness's folder a repository: `/git` switched the panel to Git; gemma edited notes.txt and
the Branch line read "main · 1 changed" and opened Git; the edit row's Show in Git opened
notes.txt's diff, the failed edit row before it had no such item; after committing it outside
ompi, the same item showed the note; the palette's item, found by "repository", opened Git.

**Also found, not for W10:** `/wt` and `/move` change the session's folder, and `get_state` has
no folder field: a host learns of it only from the `session-move` entry and the session file's
new place. ompi's tab keeps the old folder. In the backlog under "Worktrees".

## 7. Not in this item

`/review` and its findings; `/annotate`; worktrees and their cleanup; pull requests, issues and
CI; `/green`; push, pull, fetch, stash and switching branches; staging by line; syntax colouring
in diffs; Jujutsu workspaces (omp's git engine refuses them).
