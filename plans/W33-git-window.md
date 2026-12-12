# W33 — Git and GitHub, as a JetBrains Git window has them — plan

Written 11 December 2026. Status: built the same day (W33.0–W33.5, §6), not yet seen in the
built app (§6.4); decisions agreed as proposed (§4). The layout was drawn again that day (§3.2),
after the user saw the first one.
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space".
Asked for by the user on 11 December, with a picture of a JetBrains IDE's Git tool window (Local
and Remote branches beside the log): a fuller Git and GitHub integration, with branches (make,
switch, merge, delete), fetch, pull and push, the log with its branches and filters, and pull
requests (list, open, review, merge). Backlog: `sidenotes/missing-features.md` §7.7 "Branch and
status", "Pull requests and issues", "GitHub and GitLab".

## 1. What it is for

ompi's Git view shows the working tree, stages and commits it, and has omp review it (W10, W16,
W17). Everything after a commit needs a terminal or a request to omp: which branch this is and
which others there are, what is on the remote, sending and getting commits, what was committed
before, and the pull request the work goes into. When W33 is done, a person does those in
ompi, by pointing: the work that comes after a change is written.

## 2. What there is

### 2.1 In ompi

- The Git view (`GitPanel.vue`, the right sidebar's Git, 440 wide to start with and kept as the
  user leaves it): the branch and where it stands ("merging: resolve the conflicts, then
  commit"), the commit box, Staged and Changes, a file's diff under the lists with stage,
  unstage and discard by file and by hunk, the repository's worktrees, Review….
- It is read through the bridge with omp's own git engine (`ompi-bridge.ts`, `git.status`,
  `git.diff`, `git.stage`, `git.commit`…; W10.D1), so it needs the session's omp running.
- W10.D4 left push, pull, branch switch and stash out: "Asking omp does them in the
  conversation." W10.D8 left pull requests and CI in the backlog.
- omp's own `github` tool calls show as a wrench with their raw name and arguments.

### 2.2 In omp (source read at 19.4.8; the installed omp is 19.5.1; not run through the bridge)

- **The engine has part of it.** The repository object the Git view already uses
  (`@oh-my-pi/pi-natives/vcs`, `requireGit`) has `listBranches`, `checkout`, `createBranch`,
  `checkoutNewBranch`, `deleteBranch`, `push({ remote, refspec, forceWithLease })`,
  `fetch(remote, source, target)`, `stashPush`, `stashTryPop`, `cherryPick`, `reset`,
  `revListRange`, `mergeBase`, `logOnelines`, `commitDetails`, `remoteList`, `remoteUrl`.
- **It has no** merge, pull, rebase, revert or rename; no log with parents, references and
  filters; no list of branches with their upstream and how far ahead or behind they are.
  `listBranches` gives names alone, `fetch` takes one reference.
- **The `git` program gives the rest**, and the bridge can run it: it is omp's own process
  (Bun), and W10's probe ran git from an extension. omp runs `gh` with an environment that
  never asks (`FORGE_NON_INTERACTIVE_ENV`: `GIT_TERMINAL_PROMPT=0`, `GIT_ASKPASS`, `SSH_ASKPASS`
  refusing, `GIT_EDITOR=true`), a deadline of five minutes and output capped at 8 MiB
  (`utils/forge-cli.ts`). `pi.exec` takes no environment, so the bridge starts the program
  itself.
- **GitHub is the `gh` program**, which omp's `github` tool wraps (`utils/github.ts`,
  `tools/gh*.ts`): pull requests listed, read, created, updated, checked out into a worktree of
  their own, pushed; searches; a workflow run watched. It is off by default
  (`github.enabled`) and needs `gh` installed and signed in. omp's `/review` takes a pull
  request (W17).
- A bridge reply can't pass 1 MiB (W10 §6).

### 2.3 Measured by hand in ompi's own repository (211 commits, 7 pull requests)

