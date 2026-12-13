# W49 — More in tabs — plan

Written 12 December 2026. Status: built 12 December; commits and file changes seen in the
harness; issue tabs not seen (this repository has none) and their writes not run (§6).
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space".
Asked for by the user on 12 December: "Plan 'More in tabs' next, starting with commits", after
noticing that "the sidebar tabs system is a fair bit underused" (W47). Catalog: §7.7 "More in
tabs" (`sidenotes/missing-features.md`). Builds on W20 (sidebar tabs), W33 (the Git window) and
W47 (pull requests in tabs, W47.D7 and §3.9).

## 1. What it is for

Things that are one thing to look at still open in a list's place, one at a time. Opening a
commit replaces History; opening a second commit loses the first; a commit a request mentions
pulls the sidebar over to History. A file's change opens under the Changes list, so reading two
side by side means scrolling between them. An issue omp read opens on GitHub in the browser.

W49 gives each of these a sidebar tab, as artifacts, browser pages and pull requests have, so
several stay open while the lists stay lists.

## 2. What there is

### 2.1 Sidebar tabs (W20, W47)

- The strip: the view (Session, Git, …) first, then what the user opened (artifacts and pull
  requests, in the order opened, up to eight shared, the one shown longest ago closing first),
  then omp's browser pages, then plugin views. Keys: ⌘⌥→ and ⌘⌥← step, ⌘⌥W closes.
- The model is `utils/side-tabs.ts`; a pull request's key is `/pull/<n>`, which an artifact's
  name can't be. A tab can carry a mark (something in it waits on the user).
- The session's repository handle is shared (`sessionRepo`, W47 §3.7), so a Git tab works with
  the Git view never opened.

### 2.2 What opens one at a time today

| What | Opens from | Where it opens |
|---|---|---|
| A commit (`GitCommit.vue`, W33) | History's rows; a hash typed in History's search; a request's Commits (W47); `/commit` and `git` tool rows (Copy hash, Open Git) | In History's place, with "‹ History": subject, hash, author, date, message (two lines, then "more"); Revert, New branch here…, Review…, ⋯ (Copy hash, Check it out, Cherry-pick, Reset to here, Open on GitHub); its files, the chosen one's change under them |
| A file's change | Changes' rows; a commit's files; a request's Files; Session › Changes; "Show in Git" on edit rows | Under its list, one at a time; in Changes with hunk actions (stage, unstage, throw away) |
| An issue | `issue://N` links and omp's `read` of one (W44's card) | GitHub in the browser |
| An agent | Agents' rows | Its details in the Agents view; Open starts its own conversation in a session tab (W39) |
| A review's findings | omp's review | In the conversation where the reviewers ran (W17), with Fix this |

### 2.3 What a commit can say that it doesn't yet

All through git and `gh`, read on demand:

- Its whole message (today two lines, then "more").
- Its parents, each a commit to open.
- The branches and tags that hold it: `git branch -a --contains <sha>`, `git tag --contains
  <sha>`.
- Whether it is pushed: on the current branch's upstream or not (History knows "to push" and
  "to pull" for the commits it lists).
- The pull request it came in: `gh api repos/{owner}/{repo}/commits/<sha>/pulls` (to try).
- Its checks: `gh api repos/{owner}/{repo}/commits/<sha>/check-runs` (to try).

## 3. Design

| What | Level | Where |
|---|---|---|
| A commit the user opened | Reference, asked for | A sidebar tab: `abc1234 Fix the parser`, a commit icon |
| A file's change the user opened in a tab | Reference, asked for | A sidebar tab: the file's name and where the change is (working tree, staged, a commit, a request) |
| An issue the user opened | Reference, asked for | A sidebar tab: `#790 Tabs read as one space`, open or closed icon |
| An issue waiting on the user (assigned to them, open) | Needs the user | A mark on its tab |

Agents and review findings stay where they are (W49.D1).

Drawn in [mockups/W49-more-in-tabs.svg](mockups/W49-more-in-tabs.svg).

### 3.1 Commits (first)

- **Opening:** a History row opens the commit's tab, or shows the one it has; History stays the
  list, with its filter and place (as W47.D3 did for requests). So do a hash in History's
  search, a request's Commits, and the `git` and `/commit` tool rows ("Show commit", beside Copy
  hash). Git isn't switched to.
