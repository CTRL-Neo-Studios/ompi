# W71 — Resolve Git conflicts file by file — plan

Written 19 December 2026. Status: built. Supersedes the “no three-way editor” part
of [W33.D12](W33-git-window.md). Reference: [JetBrains' conflict workflow](https://www.jetbrains.com/help/idea/resolve-conflicts.html).
This is a local Git feature, not a GitHub-only action. [W70](W70-pull-request-workflow.md) is one way in.

## 1. What it is for

I pull and Git stops on three files. One generated file should be exactly the incoming version.
I want to keep my version of another. In the third I want their fix, my validation and a line
neither version has. I can do all three in ompi, check the result, then decide when to continue.
No command, external editor or model required.

Today [GitPanel](../app/components/session/side/GitPanel.vue) offers Take mine, Take theirs,
Mark resolved and Ask omp, plus Continue and Abort for a stopped operation. Taking a side checks
out the entire side and stages it. [GitDiff](../app/components/session/side/GitDiff.vue) is a
read-only, two-way hunk viewer capped at 2,000 displayed lines. It isn't a source for a merge.

## 2. When Git stops

- After an ompi pull (merge or rebase), merge, rebase, cherry-pick, revert or stash restore,
  refresh Git's **unmerged index entries** before deciding what to show. An auth failure, dirty
  worktree or rejected push isn't a conflict. Don't infer the state from English stderr alone.
- For a foreground operation that just stopped, open **Resolve conflicts** once with the repo,
  operation and files. For another tab, an external Git operation or a reopened session, show an
  actionable notice instead of stealing focus. Dismissal doesn't abort or stage anything.
  **Git › Changes › Conflicts (3)** always reopens the same work. No repeat modal on refresh.
- List paths relative to the right repository, with folder, conflict type, progress and the two
  actual sources. Keep resolved files available for review until the operation finishes. Support
  keyboard navigation. Enter or double-click a text file opens **Merge…**. Single click selects.

| Per-file action | Meaning |
|---|---|
| **Accept local file** | Replace the whole file with the named local version and stage it. |
| **Accept incoming file** | Replace the whole file with the named incoming version and stage it. |
| **Merge…** | Open the full editor. Preserve clean changes from both sides and decide the overlaps. |

Whole-file actions discard the other side's **non-conflicting changes too**. Confirm the path,
source and any existing edits that would be lost. Never present “accept every conflict on this
side” as equivalent. If a side deleted the file, say **Accept deletion** or **Keep file**.
No default destructive button. Keep Ask omp as an optional draft, never an automatic send.

## 3. The merge editor

A focused, full-width screen within the window, not three columns squeezed into the sidebar.
Back returns to the file list; leaving the resolver restores the conversation, draft and focus.
The top row names the repository, file, **2 of 5 conflicts**, Previous, Next and Compare with base.

| Left · Local | Center · Result | Right · Incoming |
|---|---|---|
| Read-only, branch or commit named | Editable, wider, exactly what will be saved | Read-only, branch or commit named |
| Apply or ignore toward the center | Type, remove, paste, undo and redo | Apply or ignore toward the center |

- Start with clean edits from **both** sides already included. Show undecided regions explicitly
  against their base, not guessed winners or raw marker text. Show Base on demand. Preserve
  manual work already in the working file (§4). Opening a file never changes it on disk.
- Align matching lines across panes with synchronized vertical scroll, line numbers, connector
  gutters and inline word differences. Added, removed and conflicting lines have distinct marks
  as well as color. On narrow windows allow one named source beside Result and switch sources
  without losing the selection, scroll position or draft.
- **By conflict:** use Local, Incoming, Both (choose order), or Base. Actions affect only this
  region. Either side can be ignored. Preview the result immediately; never duplicate shared
  lines or collapse two distinct edits. Both is explicit, not an automatic concatenation.
- **By line:** select one line or a range on either side, then use the inward arrow to replace
  a selected result range or insert at the result caret. Highlight the destination first. Allow
  deletions and direct edits in Result. A partial choice does not silently resolve the rest of
  the block. **Mark resolved** accepts a manual result, including an intentionally empty one.
- Decisions and text edits share undo/redo. Undo restores the previous unresolved count and
  anchors. Previous/Next unresolved, apply selection and mark resolved work by keyboard. Keep
  focus on the current region; don't jump files while the user is editing.
- **Apply and next** writes and stages this file, verifies it and opens the next unresolved file.
  **Apply and return** goes to the list. Disable both while any region remains undecided. Offer
  a final diff against either side. Back keeps a draft in this session; explicitly discard to
  reset it. Warn before losing unsaved work on close. No staging from a click on an arrow.

## 4. Trust Git, protect work

- Bind each resolution to the actual worktree, operation step, literal path(s), index stage IDs
  and modes, and the working copy as opened. Use [Git's three stages](https://git-scm.com/docs/git-merge#_true_merge)
  (base, ours, theirs) where present. Use the merge result Git already produced when possible.
  Never reconstruct files from a truncated patch, line colors, current branch tips or a scan for
  seven angle brackets. Probe Git's merge, diff3 and zdiff3 styles, custom marker sizes and
  existing manual resolutions before choosing how to map regions.
- **Local is not always `--ours`.** Reuse the intent of `takeSide` in `repo.ts`: on rebase,
  the replayed local commit is usually stage 3, not stage 2. Name the commit being replayed and
  the updated base. For a known stash restore use **Stashed changes** and **Current worktree**.
  An unmerged index alone doesn't prove a stash. If provenance is unclear, show verified source
  identities or Git stage labels rather than guessing which one is local.
- Read complete, byte-safe inputs on demand through the repository bridge. Reuse ompi's lazy
  [CodeMirror editor](../app/components/session/side/SourceEditor.vue) and diff styling. Preserve
  line endings, last newline, encoding and executable mode. Treat an absent base or deleted side
  differently from an empty blob. For binary files offer whole sides and previews where available.
  For renames show both paths and confirm the destination. Never write through a symlink or treat
  a submodule as text. If the merge driver, encoding, size or path layout prevents a faithful
  edit, explain why and retain safe file choices or external edit plus verified Mark resolved.
- Never replace an already edited working copy with a regenerated merge on open. If a prior edit
  can't be aligned safely, show it as the current result for manual review. Preserve intentional
  marker-like text. Recheck the worktree, operation, stages and file before every write. If they
  changed, keep the draft, show the difference and require a new decision. No silent reload.
- Use the repository's working-tree action guard. Write only the chosen result, then stage only
  the intended path(s). Re-read the index before marking it done. If staging fails after writing,
  say **Saved, not staged** and allow retry without overwriting the file. Never blanket-stage,
  reset the repository or auto-stash through an unresolved operation.

## 5. Finish and return

**Zero unmerged paths** enables the matching **Continue merge**, **Continue rebase**, etc., not
an automatic commit. Show what is staged, including unrelated staged work, before continuing.
A rebase may stop again: open the next step with fresh inputs, even for the same filename.
Confirm **Abort** with what it may discard. No Continue or Abort for a stash-only conflict;
keep the stash until explicitly dropped. If changes were put aside before a pull, don't pop
them into an unresolved merge; distinguish restoring them later from the original operation.

A GitHub “conflicting” PR isn't a local conflict. From W70 offer a checkout in a separate
worktree, identify the head and base, and explicitly confirm updating the head from the base.
Only open this editor if Git actually stops. After resolution, review and **Push** separately
with the correct target and permissions, then refresh the PR. Never merge the PR automatically.

| Level | Where |
|---|---|
| Needs the user | The stopped operation and Resolve action in the conversation; failures and confirmations at the file or action. |
| Live | The existing quiet work line only while Git is running, writing or staging. Waiting for a decision isn't running. |
| Reference | Conflict list, editor, base and result diffs on request. No permanent new panel. |

## 6. Decisions (agreed as proposed)

| # | Agreed |
|---|---|
| W71.D1 | Open the list once after a foreground operation stops; always reopen from Changes. |
| W71.D2 | Whole-file choices with confirmation, or a dedicated Local / Result / Incoming editor with line and block selection. |
| W71.D3 | Apply stages one file. Continue, Abort, Push and GitHub merge remain separate decisions. |

## 7. Phases and acceptance

| Phase | Work | Check before calling it built |
|---|---|---|
| W71.0 | Probe in disposable local repositories with a bare remote. Record stage identities, content, operation state and bridge limits. | Pull by merge and rebase, repeated rebase stops, cherry-pick, revert, stash restore, external edits, two worktrees. No user repository or GitHub writes. |
| W71.1 | Conflict list, sources, whole-file actions and safe staging. | Verify actual bytes and index after either choice, add/add, modify/delete, binary, rename, paths with spaces and special characters. Preserve unrelated staged and unstaged work. |
| W71.2 | Full editor and draft lifecycle. | In one file take a local line, an incoming line, delete a third and type a fourth. Verify both clean edits survive; test both orders, base, undo/redo, next conflict, narrow layout and keyboard. Include changes beyond line 2,000, CRLF, no final newline and marker-like content. |
| W71.3 | Apply, stale-state checks, recovery and finish. | Change the file or index externally, fail staging, dismiss and reopen, switch repositories, abort and continue. Compare saved bytes, staged diff, unresolved index and final commit tree with the intended result. |
| W71.4 | Walk the three-file example in the app, then the W70 handoff. | Resolve after a real local pull, preserve the chat draft, inspect the result before continuing. Check no implicit push, remote update or model request. GitHub writes follow W70.D4. |

## 8. Findings and limits

In disposable repositories with Git 2.56.0, merge and cherry-pick put the current version in
stage 2. Rebase put the updated base there and the replayed commit in stage 3; a second stop on
the same path had new inputs. Revert used the reverted commit as base and its parent as the
incoming side. A conflicted stash pop left the stash intact and no operation head. Linked
worktrees had separate indexes. An external edit changed the working file but not the stages.

A resolution needs the whole file. The ordinary diff viewer stops at 2,000 lines and the bridge
has a 1 MiB frame limit. The editor accepts complete UTF-8 inputs up to 300,000 bytes each when
the whole comparison fits the reply. Oversized files and unsupported conversions keep safe
whole-file choices or external editing. Symlinks, submodules and conflicts spanning multiple
index paths require Git outside ompi. Drafts are local to the open session.