| What | Time | Size |
|---|---|---|
| Every branch and remote branch with its upstream, ahead and behind, date and subject (`git for-each-ref`, one call) | 6 ms | 0.6 KB |
| The log of every branch with parents, references, author and date (`git log --all`, 211 rows) | 8 ms | 35 KB, about 165 bytes a row |
| The log filtered by author, date and path | 9 ms | |
| Pull requests with state, branches, review decision and checks (`gh pr list --json`) | 1.3 s | 8 KB for 7 |
| One pull request with its body, reviews, comments, commits and files (`gh pr view --json`) | 1.0 s | 25 KB |
| One pull request's whole diff (`gh pr diff`, 4,413 added lines) | 1.7 s | 469 KB |

So git answers at once and a log page of some hundred rows is small; GitHub takes a second a
call, and a large pull request's diff passes the bridge's limit, so its files are read one at
a time.

### 2.4 A JetBrains Git window, from the user's picture and the product

Branches in a tree at the left (Local, Remote, the current one marked, each with what is to
push and to pull); the log in the middle with its graph, and filters for branch, user, date and
paths, and a search; the chosen commit at the right, with its files and message. Fetch, Pull
(Update), Push and New Branch in the toolbar; a branch's menu has Checkout, New Branch from,
Compare, Rebase, Merge, Rename, Delete; a commit's has Cherry-Pick, Revert, Reset Current Branch
to Here, New Branch. Pull requests are a window of their own: a list with filters, then one
request's description, timeline, checks, files and review.

W33 takes what that window does (§3.1) and not how it is laid out. The first drawing of W33
was its three columns across ompi's whole width. The user: "I... don't like the UI. This
obviously is a multi-panel UI, but ideally I'm looking at a sidebar rather than a full-on width
screen. Extract the functionality as reference, and redesign it."

## 3. Design

By the rule, each thing on its level:

| What | Level | Where |
|---|---|---|
| omp pushing, opening or merging a pull request | What the model does | A row in the conversation that says so ("Opened pull request #8"), not a wrench (§3.4) |
| A push refused, a pull or merge that stops on conflicts, a switch git won't make, a sign-in that is missing | Needs the user | Said where it was asked for, in git's or GitHub's own words, with what can be done next |
| A fetch, pull or push running | Live | The live line by the composer ("Pushing dev"), only while it runs; the button that started it spins |
| The branches, what is to push and to pull, the history, a commit, the pull requests, a request's checks | Reference | The Git view, opened when asked for |

### 3.1 What it does

The functions, apart from where they show. §3.2 places each.

**Getting and sending**

| Function | What it does |
|---|---|
| Fetch | Every remote, pruning what is gone there. What is on the remote is as of the last fetch |
| Pull | What git is set to do (`pull.rebase`); by merging or by rebasing, when picked |
| Push | The current branch to its upstream; with none, to `origin` under the same name, which it then follows |
| Push, replacing what is there… | `--force-with-lease`, after asking. A plain force is never sent, and none to the repository's default branch |
| To push, to pull | How many commits the branch is ahead of and behind its upstream |

**Branches**

| Function | What it does |
|---|---|
| The list | Local and remote branches and tags: the current one, each one's upstream, what is to push and to pull, the worktree a branch is checked out in (W16) |
| New branch… | From the current commit, from a branch or from a commit; switches to it |
| Switch | To a local branch; to a remote one, by making a local branch that follows it |
| Merge into the current one; Rebase the current one onto | |
| Compare with the current one | The history of what one has and the other hasn't |
| Rename… | |
| Delete… | Says when the branch holds commits no other has; a remote branch is deleted on the remote, after asking |

**What stands in the way**

