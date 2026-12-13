# W47 — Pull requests in tabs — plan

Written 12 December 2026. Status: built 12 December; reading seen in the harness against this
repository's requests; the changing actions not run (W47.D8, §6).
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space".
Asked for by the user on 12 December: "view, create, edit, delete, etc. pull requests. BUT —
pull requests uses the sidebar tabs system, as in one pull request can be opened as one tab.
This part is mainly me noticing that the sidebar tabs system is a fair bit underused." Catalog:
§7.7 "Pull requests in tabs" (`sidenotes/missing-features.md`). Builds on W20 (sidebar tabs) and
W33 (the Git window's Pull requests).

## 1. What it is for

A pull request is one thing to read, discuss, change and finish. Today it opens in the Pull
requests list's place, one at a time: opening a second loses the first, and leaving Git loses
both. And half of what you do with a request isn't there: its title, description, reviewers and
labels can't be changed, nothing can be said in its conversation, and a new request is a form
in the list's place.

W47 gives each request its own sidebar tab, as artifacts and omp's browser pages have, and fills
in the rest: create, edit, comment, close and reopen, next to merge, review and check out.

## 2. What there is

### 2.1 In ompi

- **Git › Pull requests** (`GitPulls.vue`, W33): Open, Mine, To review, All; two lines a request
  (number, title, who, checks' dot). New pull request… opens a form in the list's place (base,
  title and body written from the branch's commits, draft), publishing the branch first if needed.
- **A request** (`GitPull.vue`, W33), opened in the list's place with "‹ Pull requests": the
  title and a state line; Merge… (the ways the repository allows, delete the branch after),
  Approve ▾ (Request changes…, Comment…), Check out ▾ (here, or in a new worktree), ⋯ (Review by
  omp…, Mark ready, Close…, Reopen, Open on GitHub, Copy link); then Description, Checks,
  Conversation, Commits and Files, each folded to one line, a file's change read on demand.
- **What opens a request:** a list row; the head's line for the branch's request; `pr://N` links
  in replies (`LinkChip.vue`); the pull request card (`RefCard.vue`, W44); a `github` tool row's
  menu (`ToolCard.vue`). All go through `openGit('pull:N')`, which switches the sidebar to Git ›
  Pull requests and opens N in the list's place.
- **The repository handle** (`useRepo`: git and gh through the bridge, `act`, the branches,
  GitHub's repository facts) is made inside the Git view, so it exists only while Git is mounted.
- **Not there:** editing anything; commenting; closing with a comment; a new request outside the
  list; more than one request at a time.

### 2.2 Sidebar tabs (W20)

- The first tab is the view (Session, Git, …) with its menu. Then each artifact opened (up to six;
  a seventh closes the one shown longest ago), each of omp's browser tabs, each plugin view.
- The strip shows only while such a tab is open; with it, every tab has one width, the stage's.
- ⌘⌥→ and ⌘⌥← step through the tabs, ⌘⌥W closes the shown one; Close and Close the others in a
  tab's menu. A tab can carry a mark: something on it waits for the user.
- Tabs are kept while the app runs, per session (W20.D10).
- Underused, as the user noticed: only artifacts, browser pages and plugin views open as tabs.
  A commit (History), a file's diff, an agent or a review still open in a list's place, one at a
  time. §3.9 lists them; W47.D7 decides how many W47 takes.

### 2.3 GitHub, through `gh` (2.103, read 12 December; not run against a request)

- **Read:** `gh pr view N --json` has, beyond what W33 reads: `assignees`, `labels`, `milestone`,
  `reviewRequests`, `latestReviews`, `reviewDecision`, `mergeStateStatus`, `autoMergeRequest`,
  `closingIssuesReferences`, `updatedAt`, `id`. Comments carry their `id`.
- **Edit:** `gh pr edit N` with `--title`, `--body`, `--base`, `--add-reviewer`,
  `--remove-reviewer`, `--add-assignee`, `--remove-assignee`, `--add-label`, `--remove-label`,
  `--milestone`, `--remove-milestone`. `gh pr ready N` and `--undo` (back to draft, where the plan
  allows).
- **Comment:** `gh pr comment N --body`; `--edit-last` and `--delete-last` act only on the user's
  last comment. Any other comment: GitHub's `updateIssueComment` and `deleteIssueComment` by its
  `id` through `gh api graphql` (to probe).
- **Close and reopen:** `gh pr close N` with `--comment` and `--delete-branch`; `gh pr reopen N`.
  GitHub has no way to delete a pull request: Close is the nearest.
- **Choices to offer:** labels (`gh label list --json name,color,description`), people who can
  review or be assigned (`gh api repos/{owner}/{repo}/assignees`), milestones (`gh api
  repos/{owner}/{repo}/milestones`), and who the user is (`gh api user`), all to probe.

## 3. Design

| What | Level | Where |
|---|---|---|
| A request the user opened | Reference, asked for | A sidebar tab: `#812 Fix the parser`, its state's icon. Several can be open |
| A new request being written | Reference, asked for | A tab, "New pull request", until it is created or closed |
| An open tab whose request waits on the user: their review is asked for, or their own request has changes requested or failing checks | Needs the user | A mark on the tab (W20.3's dot); nothing new in the conversation |
| An action running on a request (merging, checking out) | Live | The live line, as W33's actions do |

Drawn in [mockups/W47-pull-requests.svg](mockups/W47-pull-requests.svg).

### 3.1 Opening one

- Every way in (§2.1) opens the request's tab, or shows the one it has, and opens the sidebar if
  it is closed. `openGit('pull:N')` becomes `openPull(N)`; Git isn't switched to.
- Git › Pull requests stays the list. A row opens a tab; the list keeps its filter and place.
- The head's line for the branch's request opens its tab.

### 3.2 The tab

Top to bottom, as W33's request, with what is new marked:

- **#812 and the title.** The title is editable in place: click, type, Enter saves, Esc
  cancels. *New.*
- **The state line:** Open, Draft, Merged or Closed; who wants to merge what into what. The base
  branch is a menu of the remote's branches; changing it asks first. *New.*
- **Actions:** Merge…, Approve ▾, Check out ▾, ⋯ (as W33). ⋯ gains Mark as draft, and Close…
  with a comment and "delete the branch". *New.*
- **Details** (*new*, folded to one line saying who reviews and what labels): Reviewers (asked,
  and the verdicts given), Assignees, Labels, Milestone, Linked issues. Each is a picker that
  applies as it is changed, one `gh pr edit` per change.
- **Description:** Markdown as now; Edit turns it into a text box with Save and Cancel. *New.*
- **Checks, Commits, Files:** as now. A commit opens in History while it is here.
- **Conversation:** as now, newest last, and at its foot a box to comment, a quieter cousin of
  the composer (as W45's commit box). The user's own comments get Edit and Delete in their menu.
  *New.*

The tab's content scrolls; its title line and actions stay at the top (as W45's Git view).

### 3.3 A new request

- New pull request… (Git › Pull requests, the head's branch menu, the palette) opens a "New
  pull request" tab: from the current branch to the default one, title and body written from
  the branch's commits (as now), Draft, and, new, Reviewers and Labels.
- Create publishes the branch if needed (as now), creates the request, and the tab becomes the
  request's. Closing the tab before then throws the draft away, after asking if anything was
  typed.

### 3.4 Closing and reopening

- Close… asks, with an optional comment and "delete the branch". The words say it can be
  reopened; there is no Delete, as GitHub has none.
- A closed request's ⋯ has Reopen; a merged one has neither.

### 3.5 Staying current

- A tab reads its request when it is shown, after each of its actions, on the Git view's
  refresh, and when ompi comes back to the front.
- While a shown tab's checks run, it reads them again every 30 s (W47.D5).
- Several tabs don't each poll: only the shown one.

### 3.6 Tabs

- A tab: the state's icon (open, draft, merged, closed, in GitHub's colours), `#N` and the
  title, shortened as W20's tabs are.
- Request tabs count with artifacts toward the cap (W47.D4); Close the others closes them too;
  ⌘⌥→, ⌘⌥← and ⌘⌥W work on them.
- The mark (§3 table) is set when a tab reads its request; a tab not shown isn't read, so its
  mark is as of its last read.

### 3.7 The repository handle

`useRepo` moves from the Git view to the session, one per session, made when first asked for.
The Git view and request tabs share it: an action in a tab is refused while another runs, the
branches it reads are the Git view's, and a merge in a tab refreshes Changes.

### 3.8 omp's own `github` tool

omp can open, update and check out requests with its `github` tool. Those rows already name the
request (W33, W44); their "Show pull request #N" opens its tab. A tab open on a request omp just
changed reads it again when the row ends.

### 3.9 Other things that could take tabs (the user's note)

| What | Opens today | As a tab |
|---|---|---|
| A commit (History, a request's Commits) | In History's place, one at a time | `abc1234 Fix the parser`: message, files, diffs |
| A file's change (Changes, a request's Files) | Under the list, one at a time | The file's diff with its hunk actions |
| An agent (Agents) | Its details in the Agents view | Its conversation and details |
| A review's findings (W17) | In the conversation | The findings with Fix this |
| An issue (`issue://N`, W44's card) | GitHub in the browser | As a request's tab, without merge and checks |

W47.D7 decides whether any of these come with W47 or wait in the backlog.

## 4. Decisions (agreed with the user, 12 December, as proposed; D8 the other way)

| # | Question | Proposed | The other way |
|---|---|---|---|
| W47.D1 | What can be edited | Title, description, base, reviewers, assignees, labels, milestone, draft or ready | Also projects, auto-merge, linked issues |
| W47.D2 | Comments on lines of a file | Not in W47: the conversation, and reviews of the whole request (as W33.D10) | Comment on a line in Files' diffs, and reply to such threads |
| W47.D3 | Where the list lives | Git › Pull requests, as now; a row opens a tab | The list as a tab of its own too |
| W47.D4 | How many tabs | Requests share artifacts' cap, raised from six to eight; the ninth closes the one shown longest ago | Their own cap of six, beside artifacts' |
| W47.D5 | Staying current | When shown, after actions, on refresh and focus; every 30 s while a shown tab's checks run | No timer: only on those events |
| W47.D6 | Remembered | Open tabs while the app runs (W20.D10) | Saved with the session, back after a restart |
| W47.D7 | Other things as tabs (§3.9) | Not in W47; a backlog row "More in tabs", commits first | Commits in W47 too (they share a request's Commits) |
| W47.D8 | Trying it against GitHub | Only reading, against this repository's requests; the changing actions not run, as W33 left them. The user chose this over a scratch repository | A scratch repository where W47.0 opens, edits, comments on, closes and reopens a request |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W47.0 | The probe, in the repository W47.D8 names: the new `--json` fields; each `gh pr edit` flag; comments' ids and editing or deleting one by `gh api graphql`; labels, assignees and milestones to choose from; `gh pr ready --undo`; `gh pr close --comment --delete-branch`; what `gh` says when the user can't edit | §6 says what holds; the plan changes where it doesn't |
| W47.1 | `useRepo` per session; request tabs in `ContextPanel` (open, show, close, cap, keys); `openPull` in place of `openGit('pull:N')` at every way in; the list opening tabs | Unit tests on the tab model with requests; the harness: two requests open as tabs, switch, close |
| W47.2 | The tab: title and state line with the title and base editable, Details with its pickers, Description's Edit, draft and ready, the scrolling with its top fixed | The harness against W47.D8's repository |
| W47.3 | The conversation's comment box; Edit and Delete on the user's comments; Close… with a comment and the branch; Reopen | The same |
| W47.4 | New pull request as a tab | The same: create one, see its tab become the request's |
| W47.5 | Marks, staying current, the README, the backlog | The full checks; the built app |

**Not in W47:** comments on lines (W47.D2); issues as tabs (§3.9); GitLab's merge requests;
Copilot reviews; projects.

## 6. Findings

**The probe, reading only (W47.D8, `gh` 2.103, 12 December).** Against `cli/cli` and this
repository:

- The new fields have the shapes the tab reads: `assignees[] {login}`, `labels[] {name, color,
  description}`, `milestone` or `null`, `reviewRequests[] {__typename, login}` (a team has
  `name`), `latestReviews[] {author, state}`, `closingIssuesReferences[] {number, url}`.
- A comment carries `id` (`IC_…`) and `viewerDidAuthor`, so the tab knows the user's own comments
  without asking who they are; `gh api user --jq .login` gives the login for the marks.
- Not run, by W47.D8: every `gh pr edit` flag, `gh pr comment`, editing and deleting a comment
  through `gh api graphql`, `gh pr ready --undo`, `gh pr close --comment --delete-branch`,
  `gh pr reopen`, `gh pr create` with reviewers and labels. They are written from `gh`'s help
  and GitHub's API.

**What was built.**

- `sessionRepo` makes one repository handle per session, shared by the Git view and request
  tabs; the Git view's full read is the read after an action while it is mounted. `openPull`
  replaces `openGit('pull:N')` at every way in: the list, the head's line, `pr://` links, the
  request card (its Show), `github` rows.
- Request tabs sit in the sidebar's list of opened tabs with artifacts (`/pull/<n>`, `/pull/new`),
  so they share its cap, now eight, its order and its keys.
- `GitPull.vue` is the tab; `GitPullDetails.vue` the pickers, read only while the request is
  open; `GitPullNew.vue` the new request. The commit box's style became `.dock-card` in
  `main.css`, shared with the comment box.

**In the harness (12 December), the workspace pointed at this repository, reading only.**

- All nine of its requests listed; #8 and #9 opened as tabs (from a row and from the head's
  "#9 merged"), each with the merged icon and its title in the strip; the Git view stayed the
  list.
- #8: the title, state and actions stayed at the top while the rest scrolled; Details listed a
  team asked to review, the assignee and labels in GitHub's colours, its pickers disabled on a
  merged request; Files opened README.md's change; the comment box sat at the foot.
- New pull request opened a tab with the form written from the branch; with a word typed,
  closing the tab asked "Throw the new pull request away?", and Throw away closed it.
- Found and fixed on the way: the new request's base menu was given an empty item before the
  base was known, which Reka refuses.
- Not seen: an open request (none in this repository), so its title and description editing,
  the base menu and the marks; checks re-read every 30 s.

**Elevation (the user, 12 December: "the lack of elevation… can't tell what's the focus").** The
tab had everything on the sidebar's ground at one weight, and a description's own `# Summary`
drew larger than the request's title. Now: the title is bold and larger, the state is a badge
(Open, Draft, Merged, Closed) before who merges what, Merge is the one solid button, the other
actions are outlined, and a merged or closed request gets Open on GitHub beside ⋯. Details,
Description, Checks, Conversation, Commits and Files sit on raised cards (the panel's colour on
the ground, a faint shadow) under their headings, and headings inside a description are held to
the body's size. Seen in the harness on #8.
