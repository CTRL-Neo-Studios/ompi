# W29 — One row per conversation, its versions, and an outline — plan

Written 10 December 2026. Status: built, 11 December (W29.0–W29.4, §6); what wasn't seen is in the
backlog (§13). The decisions (§4) agreed as proposed, 11 December.
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space".
Asked for by the user after the first Windows build, with three pictures: the sidebar nesting
one conversation sixteen levels deep until it scrolls sideways ("when I click on a session, I'd
expect I'm opening where I was left off"; "coming from omp/tern, I don't even know that I have
so many session branches"); "session branches: we need a better way of seeing them and managing
them"; and a list of a session's messages to look through and go back to, as dsh's Trajectory
has, which is "very informational, but not exactly functional other than being informational".

## 1. What it is for

Three things, one cause: ompi shows how omp stores a conversation instead of the conversation.

- **Opening where it was left off.** One conversation should be one row, and the row should open
  its newest end.
- **Seeing and managing branches.** Where a conversation was taken another way, that shows at
  the message where it happened, and the ways not taken can be opened or deleted.
- **Going to a message.** A long conversation has a list of what was asked in it, which finds a
  message and goes to it, and acts on it.

## 2. What there is

### 2.1 What was seen in the user's store (10 December 2026)

69 session files with something asked in them, read with a script.

- **34 are forks** (their header names a `parentSession` file), 26 of them in one project,
  NeoGameLib. 3 name a parent that no longer exists.
- **Every fork whose parent exists went back** (31 of 31): it holds its parent's history without
  the parent's last turn, and then its own. None is a whole copy.
- **What a fork replaced.** In 16 of the 31 the turn left behind in the parent is a prompt whose
  answer was stopped or failed (`stopReason: aborted`, thinking only), sent again within a
  minute with the same words. In 15 it had an answer.
- **The picture's conversation is one chain of 17 files**, each with exactly one child, written
  30 September to 12 October. Together 41.9 MB; the newest alone is 8.3 MB and holds all but
  the sixteen turns that were replaced.
- **None of the 34 carries `forkTrigger`**, though the newest was written 10 December.
- **13 files also branch inside the file**: up to 4 places, up to 4 versions at one place.
- **Length:** 10 prompts in a file at the median, 50 at most; 4,053 entries at most.

### 2.2 What omp writes

Read from omp 19.4.11's own docs (`session.md`, `tree.md`, `rpc.md`).

| What | Known |
|---|---|
| Two ways to branch | Inside one file: `/tree`, `/branch` and a turn's Edit and Retry move the leaf and keep the path left behind as a branch of the same file (`navigate_tree`). Into a new file: `/fork`, RPC `fork`, and `createBranchedSession`, which copy the path into a new session whose header names the old one as `parentSession` |
| Why a fork was made | `forkTrigger` in the header: `rewind`, `edit`, `retry` ("automatic: going back in a conversation") or `fork`, `btw`, `tan`, `transfer`, `collab`, `task`, `linked` ("deliberate"). "Sessions written before it was recorded have none" |
| Where it left | `forkedAt`, the last entry kept, and `branchOf`, the session whose turns it went back into; on automatic forks only |
| What omp's own list does | "The `/resume` picker folds automatic forks into one row per conversation." This is why the user never saw them in omp or Tern |
| Entry ids | A fork keeps the ids of the entries it copies (seen: each child's first 178 to 913 entries are its parent's, id for id) |

Not known: which version began writing `forkTrigger`, and for which actions; what the picker
does with forks that have none; whether a session opens after its parent's file is deleted;
whether a running session can be moved to another file of its conversation over RPC.

### 2.3 What ompi does with it

- **The sidebar** (`nestSessions` in `app/utils/sessions.ts`, `AppSidebar.vue`): a fork is a row
  under the row of its parent file, 14 px further in for each level, with no limit. The
  sidebar is 248 px wide: by the twelfth level the name has no room left, and past it the row
  is wider than the sidebar, which then scrolls sideways. Only copies (`continuationOf`) fold
  into one row; a fork never does.
- **A row opens its own file**, so the top row of the picture's chain opens the oldest of
  seventeen, not the newest.
- **Branches inside a file** show in two places: a pager at the message (`1/3`, `MessageItem.vue`,
  `siblingsOf` in `transcript.ts`), and the Tree view (`TreePanel.vue`, `TurnBranch.vue`), which
  nests one level per place the conversation branched, as the sidebar does.
- **Branches in other files** show nowhere in the conversation: the pager counts one file.
- **ompi's own Edit and resend, Retry and Rewind** stay in the file (`navigate_tree`); only
  Fork from here makes a file (`fork`). The chain in the picture was made outside ompi.
- **Going to a message:** the Tree view lists turns, goes to one on the current path
  (`revealEntry`, which mounts a turn the page has let go of, W25) and searches the whole tree
  (`searchTree`). It has no list of only the current conversation, shows nothing of what a turn
  did, and doesn't follow where the conversation is scrolled to. The page keeps only the turns
  near the view (W25), so there is no way to look through a long conversation whole.

## 3. Design

| What | Level | Where |
|---|---|---|
| A conversation | Reference | One row in the sidebar, however many files hold it |
| That a message has other versions | Reference, at the thing it is about | The pager at that message, as today, counting every version |
| The outline of the conversation | Reference | A view in the side panel, in place of Tree; opened from its menu, a pager's count, "Show in outline", `/tree`, the palette |
| Go to message | Reference, asked for | The palette |
| Deleting versions | Needs the user, when asked for | A confirmation that says what goes |

Nothing new is live, and nothing new is added to the conversation.

### 3.1 The sidebar: one row per conversation

- A conversation is a session and every session made from it by going back. They are one row.
- The row opens the one last active, as a row of copies already does. Its time and its name are
  that one's.
- No row is indented. A session forked on purpose is a conversation of its own, with the fork
  mark it has today and "Forked from *title*" in its menu, which opens the other.
- The palette's "Open session…" and the header's session menu (`distinctSessions`) list the same
  rows.
- The row's menu gains "Show versions", which opens the session with the outline on them (§3.3).

Which forks are "going back": every fork except one whose `forkTrigger` says it was deliberate.
Forks without `forkTrigger`, which is all of the user's, fold (W29.D2).

### 3.2 Versions at the message

- The pager at a message counts the versions in the conversation's other files with those in
  the file: the message in the picture's chain reads `17/17`, not nothing.
- Stepping to a version in the file moves there as today. Stepping to one in another file opens
  that file in the same view.
- The host tells the page, for one conversation, where each other file left: the entry it kept
  last (`forkedAt`, else found by comparing ids with its parent), its first own prompt, how many
  turns of its own it has, and whether its last answer finished. Asked for when a session opens,
  not for the whole list.

### 3.3 The outline

One view, in place of Tree, for looking through a conversation and going somewhere in it.

- **Rows:** one per turn of the conversation as it stands now, oldest first, flat: the prompt's
  first line, when, and the strip of what the turn did that a folded turn has (W18: edits,
  commands, reads, agents; a failure in red), with the lines added and removed.
- **Where you are:** the row of the turn in view is marked, and the mark moves as the
  conversation scrolls. A click on a row goes there.
- **A turn opens** to its steps, one line each: what omp said, each tool call with what it
  touched and how it ended. A click goes to that step.
- **Marks on a row:** its label; "Kept from here" where a compaction cut (W28); and "3 versions"
  where the conversation was taken another way.
- **Versions** open one level in under their turn, and no deeper: each with its first line, when,
  and "stopped before answering" or how many turns it went on for. Switch to it, Summarize and
  switch, Delete. Switching redraws the outline along that version.
- **Filters:** Prompts (as it opens), Steps, Failed, Edits, Labelled.
- **Search** looks through the whole conversation, the turns the page has let go of too; Enter
  goes to the hit.
- **On a row** (menu, and keys while the list has focus): Go to, Copy, Edit and resend, Rewind
  to here, Fork from here, Label, Ask omp about this.

The nested tree with its connectors goes: it grows sideways for the same reason the sidebar did.

### 3.4 Go to message

"Go to message…" in the palette lists the conversation's prompts, newest first, filtered as you
type; Enter goes there. ⌘G / Ctrl+G opens it.

### 3.5 Deleting versions

"Delete earlier versions…", on the row's menu and in the outline, says how many there are, how
much room they take, and which hold an answer the conversation no longer has. It opens with
only the ones stopped before answering chosen. Nothing is deleted without being asked.

## 4. Decisions (agreed 11 December 2026: the defaults, as proposed, and D9)

| # | Question | Proposed |
|---|---|---|
| W29.D1 | What a row is | One conversation, opening its last active file. The other way: a row per file, nested to one level and no deeper, which keeps today's meaning and fixes only the width |
| W29.D2 | Which forks are one conversation | All but those `forkTrigger` calls deliberate; a fork without `forkTrigger` folds. Old files can't say why they were made, and all 31 here went back. The other way: fold only what `forkTrigger` calls automatic, which leaves the user's sidebar as it is |
| W29.D3 | A session forked on purpose | A row of its own, not indented. The other way: one level in under the conversation it came from |
| W29.D4 | Where versions show | At the message, in the pager that is there, and in the outline. The other way: a Branches view of their own |
| W29.D5 | Tree | The outline takes its place and its commands (`/tree`, "Show in tree" becomes "Show in outline"). The other way: both views, Tree as it is |
| W29.D6 | What an outline row tells | The prompt, when, and W18's strip. Left out: dsh's lanes of time by input, model and tools, which inform and don't act |
| W29.D7 | Deleting versions | Asked for, never automatic, and opening with only the unanswered ones chosen. The other way: a setting that deletes those by itself after a day, as empty sessions are |
| W29.D8 | The chord | ⌘G / Ctrl+G for Go to message, if W27's walk finds Windows leaves it free |
| W29.D9 | Acting on things | Every new row, version and turn has its actions on a right-click menu as well as on screen (`v-menu`), as the user asked with the go-ahead: "make sure you use right click context menus" |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W29.0 | Probe, nothing built: which omp writes `forkTrigger` and `forkedAt`, and for which of ompi's and omp's actions; what `/resume` lists for this store; whether a fork opens once its parent's file is gone; how a running session moves to another file of its conversation | §6: §2.2's "not known" answered; D2 confirmed or changed |
| W29.1 | The sidebar (§3.1): the host reads `forkTrigger`, `forkedAt` and `branchOf`; `nestSessions` folds; no indentation; the palette and the header follow | Tests with this store's shape: a chain of 17 is one row that opens the newest. In the window: the sidebar can't scroll sideways |
| W29.2 | Versions at the message (§3.2): the host's answer for one conversation; the pager; opening a version in another file | Tests; in the window, the picture's conversation stepped back through its versions |
| W29.3 | The outline (§3.3) in place of Tree, and Go to message (§3.4) | Tests of what a row is made from; in the window at 50 prompts and 4,000 entries: going to a turn the page let go of, the mark following the scroll |
| W29.4 | Deleting versions (§3.5); the backlog | Tests that only what was chosen goes, and that the conversation still opens |

Each phase ends with typecheck, eslint, `bun test ./app ./test`, and `cargo test` with clippy
when Rust changed.

**Not in W29:** dsh's time lanes and statistics; joining two versions into one; search across
conversations; a map of the conversation beside its scrollbar; changing how omp or Tern make
forks.

## 6. Findings

### 6.1 The probe (W29.0, 11 December 2026)

Against omp 19.4.11 with `test/omp-rpc.ts`, two turns in a fresh session:

- RPC `fork` with an `entryId` (ompi's Fork from here) writes `"forkTrigger": "fork"` and
  `parentSession` as the old file's path; without one (`/fork`), `forkTrigger: "fork"` and
  `parentSession` as the old session's id. Neither writes `forkedAt` or `branchOf`.
- `navigate_tree` (ompi's Edit and resend, Retry, Rewind) stays in the file, as documented.
- `switch_session` with `sessionPath` moves a running process to another file of the
  conversation; `get_state` then names it. That is how a version in another file opens.
- So the user's 34 forks without `forkTrigger` came from an older omp, or from Tern; current
  omp marks what it makes. D2 holds. `forkedAt` isn't needed: where a version leaves is found
  by comparing entry ids, which a fork keeps (§2.2).
- A `/fork` without an entry used to fold as a copy (its `parentSession` is an id); with
  `forkTrigger: "fork"` it is now a conversation of its own, as D3 says.
- Not probed: what `/resume` lists for this store, and opening a fork whose parent file is gone.
  The fork holds its whole path (`createBranchedSession` copies it), so it needs nothing from the
  parent [from omp's docs].

### 6.2 Built (W29.1–W29.4, 11 December 2026)

- **The host** reads `forkTrigger` and a file's size into the index, and answers
  `session_versions(file, others)`: for each other file, the entry it shares last with the open
  one, its first entry and prompt of its own, how many prompts it has of its own, and whether its
  last answer finished. On the user's NeoGameLib folder (33 files) it takes 145 ms (release).
- **The sidebar** lists `conversations()`: one row each, no indentation, opening the file last
  active; a fork made on purpose has the fork mark and "Forked from …". Its menu: Show versions,
  Delete earlier versions…, and Delete, which now removes every file of the conversation.
- **The pager** counts the other files' versions after the file's own siblings; stepping to one
  switches the running omp to that file (`switch_session`). The message's menus have Versions.
- **The outline** (`OutlinePanel.vue`, `outline.ts`) replaces Tree: one row per turn, the W18
  strip, marks, the turn in view followed, steps, versions one level in, filters, search over
  the conversation, a menu on every row. Go to message is in the palette, ⌘G / Ctrl+G.
- **Deleting versions** (`DeleteVersionsModal.vue`) opens with the unanswered files and those
  with nothing of their own chosen; a file open in a tab can't be chosen.
- **Menus in dialogs:** right-clicks in portaled overlays reach the menu host (app.vue), so
  rows in a dialog have menus as everything else does.

Seen in a browser against the e2e host, with a conversation of three files written by hand
(one went back from a stopped answer, one from an answered one): one sidebar row; the pager
reading 1/3 at the prompt; the outline's "3 versions" opening to both, with Switch; each row's
right-click menu; the dialog choosing only the unanswered file and deleting it; ⌘G listing the
prompts. Not seen: switching to another file in a running session (the e2e host has no model,
so the session didn't start), the outline at 4,000 entries, the Steps filter's cost there.