| Function | What it does |
|---|---|
| Changes in the way | A switch, pull, merge or rebase git refuses over uncommitted changes says so in git's words and offers **Put my changes aside, then bring them back**: stash, do it, unstash. Nothing is ever forced over changes |
| Stashed | What was put aside and didn't go back cleanly, or was put aside by hand: Bring back, Drop… |
| While omp works | Switch, pull, merge, rebase, reset, cherry-pick and revert change files under a running turn. They are refused while a turn runs in this repository, in any session ompi has open there: "omp is working here: wait for it, or stop it." Fetch and push go on |
| A merge, rebase, cherry-pick or revert that stops | Abort, Continue; on a conflicted file, Take mine, Take theirs, and Ask omp to resolve it, which puts the request in the composer. No three-way editor |

**History**

| Function | What it does |
|---|---|
| The commits | Subject, author, date, the references on each, and which are still to push or to pull; read a page at a time (300), more as it scrolls |
| The graph | Lanes ompi works out from each commit's parents |
| Filters | Branch (the current one with its upstream, all, any one), author, since and until, paths, and text in messages or a hash. They are git's own, so they search the whole history, not the rows loaded |
| A commit | Its message, hash, author and date; its files with counts; a file's change in that commit, drawn as the Git view draws a diff, without the staging actions |
| On a commit | Copy the hash; New branch here…; Check it out; Cherry-pick onto the current branch; Revert; Reset the current branch to here… (keeping the changes staged, keeping them unstaged, or throwing them away, which asks and says what goes); Review… (W17 reviews a commit); Open on GitHub |
| A file's history | The history filtered to one file, from any file's menu in the Git view |

**Pull requests** (when the remote is on GitHub and `gh` is installed and signed in; when not,
which of the three is missing and what to do)

| Function | What it does |
|---|---|
| The list | Open, Mine, To review, All; each with its number, title, author, branches, draft or not, the review decision and whether its checks pass |
| The current branch's request | Named beside the branch: "#8 open, checks passing" |
| One request | Title, state, author, branches; the description as written; checks, each with its state and a link to its run; reviews and comments in order; commits; files with counts, each opening its diff (read one file at a time, §2.3) |
| Check out | A local branch that follows it; or in a new worktree (W16) |
| Review | By omp (W17); by the user: Approve, Request changes, Comment, each with a text, on the whole request |
| Merge… | The ways the repository allows (merge, squash, rebase) and "delete the branch after"; asks first and says what merges into what |
| Close, Reopen, Mark ready, Open on GitHub | |
| New pull request… | On the current branch: where it goes, a title and a description filled from its commits, draft or not. It pushes the branch first when it must, and says so |

### 3.2 How it looks: one column, in the sidebar

Drawn in [mockups/W33-git-window.svg](mockups/W33-git-window.svg), at the sidebar's own width.
The Git view stays where it is, one column, at whatever width the user gives the sidebar.
Nothing opens beside anything: a thing chosen opens in the column, in the place of the list it
came from, with a line that leads back.

- **The head**, over everything in the view, two lines:
  - The branch's name, which is a button, and its upstream. One button to the right says the
    one thing there is to do next: **Pull 1** when the branch is behind, **Push 2** when it is
    only ahead, **Publish** when it has no upstream, **Fetch** when there is nothing to do; the
    rest are in its menu (Fetch, Pull by merging, Pull by rebasing, Push, Push replacing what is
    there…).
  - Under it, where the branch stands: "2 to push · 1 to pull", its pull request, and what W10
    says there now (a merge in progress, a detached commit, a worktree of…). The request's
    words open it.
- **The branches** open from the branch's name, as a list over the view: a box that narrows it,
  New branch…, then Local, Remote and Tags. A click on a branch switches to it; the rest is
  each branch's menu.
- **Three parts** under the head, one shown at a time, each with the column's whole height:
  **Changes**, **History**, **Pull requests**, with a count where there is one.
  - **Changes** is the view as it is today: the commit box, Staged and Changes, a file's diff
    under them, Worktrees. It gains Stashed, folded, when anything is put aside, and Abort and
    Continue when a merge or rebase has stopped.
  - **History** is a search box with Filter beside it, then the commits. A commit is two lines:
    its subject, with the references on it at the line's end; under it the author, when, and "to
    push" or "to pull". The graph is a narrow margin at the left. A filter that is set shows as
    a chip under the box, with a cross.
  - **Pull requests** is Open, Mine, To review, All, then the requests, two lines each: number
    and title; under it the author, the branches, the review and the checks.
