# W57 — A better branch dropdown — plan

Written 13 December 2026. Status: decisions agreed on 13 December, W57.D1 the other way (also in
the header, at its right); built the same day (W57.0–W57.4), seen in the e2e harness against a
local remote (§6).
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space".
Asked for by the user on 13 December with a picture of a JetBrains IDE's branch dropdown
([the picture](../sidenotes/ui-ux/screenshots/shell-branch-dropdown-reference.png)). The user's
words and the first reading are in `sidenotes/projects-and-shell.md` §2 and §5.

## 1. What it is for

The branch dropdown should do what the one in the picture does: one field that finds a branch or
an action, the actions at the top, the branches in groups that fold, each row saying what it
follows, and each row's menu opening to the side with everything that can be done with that
branch.

## 2. What there is

### 2.1 In the picture

- A field, "Search for branches and actions". At its right two buttons: open the list as a
  window of its own, and its settings.
- Actions: (cut off above) Update project and Commit…, then Push…, New Branch…, New Worktree…,
  Checkout Tag or Revision…
- Groups that fold: Recent, Local, Remote.
- A row: a mark (a tag shape for the current branch, a star for a favourite, a branch otherwise),
  the name, an arrow when there is something to pull, the branch it follows (`origin/main`), and a
  chevron that opens its menu to the side.
- The menu of `main`, with `dev` the current branch: Checkout; New Branch from 'main'…; Checkout
  and Rebase onto 'dev'; Checkout and Update; Compare with 'dev'; Show Diff with Working Tree;
  Rebase 'dev' onto 'main'; Merge 'main' into 'dev'; New Worktree from 'main'…; Update; Push…;
  Tracked Branch 'origin/main' ›; Rename…; Delete.

### 2.2 In ompi

- The branch's name in the Git view's head opens the list (`GitBranches.vue`, in `GitHead.vue`'s
  popover, 288 px wide): "Find a branch", New branch…, then Local, Remote and Tags. The Session
  view's Branch line and the palette's "Switch branch…" open the Git view with the list open.
- A row shows the name, ↑ and ↓ counts against what it follows (as of the last fetch: ompi never
  fetches by itself, W33.D8), "gone", or the worktree it is checked out in. A click switches. Its
  menu (right-click, or ⋯ on hover, already to the side): switch to it, new branch from it, merge
  into the current one, rebase the current one onto it, compare, push, rename, copy name, delete.
- The list has no arrow keys: it is a column of buttons, reached by Tab.
- Fetch, Pull and Push are the head's own button and its menu (`GitHead.vue`): one button for the
  next thing to do. Commit is the box in the Changes part.
- What each branch follows, and how far ahead and behind it is, is already read for every local
  branch (`REF_FORMAT`, `parseRefs`). Nothing more needs reading for the row.
- A worktree: ompi makes one for a pull request (`git worktree add`, then "Open a session there",
  `GitPull.vue`), and omp's `/move` makes one for a running session (W16). The Git view lists and
  removes them.
- A diff opens in a tab for the working tree, a commit or a pull request (`openDiff`). None
  against a branch.
- Refusals that stay as they are: nothing that moves the checkout while omp works in the
  repository (W33.D4); changes in the way are offered to be put aside (W33.D5); a branch checked
  out in another worktree can't be switched to.
