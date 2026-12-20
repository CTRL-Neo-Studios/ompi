# W70 — GitHub pull requests from draft to merge — plan

Written 19 December 2026. Status: built; [live verification and limits](#6-findings) below. Extends [W47](W47-pull-requests.md),
[W49](W49-more-in-tabs.md) and [W66](W66-multi-folder.md). GitHub through the user's existing
`gh` sign-in. No requirement to type commands, ask the model or switch to the website for the
ordinary author and reviewer workflows.

## 1. What counts as done

**Author:** choose the source and destination, see exactly what will be published, open a draft,
edit it, request review, address feedback, update the branch and merge or close it.
**Reviewer:** find the request, inspect the actual revision, leave a batch of line comments,
submit a verdict and follow up on replies. Neither person loses work when the sidebar changes.

[W47's checks](W47-pull-requests.md#6-findings) covered reading merged requests and opening the
new-request form, **not writes to GitHub**. Keep the existing tabs and make the entire trip work.

| Today | What W70 adds or proves |
|---|---|
| `GitPulls.vue` has Open, Mine, To review, All. New disappears in several common branch states. | A visible way to start, actionable explanations, search, pagination and direct open by number or URL. |
| `GitPullNew.vue` starts from the current branch, prefills from commits and may push before creating. | Explicit repositories, branches and push destination, comparison, templates, preview, complete metadata and recovery after partial success. |
| `GitPull.vue` and `GitPullDetails.vue` edit fields, discuss, review, check out, merge, close and reopen. | Keep edits through failures and refreshes, honor permissions, add team requests, review threads, review drafts and protected merges. Verify the existing writes too. |
| `ContextPanel.vue` keys requests by number, `sessionRepo` follows the session's repository. | Bind tabs, drafts and all actions to their actual repository. Two projects can both have a #42. |

## 2. Design

### 2.1 Find or start

Keep **Git › Pull requests** as the list. Its top action is **New pull request…**, also available
from the branch menu and palette. When creation needs a branch, sign-in or publishing, show the
next action instead of hiding the entry. An existing open request for the same head and base
gets **Open #…**. Keep the list's filter, search and place when a tab opens.

Search by title, author or branch; accept `#42` or a GitHub PR URL. Show more results on demand.
Every link, tool card, issue, commit and branch entry opens or focuses the same sidebar tab for
**host + owner/repo + number**. Resolve bare numbers in the selected repository. Show the repo
when ambiguous. Never reinterpret a qualified URL in the current folder or send credentials to
an arbitrary host. Changing folders must not retarget an open tab, pending operation or draft.

### 2.2 Create

1. **From → Into.** Default to the current branch and the repository's base. Choose a local or
   published head, including an existing fork, and the target repo and branch. Distinguish the
   fork's push remote from upstream. Offer the existing New branch… flow for detached HEAD or
   work on the default branch. Don't silently fork, change checkout or choose the first remote.
2. **What will go up.** Show commits, files, additions and deletions for the selected comparison,
   with diffs on demand. Mark uncommitted changes as excluded. Recompute on base or head change;
   block empty comparisons, stale refs and divergent pushes with a concrete next action. Never
   use `gh pr create --dry-run` for preview: [it may push](https://cli.github.com/manual/gh_pr_create).
3. **Write / Preview.** Title and Markdown description from the commits or a repository template.
   Changing the comparison never overwrites edited text. Offer reviewers (people and teams),
   assignees, labels, milestone, linked issues with explicit closing keywords, Draft, and allow
   maintainer edits on forks. Preview without executing content or publishing anything.
4. **Create draft**, **Create pull request** or **Publish branch and create…**. Name the account,
   destination, branch and commit before a push. Recheck the comparison and duplicate request.
   Never force push. On success turn this tab into the numbered one, refresh the list and branch,
   and show the link. If push succeeded but creation failed, keep the form and say what happened.
   If creation succeeded but metadata failed, open the PR and retry just the missing changes.
   On an ambiguous response, reconcile with GitHub before offering another create.

### 2.3 Edit and discuss

- Keep the title, state, source → base and primary action visible. Use the existing sections
  for Description, Details, Conversation, Checks, Commits and Files. Show the signed-in account
  and any restriction at the affected action, not a new permanent toolbar.
- Edit title and Markdown with explicit Save, Preview and Cancel, not save-on-blur. Confirm a
  base change with its new comparison. Add, remove and re-request reviewers including teams;
  edit assignees, labels and milestone. Link an issue without silently promising it will close.
  Mark ready or return to draft. A published PR's head isn't an editable field: push commits to
  that branch or start another request.
- Add and edit conversation comments; confirm deletion of the exact comment. Use GitHub IDs and
  viewer permissions, not “last comment”. Keep the timeline chronological, with links to reviews,
  commits, issues and their existing tabs. Handle deleted authors and restricted permissions.
- Keep unsent text through refresh, offline errors, tab switching and a failed save. Mark dirty
  tabs; never evict them silently. Ask before discard on close, Close others or session removal.
  Don't overwrite someone else's edits: compare the affected field to its starting value, present
  both versions on conflict and let the user reapply or reload. Ignore stale responses.

### 2.4 Review the code

- Show the full changed-file list, not just the first 100. Load patches and threads as needed;
  identify binary, truncated, renamed, added and removed files. Show the reviewed head and flag
  new commits. Keep checkout here or in a new worktree, with the existing working-tree safeguards.
- On a diff line or range, **Comment now** or **Start review**. Anchor to the request, commit,
  file, side and actual line numbers. Support suggested changes, replies, editing or deleting
  one's own comments, Resolve and Reopen. Distinguish outdated threads from resolved ones.
- A pending review collects notes across files. Show its unpublished count; resume, edit, remove
  or explicitly discard it. **Submit review…** previews all notes and an optional summary;
  choose Comment, Approve or Request changes. Enforce required text and self-review rules.
  A moved head requires rechecking anchors and confirming the new revision, never silently
  moving comments. Preserve notes if submission fails. Reconcile an existing GitHub pending review.
- **Review by omp…** stays a separate, explicit action. Findings are private until the user
  chooses which to include, sees the exact text and submits it. Never auto-post or auto-approve.

### 2.5 Checks and finish

Show pending and failed checks, logs or details, required approvals, unresolved conversations,
conflicts and branch protection. Unknown is not passing. Offer **Update branch…** by merge or
explicit rebase when allowed. For conflicting requests, offer checkout in a separate worktree
and confirm updating the head from the base. If Git stops locally, open the
[W71 resolver](W71-conflict-resolution.md). Review and push separately, then recheck GitHub.
Refresh visible pending checks only; keep the existing tab mark for requests needing the user.

Offer the repository's permitted merge methods with an editable commit title and body where
applicable. Distinguish **Merge now**, **Enable auto-merge** and **Join merge queue**; show the
actual resulting state and allow cancellation where supported. Confirm the target and reviewed
commit. Require a matching head SHA on merge, never bypass protections. **Close…** with an
optional comment and **Reopen** are separate from merge. GitHub doesn't delete PRs. Branch
cleanup is opt-in, names local and remote effects separately, and never follows merely queuing a
merge. If cleanup fails, report the successful merge or close separately.

## 3. Implementation boundaries

- Reuse `useRepo`, `git.run`, `repo.ts`, existing diff views and the sidebar tab system. Pass
  explicit repository and checkout targets and argument arrays, not shell text. Use the existing
  `gh` account, structured results and `gh api` for operations the PR commands don't expose.
  Never pass PR text as instructions to a model. Treat content, patches, paths and URLs as data.
- Read capabilities and state before presenting a write. Don't confuse a failed lookup with an
  empty list. Load long collections in pages and label host limits. Prevent duplicate submission,
  show partial results, reread affected records after writes and retry only a known missing step.
- **Reference:** list and tabs, not another dashboard. **Live:** publishing, updating and merging
  use the existing quiet work line. **Needs the user:** confirmations and failures at the action;
  if the user has left the tab, bring the failure to the conversation with a way back to the draft.
- References: GitHub CLI [create](https://cli.github.com/manual/gh_pr_create),
  [edit](https://cli.github.com/manual/gh_pr_edit), [update branch](https://cli.github.com/manual/gh_pr_update-branch)
  and [merge](https://cli.github.com/manual/gh_pr_merge). Check the installed version and GitHub
  review APIs in the probe, especially organization forks, team permissions and merge queues.

## 4. Decisions (agreed as proposed)

| # | Agreed | Reason |
|---|---|---|
| W70.D1 | Complete the GitHub workflow in the current sidebar tabs | Preserve W47's entry points, navigation and conversation focus. GitLab merge requests are separate. |
| W70.D2 | Show exactly what will publish and require an explicit action | No surprise pushes, public reviews, branch deletion or administrative bypass. |
| W70.D3 | Keep local unsent edits with their tab; distinguish them from GitHub drafts and pending reviews | Switching tabs is safe without uploading private notes or creating a new disk archive. |
| W70.D4 | Read-only by default; verify real writes only in a designated disposable repository with explicit permission | Planning or approving this design is not authorization to publish or merge anything. |

## 5. Phases and acceptance

| Phase | Work | Check |
|---|---|---|
| W70.0 | Read-only probe of installed `gh`, auth, repo identity, permissions, review threads, paging and merge policies. Map the supported write operations. | Record actual responses and limits without tokens or private content. No push, PR, comment, review or other mutation. |
| W70.1 | Repository-bound tabs, discovery and drafts. | Two repositories with #42, switch folders mid-load, qualified links, missing sign-in, no remote, narrow sidebar, keyboard and dirty-tab eviction. |
| W70.2 | Comparison, creation and publication. | Local branch, published branch, fork, non-default base, no changes, existing PR, stale head, rejected push, partial success and duplicate-click recovery. |
| W70.3 | Metadata, description, comments and state changes. | Save and cancel, concurrent edits, read-only account, draft ↔ ready, team review, comment permissions, close and reopen. Preserve shared issue editing. |
| W70.4 | File review, threads and batch submission. | More than 100 files, both diff sides, range, rename, outdated anchor, pending review, reply, resolve, reopen, self-review, failed submission and new commits. |
| W70.5 | Checks, update, merge, queue and cleanup. | Failed and pending checks, conflicts, changed head, permitted methods, auto-merge cancellation, queued versus merged, retained branch and cleanup failure. |
| W70.6 | End-to-end proof with the actual app and authorized test repository. | One author creates and edits; a second identity requests changes; author pushes, replies and resolves; reviewer approves; author merges. Separately close and reopen. Verify on GitHub after each write. Report unverified paths explicitly. |

Use focused `repo.test.ts`, tab and diff tests for the edge cases above. A green parser test or a
successful read of a merged request does not prove creation or editing works.

## 6. Findings

**Read-only probe.** `gh` 2.103.0, one active github.com account. The repository reported admin
access and all three merge methods. GraphQL reported auto-merge disabled and no queue entry.
A merged request returned its node ID and both commit IDs, 12 files (a one-file page had a next
page), no review threads, `UNKNOWN` merge status and no review decision. Those last two fields
alone don't mean ready. `gh pr create --head` doesn't support organization-owned forks. GitHub's
API accepts a head repository ID and exposes team requests, pending reviews, line threads,
resolution, branch updates, merge, auto-merge and queue entry and cancellation.

**Authorized disposable repository, one account.** In the app, published a branch and created a
draft, edited the title and description, marked ready, changed labels, and posted and edited a
comment. Submitted one comment review with notes on both sides of the diff. After a separate
push and a concurrent description change, the app kept the unsent note and both descriptions
and required a new revision check. Replied to an outdated thread, resolved, reopened and
resolved it again. Merged the reviewed commit with a custom message; the source branch stayed.
Created another request from an already published branch, read the last patch of 102 files,
closed with a comment and reopened. Checked the writes against GitHub.

**Not proved live:** a second reviewer requesting changes and approving (GitHub forbids both
on one's own request), team and fork permissions, protected branch updates, auto-merge, merge
queue and branch deletion. Local conflicts open the [W71 resolver](W71-conflict-resolution.md).