- **A commit, opened,** takes History's place: "‹ History" to go back; the subject, the hash,
  author and date, the message; its actions in one line, the less used in a menu; then its
  files, and the chosen file's diff under them, as in Changes.
- **A pull request, opened,** takes the list's place: "‹ Pull requests"; the title, the state
  and what merges into what; Merge…, Approve (with Request changes and Comment in its menu),
  Check out, and the rest in a menu; then Description, Checks, Conversation, Commits and Files,
  each folded to one line with its count, the description open.
- **Questions** (a name for a branch, a delete, a merge, a review's text) are asked as the view
  asks now: a small form by the button, or the confirm dialog for what can't be undone.

### 3.3 When it is read

As the Git view is now (W10 §3.1): when it opens, when a tool call that can change files ends,
when a turn ends, when the window comes back to the front, after each action in it. History and
Pull requests are read when their part is shown. What is on the remote is as of the last fetch,
which the Fetch item says ("fetched 5 minutes ago"). ompi doesn't fetch by itself.

### 3.4 omp's own work

A `github` tool call reads as what it did, with the request's number and title, and opens to
omp's own summary: "Opened pull request #8", "Checked out #8 into a worktree", "Watched the
run: failed in build". A request it names opens in the Pull requests part.

### 3.5 Ways in

The Git view's parts; the branch in Session › This session opens the branches; the palette has
Fetch, Pull, Push, Switch branch…, New branch…, Show the history, Pull requests; Show history
on a changed file's menu.

## 4. Decisions (agreed 11 December 2026)

The user, on the sidebar drawing: "This looks much better. Go with the three parts and your
proposed defaults, then start building W33." So D2 is the three parts, and the rest stand as
proposed.

| # | Question | Agreed |
|---|---|---|
| W33.D1 | What runs git and gh | The `git` and `gh` programs, started by the bridge inside the session's omp with omp's never-asking environment; omp's engine stays under what W10 built. One way to run everything new, in git's own words. The other way: ompi's host runs them, so the history and branches work with no session running, at the cost of finding the programs and their environment a second time |
| W33.D2 | Where it shows | §3.2: one column in the sidebar; three parts, one at a time; the branches from the branch's name; a commit or a request opening in the list's place. Agreed in direction by the user ("a sidebar rather than a full-on width screen"); the drawing waits for them. The other way within a sidebar: no parts, History and Pull requests as folded sections under Changes, in one scroll |
| W33.D3 | The graph | Drawn, as lanes in a narrow margin; with more lanes than fit, the outer ones share the last. The other way: no lines, only the references and a mark on merges; the lanes later |
| W33.D4 | While omp works | Switch, pull, merge, rebase, reset, cherry-pick and revert are refused while a turn runs in the repository. The other way: ask, then do it |
| W33.D5 | Changes in the way | git's refusal, then "Put my changes aside, then bring them back". Never forced |
| W33.D6 | Pull | What git is set to do (`pull.rebase`), with "Pull by merging" and "Pull by rebasing" in the menu. The other way: always ask, as JetBrains' Update does |
| W33.D7 | Force push | Only with lease, from the menu, after asking. Never to the repository's default branch |
| W33.D8 | Fetching by itself | Never; the menu says when it was last fetched. The other way: a setting, every few minutes while the view is open |
| W33.D9 | Checking out a pull request | A local branch in this checkout; "in a new worktree" beside it. omp's own tool always makes a worktree |
| W33.D10 | The user's own review | Approve, Request changes and Comment, on the whole request. Comments on lines are not in W33 |
| W33.D11 | Stashes | Listed with Bring back and Drop, because "changes in the way" makes them. Making one by hand is in the menu too |
| W33.D12 | Conflicts | Abort, Continue, Take mine, Take theirs, Ask omp to resolve it. No three-way editor |
| W33.D13 | omp's `github` rows | In W33 (§3.4): the rule puts what the model does first |
| W33.D14 | Left out | GitLab; issues; a list of CI runs outside a pull request; tags made, deleted and pushed; remotes added and removed; interactive rebase; blame; publishing a folder as a new GitHub repository; Jujutsu |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W33.0 | The probe, through the bridge in a throwaway repository with a remote: (a) the runner with the never-asking environment: a push with no credentials (what comes back, how fast), a fetch, a pull that conflicts, a push that is refused; (b) the branch list and the log in omp's own repository (tens of thousands of commits): time, a page's size against 1 MiB; (c) whether omp's `gh` runner loads from an extension, and what no `gh`, not signed in and a remote that isn't GitHub each return; (d) a pull request's files one at a time, and one whose diff GitHub won't give; (e) Windows: both programs found, no console window | §6 says what holds; the plan changes where it doesn't |
| W33.1 | The head and the branches: the bridge's runner; the list with upstream and counts; the one button and its menu; New, Switch, Rename, Delete, Merge, Rebase; changes in the way and stashes; the refusal while omp works; the live line's part | Tests for what git's lines parse to, what the one button says in each state, and each question's words; in the harness, each action against a local bare remote |
| W33.2 | Conflicts: Abort, Continue, Take mine, Take theirs, Ask omp | A merge and a rebase that stop, ended each way |
| W33.3 | The parts, and History: pages, filters, the lanes, a commit opened with its files and diffs, the actions on a commit, a file's history | Tests for the lanes (a merge, an octopus, a page's edge, more lanes than fit); the filters against git's own answers; omp's repository scrolled; the column at 320 and at 440 wide |
| W33.4 | Pull requests: the list, one request, check out, the user's review, merge, new; what shows when GitHub can't be reached | Against ompi's own repository for reading; a throwaway repository for review and merge |
| W33.5 | omp's `github` rows; the ways in; README, the backlog | The full checks; a walk in the built app |