- Search-and-pick popovers elsewhere (the header's projects and sessions, the model picker) are
  Nuxt UI's `UCommandPalette`: fuzzy search, groups, arrow keys. Its rows take a trailing slot and
  can hold children, shown in the list's place with Back. It has no folding groups.

### 2.3 Found already

- `git reflog` gives the branches lately checked out ("checkout: moving from … to …"). In ompi's
  own repository the last 400 entries hold 4 switches: dev, w27, main. `w27` no longer exists, so
  names are kept only when the branch does.

### 2.4 To find out (W57.0)

- Whether the palette can carry this list: a fold button in a group's label, a row's side menu
  opened by the mouse and by →. If it can't, the list stays ompi's own and gets arrow keys.
- What `git fetch <remote> <branch>:<branch>` says when the two have both moved, for Update's
  words.
- A repository in the e2e harness with a remote beside it and a handful of branches.
- What a diff of the working tree against a branch costs to show in a tab.

## 3. Design

### 3.1 The list

```
┌──────────────────────────────────────────────┐
│ ⌕ Find a branch or an action                 │
│ ↓ Pull 2                                     │
│ ✓ Commit…                                    │
│ + New branch…                                │
│   New worktree…                              │
│   Check out a tag or revision…               │
│ ⌄ Recent                                     │
│   ● dev                         origin/dev › │
│   ★ main          ↓2           origin/main › │
│ ⌄ Local                                      │
│   …                                          │
│ › Remote · 2                                 │
│ › Tags · 14                                  │
└──────────────────────────────────────────────┘
```

- **One field** finds branches and actions together. Typing opens every group and lists what
  matches: the actions, then the branches. ↑ and ↓ move, Enter switches to the branch or does the
  action, → opens the row's menu, Esc closes.
- **Actions**, first in the list:
  - the head's next thing to do, in its words (Pull 2, Push 1, Publish, Fetch), and the others of
    the head's menu when the field asks for them ("pull", "fetch", "push");
  - Commit…: shows the Changes part with the caret in the message;
  - New branch…: as now;
  - New worktree…: a new branch from the current one, in a worktree beside the checkout; then
    "Open a session there", as a pull request's;
  - Check out a tag or revision…: a box for a tag, a commit or anything git reads as one; checked
    out detached.
- **Groups** that fold: Recent, Local, Remote, Tags. Which are folded is remembered, for every
  repository alike. Tags start folded (W57.D4).
- **Recent**: the five branches last switched to, from git's own record, newest first. Left out
  when Local has five or fewer, where it would say the same twice (W57.D3).
- **A row**: the mark (current, favourite, branch, cloud for a remote one, tag), the name, ↑ and ↓
  as now, what it follows in dim, and a chevron for its menu. The list is as wide as the header's
  pickers (384 px), so a name and what it follows fit.
- **Favourites**: a star on the row, set from its menu. Favourites come first in Local and Remote.
  The repository's default branch is one from the start. ompi remembers them per repository
  (W57.D2).

### 3.2 A branch's menu

| In the picture | In ompi | What runs |
|---|---|---|
| Checkout | Switch to it (there) | `switch` |
| New Branch from… | New branch from it… (there) | `switch -c` |
| Checkout and Rebase onto *current* | New: Switch to it and rebase onto *current* | `switch`, then `rebase` |
| Checkout and Update | New: Switch to it and pull | `switch`, then the head's Pull |
| Compare with *current* | Compare with *current* (there) | History, filtered |
| Show Diff with Working Tree | New: Show what differs from the working tree | `diff <branch>`, in a tab |
| Rebase *current* onto it | There | `rebase` |
| Merge it into *current* | There | `merge` |
| New Worktree from… | New: New worktree from it… | `worktree add`, then "Open a session there" |
| Update | New: Update (a local branch that follows one) | `fetch <remote> <branch>:<branch>`; for the current branch, Pull |
| Push… | Push (there) | `push` |
| Tracked Branch … › | New: the followed branch's own menu, as a submenu | — |
| Rename… | There | `branch -m` |
| Delete | Delete… (there, asking first) | `branch -D` |

- ompi's own stay: Show its history (the current branch), Copy name, Mark as favourite.
- A step in two parts stops at the first that fails. A rebase or pull that stops on a conflict is
  what the Git view already shows with Abort and Continue (W33.D12).
- Update moves a branch only forward. When both sides moved, git refuses, and ompi says so: switch
  to it and pull.

### 3.3 What shows, and at which level (`AGENTS.md`)

| What | Level | Where |
|---|---|---|
| The list | Reference | Opened from the branch's name, one at a time |
| A git step running | Live | The live line's words, as now ("Pulling into dev") |
| A step refused or failed | Needs the user | git's words, at once, as now |
| A new worktree made | Needs the user, once | A notice with "Open a session there" |

## 4. Decisions (agreed 13 December: as proposed, but W57.D1 the other way)

The user: "Agreed as proposed for W57, but D1: also put it in the header (top right)."

| # | Question | Proposed | The other way |
|---|---|---|---|
| W57.D1 | Where it opens from | Where the branch is named now: the Git view's head; the Session view's Branch line and the palette's "Switch branch…" lead there. The branch is reference, and W58 made the window's top quiet | Also a branch name in the header, by the project and session, as in the picture. With several folders (W56) it would be the home folder's |
| W57.D2 | Favourites | Built, last: a star, favourites first, the default branch one from the start; kept in ompi's settings by repository | Left out: Recent and the order already bring the used ones up |
| W57.D3 | Recent | Only when Local has more than five branches | Always, as the picture has it |
| W57.D4 | Tags | A fourth group, folded at first; "Check out a tag or revision…" as well | No group, as the picture: tags only through the action |
| W57.D5 | Fetch, Pull and Push | The head's button stays; the list also finds them | Only in the list, the head showing the branch alone |
| W57.D6 | Update when both sides moved | Refused, saying to switch and pull. ompi doesn't rewrite a branch that isn't checked out | Offer "Switch to it and pull" in the refusal |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W57.0 | §2.4's questions | §6 |
| W57.1 | The list: one field over branches and actions, the actions, folding groups, rows with what they follow, arrow keys, the width | Tests on what the field finds and in which order; the harness: found, switched and folded by keys alone |
| W57.2 | The menu's new steps: switch and rebase, switch and pull, update, new worktree, the diff with the working tree, the followed branch's submenu; New worktree… and Check out a tag or revision… | Tests on each step's git words; the harness, against the remote: update a branch behind, refuse one that diverged, a worktree made and a session opened there |
| W57.3 | Recent; favourites | Tests on the reflog's reading and the order; the harness |
| W57.4 | README, the catalog, the sidenote | The full checks |

**Not in W57:** the picture's two buttons by the field (the list as a window of its own, its
settings); branches grouped by the part before a `/`; choosing or dropping what a branch follows;
tags made, deleted or pushed (W33.D14 stands); fetching by itself (W33.D8 stands).