- **The tab**, its top kept while the rest scrolls (as W47's request):
  - The subject; the hash, author, date; "to push" or "to pull" when it is either.
  - Revert, New branch here…, Review…, ⋯ (as W33: Copy hash, Check it out, Cherry-pick, Reset
    to here, Open on GitHub).
  - **Message:** whole, as Markdown would mangle it: plain, wrapped.
  - **On:** the branches and tags that hold it; "Not on any branch" when none does.
  - **Parents:** each as a line (hash and subject) that opens its tab. A merge says which was the
    branch it merged into.
  - **Pull request:** the request it came in, opening that request's tab (W47), when GitHub says.
  - **Checks:** as a request's, when GitHub has any.
  - **Files:** as now, the chosen file's change under them; "Open in a tab" in a file's menu
    (§3.2).
- `GitCommit.vue` becomes the tab; History loses its "opened in place" mode.

### 3.2 A file's change

- Changes keeps showing a file's change under its list: staging hunks needs the list beside it.
  A row's menu, and a commit's or a request's file, gains "Open in a tab".
- **The tab:** the file's path, where the change is ("not staged", "staged", "in abc1234", "in
  #812"), its counts; the diff as `GitDiff` draws it, with the hunk actions where the change is
  in the working tree. It reads again when the file changes (Changes' own triggers).
- Session › Changes and an edit row's "Show in Git" open Changes as now (W49.D3).

### 3.3 Issues

- `issue://N` links, W44's card for an issue omp read, and a request's "Closes #N" (W47) open
  the issue's tab, when the repository is on GitHub.
- **The tab** follows a request's (W47 §3.2) without merge, review, checks, commits and files:
  title, state ("Open · opened by kai"), Details (assignees, labels, milestone, the requests that
  close it), the description, the conversation with a comment box, ⋯ (Close… with a reason,
  Reopen, Open on GitHub, Copy link).
- Edits and comments as a request's: the title, description, assignees, labels, milestone;
  comments, and editing or deleting one's own (W49.D4).
- Git › Pull requests gets no Issues part (W49.D5).

### 3.4 Tabs

- Keys: `/commit/<sha>`, `/diff/<where>/<path>`, `/issue/<n>`. All count with artifacts and
  requests toward the cap of eight (W49.D2).
- Tab names: `abc1234 subject`, `parser.ts · staged`, `#790 title`; shortened as W20's are.
- Closing a commit's or a file's tab asks nothing; nothing is lost.

## 4. Decisions (agreed with the user, 12 December, as proposed)

| # | Question | Proposed | The other way |
|---|---|---|---|
| W49.D1 | What gets tabs | Commits, a file's change, issues. Agents keep the Agents view and their own conversation (a tab would show it twice); review findings stay in the conversation, where the rule puts what the model makes | Agents too: their details and the end of their conversation in a tab |
| W49.D2 | How many tabs | One cap of eight for everything the user opens, as W47.D4 | Raise it to twelve now that more kinds share it |
| W49.D3 | A file's change | Under Changes as now; a tab only through "Open in a tab" | Every file opened from Changes opens a tab, and Changes is only the list |
| W49.D4 | Issues' writes | Edit, comment and close as a request's, written from `gh`'s help and not run, as W47.D8 | Read-only issue tabs: the description, the conversation, Open on GitHub |
| W49.D5 | A list of issues | Not in W49: issues open from where they are mentioned | An Issues part in Git beside Pull requests |
| W49.D6 | Remembered | Open tabs while the app runs (W20.D10, W47.D6) | Saved with the session |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W49.0 | Read-only probe: `branch --contains` and `tag --contains` on a big history (time), `gh api …/commits/<sha>/pulls` and `…/check-runs` on this repository's commits, `gh issue view --json` fields | §6 |
| W49.1 | Commit tabs: keys, the tab (top kept, Message, On, Parents, Pull request, Checks, Files), every way in, History without its in-place mode | Unit tests on what is parsed; the harness: open two commits from History, a parent from a commit, a commit from a request |
| W49.2 | A file's change in a tab: "Open in a tab" from Changes, a commit and a request; the hunk actions in the working tree | The harness: a staged and an unstaged file side by side, a hunk staged from the tab |
| W49.3 | Issue tabs: the ways in, the tab, the mark | The harness against this repository's issues, reading only |
| W49.4 | README, the backlog | The full checks |

**Not in W49:** agents and review findings as tabs (W49.D1); an issues list (W49.D5); GitLab's
issues; comments on lines.

## 6. Findings

**The probe, reading only (W49.0, 12 December).** On this repository (215 commits):

- `git branch -a --contains` and `git tag --contains` answer in about 30 ms each.
- `gh api repos/{owner}/{repo}/commits/<sha>/pulls` names the request a commit came in (#9 for
  a W43 commit); `…/check-runs` gives `name`, `status`, `conclusion`, `html_url`, which the tab
  turns into what `checksOf` reads.
- `gh issue view --json` has `stateReason`, `closedByPullRequestsReferences`, and comments with
  `id` and `viewerDidAuthor`, as a request's (shapes read from `cli/cli`). This repository has
  no issues.

**What was built.**

- `openCommit`, `openDiff` and `openIssue` (`useUi`) open tabs keyed `/commit/<sha>`,
  `/diff/<where>/<path>` and `/issue/<n>`; `ContextPanel` handles every Git tab (requests
  too) by its key, sharing the cap of eight, with one look per kind (`tabLook`).
- `GitCommit.vue` is the commit's tab; History lost its in-place commit and stays the list. The
  repository handle lost `commit`, `openCommit`, `closeCommit` and `openPull`: the shared
  openers do it.
- `GitDiffTab.vue` is a file's change in a tab, with Changes' hunk actions where the change is
  in the working tree; "Open in a tab" is in Changes', a commit's and a request's file menus.
- `GitIssue.vue` is an issue's tab; `GitPullDetails.vue` serves requests and issues (`kind`).
  An issue opens from `issue://` links, W44's card (its Show) and a request's "Closes #N".
- The tabs' layout and raised cards became `.tab-pane`, `.tab-top`, `.tab-scroll` and
  `.tab-card` in `main.css`, shared by requests, commits, file changes and issues.
- A `git` or `/commit` tool row's menu has "Show commit" in place of "Open Git".

**In the harness (12 December), the workspace given 30 commits of this repository, reading
only.**

- A W43 commit opened from History as a tab named `1bb4c0c feat: Give ompi omp's mod…`, with
  its whole message, On origin/dev, its parent, the request it came in (#9), Checks · 4 and
  Files · 38; History stayed the list.
- Its parent opened as a third tab from the Parent line.
- `plans/W43-modes.md` from its files opened through "Open in a tab" as `W43-modes.md · in
  1bb4c0c`.
- An unstaged file from Changes opened as `file-2.ts · not staged` with its hunk's Throw away
  and Stage; Stage staged it (git agreed) and the tab said "Nothing of this file is left
  unstaged."
- Not seen: an issue's tab (no issues here); a commit tab's checks failing or running; the
  issue writes, which are not run (W49.D4).