**Not in W33:** D14's list; a diff with syntax colouring or side by side (W10.D6 stands);
staging by line; a layout across the window's width.

## 6. Findings

### 6.1 The probe (W33.0), 11 December 2026

git 2.56 and gh 2.103, run as the bridge runs them (the never-asking environment), in a
throwaway repository with a bare remote, ompi's own repository, and one of 40,000 commits made
for it.

- **(a) Refusals come back at once, in words.** A push to a GitHub URL with no credentials ends
  in 0.9 s with "Authentication failed"; over ssh with no key, 1.7 s; nothing waits on a prompt.
  A push behind the remote is refused in 14 ms; a switch or pull over changes in 5 ms ("Please
  commit your changes or stash them"); a pull into conflicts in 50 ms ("CONFLICT", "Could not
  apply"). git says each on stderr, with `hint:` lines the view leaves out.
- **A pull where both sides moved** is refused when `pull.rebase` and `pull.ff` aren't set
  ("Need to specify how to reconcile divergent branches"), which git does by default since
  2.27. The view asks first: Pull by merging, or Pull by rebasing (D6).
- **(b) Size.** At 40,000 commits: the branches in 6 ms (2.5 KB); a page of 300 commits of
  every branch in 79 ms (31 KB), the same 30,000 commits in, a search, an author or a path in
  70–94 ms. A page is about a thirtieth of a bridge reply.
- **(c) gh** runs as a program of its own; omp's runner isn't needed. Not installed, the spawn
  fails ("gh isn't installed"); not signed in, exit 4 at once ("set the GH_TOKEN"); a remote
  that isn't GitHub, exit 1 ("none of the git remotes … point to a known GitHub host"). The
  view says each as what to do.
- **(d) A request's files** come 100 to a page from `gh api …/pulls/N/files`, each with its
  patch, which the view picks out with `--jq` so one file comes back; ompi's #5 (100 files,
  368 KB of patches) gave one in 1.3–1.7 s. `gh pr view --json files` stops at 100 files;
  `changedFiles` gives the count.