## 6. Findings

**W57.0.**

- Nuxt UI's `UCommandPalette` (4.13.1) can't carry the list: it drops a group with no items, so a
  folded group would lose its header, and it has no → (an item's children replace the list, with
  Back). The list stays ompi's own and has the keys itself; the field keeps the focus and the rows
  are a listbox it names.
- `git fetch origin side:side` (git 2.56): a branch only behind moves (exit 0); one that diverged is
  refused, `! [rejected] side -> side (non-fast-forward)`, exit 1; the branch checked out here or in
  another worktree, `fatal: refusing to fetch into branch … checked out at …`, exit 128. So Update
  is offered for a branch not checked out anywhere, is Pull for the current one, and turns the
  refusal into "side and origin/side have both moved: switch to it and pull" (W57.D6).
- `git switch` writes "checkout: moving from A to B" in the reflog, as `checkout` does.
- The diff against the working tree is `git diff --numstat -z -M <ref>`, then one file's
  `git diff <ref> -- <file>`: as cheap as a commit's. Untracked files aren't in it; the tab says so.
- The harness's workspace got a bare remote beside it and branches: `main` 2 behind,
  `side` 1 ahead and 1 behind, three local ones, two tags, `origin/HEAD` on `main`.

**Built.**

- The rules (`utils/omp/repo.ts`, with tests): `branchRows` (what the field finds, in which
  order, folded groups, favourites first, Recent past five local branches), `recentBranches`,
  `defaultFavourites`, `updateArgs`, `diverged`, `worktreeFolder`.
- The list (`GitBranches.vue`, 384 px), the header's branch (`HeaderBranch.vue`, by the tool-call
  switch; it reads the repository after each turn and when ompi comes to the front, unless the Git
  view is open and reads it), the head's actions shared with the list (`useHeadActions.ts`), the
  tab for what differs (`GitCompareTab.vue`, `/compare/<ref>`), Commit… as a Git view ask.
- Folded groups and favourites are remembered on this computer (local storage), the favourites
  per repository, not in ompi's settings file.
- The header's branch is the repository the Git view shows: with a project of several folders
  (W56), the one picked there.

**In the e2e harness** (a real omp, the repository above):

| Done | What happened |
|---|---|
| The header's `dev` | The list: Fetch, Commit…, New branch…, New worktree…, Check out a tag or revision…; Recent (dev, chore/a, feature/login), Local with `main` starred and `↓2`, `side ↑1 ↓1`, each with what it follows; Remote; Tags folded |
| Typed `side` | "Put my changes aside" (by its words), Local `side`, Remote `origin/side`; `side` highlighted; ↓ ↑ skip the group headers |
| → on `side` | Its menu to the side, focus in it; Esc back to the field |
| Update on `side` | "Couldn't update side: side and origin/side have both moved: switch to it and pull." |
| Update on `main` | `main` up to date with `origin/main`; the row lost its `↓2` |
| Typed `login`, Enter | On `feature/login`; the header said so |
| Switch to it and rebase onto feature/login, on `chore/b` | Switched; git refused the rebase over uncommitted changes and ompi offered to put them aside (W33.D5); done, the changes back |
| New worktree from `chore/a`… | Named `chore/a`; `workspace-chore-a` made on it; the notice with "Open a session there" (its button not pressed in time: the same code as a pull request's) |
| Show what differs from the working tree, on `main` | A tab: 150 files, a file opening its change |
| Commit…, typed, Enter, from the header and from the Git view's head | The Git view on Changes, the caret in Summary |
| Add to favourites on `chore/a` | Starred, first in Local, the list left open; after closing and opening, still |
| ← on Remote, → on Tags | Remote folded `· 3`, Tags open; the same after opening again |
| Check out a tag or revision…, `v1.0` | git refused over the changes and ompi offered to put them aside (cancelled); `v1.1`: detached, the header named the commit |
| Switch to it and pull, on `side` | Switched, then the question whether to merge or rebase (W33.D6) |

- **Found and fixed on the way.** A closed menu gave the focus back to the field after its choice
  had closed the list, which took it from the dialog the choice opened; the closing list then put
  the focus back on its trigger, out of Commit…'s Summary. The header's branch shrank to one letter
  beside a long title.
- **Not seen:** the dark palette; the native window; a remote that needs signing in.