- **(e) Windows:** not seen. The runner starts both programs without a shell and with
  `windowsHide`, as omp does.

### 6.2 Built (W33.1–W33.5)

- **The runner** (`ompi-bridge.ts`, `git.run`): git or gh with the arguments the host gives,
  in the repository's top folder, never asking; the exit code and what each printed, cut at
  the frame limit. One op for all of W33; the host parses (`app/utils/omp/repo.ts`), so the
  parsing is tested without omp. The bridge's version is 21. `git.status` says when the
  repository was last fetched (FETCH_HEAD's time).
- **Shared state** (`useRepo.ts`): the branches, the part shown, History's filter, the commit
  or request opened, GitHub's answers, and `act`, which every action goes through: it refuses
  what changes files while a session ompi has open in the repository runs a turn (D4); when
  git refuses over uncommitted changes it shows git's words and offers to put them aside and
  bring them back (D5); when it stops on conflicts it goes to Changes. While it runs, the live
  line says what ("Pushing dev").
- **The head** (`GitHead.vue`): the branch, which opens the branches (`GitBranches.vue`), what
  it follows, the one button (`nextOp`) and its menu, where it stands and its request.
- **Changes**: as before, with Stashed (Bring back, Drop…), Abort and Continue for a merge,
  rebase, cherry-pick or revert that stopped, and on a conflicted file Take mine, Take theirs,
  Ask omp to resolve it, Mark resolved. "Mine" is git's "theirs" during a rebase and when
  changes put aside come back. Every file's menu has Show history.
- **History** (`GitHistory.vue`, `GitCommit.vue`): built by an agent from the contract above,
  then walked. Pages of 300, the lanes (`lanes`: a branch's first parent keeps its lane), a
  commit opened with its files and diffs and its actions.
- **Pull requests** (`GitPulls.vue`, `GitPull.vue`): built the same way. The list, one
  request with its sections and a file's diff, New pull request…, Merge…, the review,
  Check out (here or in a new worktree), Close, Reopen, Mark ready.
- **omp's `github` rows** (`toolCallView`): "Opened pull request #8: …", "Checked out pull
  request #12 into a worktree", "Watched the CI run · failed", searches; no raw arguments; the
  menu has Show pull request #N.
- **Ways in:** the palette (Fetch, Pull, Push, Switch branch…, New branch…, Show the history,
  Pull requests), the branch in Session › This session, Show history on Session › Changes, and
  `openGit` for any of them.

### 6.3 Checked

- Tests: refs, the log and its arguments, the lanes (a merge, a tip of its own, a page's edge,
  an octopus), numstat with renames, stashes, the one button, the words of a failure, of a
  delete, of a request's checks, gh's trouble, a remote's GitHub name, a new request's draft,
  which side is mine; omp's `github` rows; the live line. `bun test` 417 pass. The contract
  test runs `git.run` through the installed omp. Typecheck and eslint clean; `cargo test` 87
  pass; clippy only the two warnings from before.
- In the e2e harness, a repository with a bare remote and a second clone that pushed: Pull 1
  asked how, merged into a conflict, Take theirs, Continue; Push 2 reached the remote; the
  history with its lanes, chips, search by words and by hash, a commit and its file's diff;
  the branches; a switch over changes put them aside, came back with a conflict, and the copy
  stayed under Stashed; a switch while gemma worked was refused, and went through after; Drop….
  Pull requests read from GitHub (ompi's own 7): the list, #7 with its description, sections
  and a file's diff. The palette opened Pull requests before the view had mounted.

### 6.4 Not seen

The built app; Windows; GitHub's actions that change a request (create, merge, review, close,
check out) were run only in throwaway repositories by the agent that built them, or not at
all; a fetch or push slow enough for the live line to be read; History in a repository of
40,000 commits on screen; a rebase that stops. They are in the backlog (§15).
