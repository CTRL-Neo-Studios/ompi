# Roadmap

The order of work, and the only place it is kept. "Continue" means the top of **Next**.

- **Backlog:** everything not built, unordered, without IDs: `sidenotes/missing-features.md`.
- **Explorations:** ideas to look into, not agreed work, which may be dropped: `sidenotes/ui-sdk.md`, `sidenotes/tabs.md`, `sidenotes/artifact-tabs.md`.
- **Item:** a piece of work agreed on. It gets the next `W` number when it is agreed, including
  requests that arrive mid-stream; the number is never reused or changed.
- **Parts of an item** carry its ID: `W5.1` is its first phase, `W5.D2` its second decision.
- **Plan:** the write-up of an item too big for one line, `plans/W<n>-<name>.md`.
- **Commits** for an item name its ID.

## Now

| ID | Item | Plan |
|---|---|---|
| W32 | A turn's work as rows that say what they are: one shape from a turn's first step to its last (it used to fold as if done between every two steps); a thought is its own words on one muted line, not "Thought"; a call says what it was for, in the sentence omp's tools send, which ompi now asks for; a thought and the calls it led to read as one part. Settings › Appearance has While omp works (Segments, Thoughts, Steps) and Rail. After Tern's way, asked for by the user on 11 December. Built 11 December; not yet seen in the built app | [plans/W32-work-rows.md](plans/W32-work-rows.md) |
| W33 | A fuller Git and GitHub integration, with what a JetBrains IDE's Git tool window does, which the user pictured, in one column of the sidebar: branches (make, switch, merge, rebase, delete), fetch, pull and push, the history with its graph and filters, and pull requests (list, read, check out, review, merge, open). The Git view keeps its place and gets three parts, Changes, History and Pull requests; the branches open from the branch's name; a commit or a request opens in its list's place. Today's Git view stages, commits and reviews (W10, W16, W17). Asked for by the user on 11 December. Planned, not started; its decisions wait for the user | [plans/W33-git-window.md](plans/W33-git-window.md) |

## Next

| ID | Item | Plan |
|---|---|---|
| — | Nothing waiting | — |

## Later

| ID | Item |
|---|---|
| — | Nothing waiting |

## Done

| ID | Item | Where |
|---|---|---|
| W1 | ompi updates itself; releases are published from `main` | README, "Release" |
| W2 | Running jobs and the to-do list | [plans/JOBS-TODOS.md](plans/JOBS-TODOS.md); its P0–P3 are W2.0–W2.3 |
| W3 | Update channel setting (stable, beta, alpha) | README, "Release" |
| W4 | Pictures that tools return, and saved pictures after a reload | backlog §7.1 |
| W5 | What a session loads: the Loaded tab, its switches, and `/extensions` | [plans/W5-project-inventory.md](plans/W5-project-inventory.md) |
| W6 | `/schedule` and `/local` answer "terminal only" instead of going to the model; `/hub` and `/subagents` open Overview, where the agents are | backlog §8 |
| W7 | Both suspected approval bugs confirmed: ompi's overlay overrides a user's own `always-ask-cached`, and that mode's choices would show as two "Allow for this session" | backlog §7.9 |
| W11 | "Ask and remember", a fourth access level: the card's Allow once / Remember… / Deny, and "Forget remembered approvals" | [plans/W11-ask-and-remember.md](plans/W11-ask-and-remember.md) |
| W8 | Accounts: Settings › Accounts signs in (browser or key), stores API keys, signs out; a session that can't start for want of a model says so and opens Accounts; `/login`, `/logout` and the model strip's "Add a provider…" open it | [plans/W8-accounts.md](plans/W8-accounts.md) |
| W12 | Focus: the live line by the composer shows what is in progress; the side panel shows one view at a time at its own width; the Session view folds what is finished | [plans/W12-focus.md](plans/W12-focus.md) |
| W13 | Interactivity: mermaid, svg, maths and table charts drawn in replies; artifacts only on request; pictures and answered questions open on a click; projects can be hidden or their sessions deleted; artifact list no longer freezes; browser tabs listed | [plans/W13-interactivity.md](plans/W13-interactivity.md) |
| W9 | Memory: the memory tools in words, "Started with N memories" with Forget; Settings › Memory turns it on, with recall by meaning's download shown; the Memory view looks through, searches, adds, edits, forgets and clears what omp remembers; `/memory` opens it | [plans/W9-memory.md](plans/W9-memory.md) |
| W10 | Git: the Git view lists the working tree and diffs, stages and throws away by file and hunk, and commits with a written message or Amend; omp's own commits read "Committed *subject* · N files", `/commit` shows as typed, Have omp commit its work… sends it; `/git`, the palette, the Branch line and Show in Git open the view | [plans/W10-git.md](plans/W10-git.md) |
| W15 | `@` mentions: typing `@` lists the project's files and folders with omp's own search; a sent message keeps its mentions in place as chips saying what omp did with each; also in a message to an agent | [plans/W15-mentions.md](plans/W15-mentions.md) |
| W16 | Worktrees and moving a session: ompi follows a session `/wt` or `/move` took elsewhere (its folder, a row in the conversation, the saved tab, the sidebar under the main checkout with a branch mark); Move to a new worktree… and Move to another folder… from the palette, the session's row and the bare commands; the Git view lists the repository's worktrees with Open a session there and Remove… | [plans/W16-worktrees.md](plans/W16-worktrees.md) |
| W17 | Review: Review… in the Git view, Review changes… in the palette and `/review`; omp's questions as request cards in plain words; the verdict and findings drawn where the reviewers ran, with Fix this, Fix these…, Show in Git at the lines, Copy and Reveal; ompi turns on omp's structured task results so reviewers report as data | [plans/W17-review.md](plans/W17-review.md) |
| W18 | Fold work: a run of thinking and tool calls in a reply folds under one head, "Working" with the last steps open while it goes on, "Worked for …" with its lines added and removed and a strip of its kinds of step once done; a click opens it; Settings › Appearance › Fold work | [plans/W18-fold.md](plans/W18-fold.md) |
| W19 | Artifacts in the conversation, and their catalog: a change to an artifact is a row that opens it and folds with the work; each reply ends with one tile per artifact it made or changed; an artifact's name in what omp says opens it; the Artifacts view is a grid of tiles with previews | [plans/W19-artifact-fold.md](plans/W19-artifact-fold.md) |
| W14 | Artifacts as tools: an artifact is a file the user and omp both work on. A document opens in a Markdown editor with comments both ways, a table in a grid that keeps the file's form, a page with its sizes, console and Point at…, an image with zoom and PNG export, code in an editor; the user's edits are saved, versioned and told to omp; the stage takes the whole width, a document prints. Left to check in the built app: printing and the clipboard | [plans/W14-artifacts.md](plans/W14-artifacts.md) |
| W20 | Sidebar tabs: the right sidebar holds what is open as tabs, one shown at a time: the view, each artifact opened (up to six, each kept as left), and each of omp's browser tabs with omp's latest screenshot of it. Tabs are marked when something waits on the user; ⌘⌥→ and ⌘⌥← step through them, ⌘⌥W closes one | [plans/W20-sidebar-tabs.md](plans/W20-sidebar-tabs.md) |
| W21 | Plugins: Settings › Plugins lists the plugins omp has installed, each with its switch, features, settings (secrets never shown again), check, upgrade and removal; a change reaches open sessions at once, and a plugin with extensions or tools offers to restart them. `/plugins` opens it | [plans/W21-plugins.md](plans/W21-plugins.md) |
| W22 | Finding and installing plugins: Settings › Plugins › Find searches pi's own catalog (npm's `pi-package`s) and the marketplaces the user adds, Anthropic's offered in one click; every install comes after a warning that says where the plugin comes from, what it adds and what it can do, and says beforehand when omp will refuse it. Check for updates marks what is behind. `/marketplace` opens Find | [plans/W22-marketplace.md](plans/W22-marketplace.md) |
| W23 | Conversations without a project: "No project" on Home, the palette, ⌘⇧N. omp runs in an empty folder ompi makes for each, on "Ask first", memory off; the empty state and the header's "No project" say what that means, with Move to a project… and Give it a folder…. They group under "No project" in the sidebar; Delete removes the folder too (counting what omp wrote there), Delete all… clears them | [plans/W23-no-project.md](plans/W23-no-project.md) |
| W24 | Creator Mode: a third mode beside Build and Plan (and Make a plugin… in Settings › Plugins and the palette). omp reads ompi's guide and its own docs, writes an ordinary omp plugin in ompi's made-plugins folder and offers it; the card says what it adds and what turning it on means. Turn it on links it, the session starts again when the turn ends, and omp is told whether it loaded and tries it. A plugin can bring views: pages in sidebar tabs that can reach only their own extension. Made plugins say so in Settings › Plugins, with Change it… and Remove with their files; any plugin that fails to load says so in the conversation | [plans/W24-creator-mode.md](plans/W24-creator-mode.md) |
| W25 | Another optimization pass, measured first. A long conversation keeps only the turns near the view in the page, loading them a few per frame and leaving measured space for the rest, so scrolling holds 60 fps at 200 and 1,000 turns (frames of up to 3.3 s before) and the page stays under 3k elements. Closed conversations are let go of: memory no longer grows with every one opened. What is left is in the backlog | [plans/W25-performance.md](plans/W25-performance.md) |
| W26 | An error-handling pass. Every failure ends somewhere on purpose: what leaves a conversation stopped or out of date says so in it, with Restart or Try again; what answers a click is a toast; the rest goes to a log in every build (Settings › About › Log, Copy details). A message to a stopped session starts it again; a missing bridge fails the start at once instead of reaching the model; a frozen window is offered a reload, a crashed one reloads; a store that can't be read is never saved over. A sweep fails each of a session's calls four ways and holds it to four rules, in the suite. What is left is in the backlog | [plans/W26-error-handling.md](plans/W26-error-handling.md) |
| W27 | A Windows compatibility pass: ompi on Windows 10 and 11 does what it does on macOS. omp is found and started without a login shell, with no console windows and its children stopped with it; the window has its buttons and strip; paths are read in both spellings; keys, words and line endings are Windows' own; empty sessions aren't listed; the tests run on Windows in CI and fail the run. What wasn't seen in the window is in the backlog. (W27 first named a larger artifacts system with tabs in an artifact; that is now an exploration, `sidenotes/artifact-tabs.md`) | [plans/W27-windows.md](plans/W27-windows.md) |
| W28 | Where a compaction cuts: a "Kept from here" row sits above the first message the model still sees as it is, and the compaction's own row points to it. Only the newest compaction's cut shows; one that kept nothing has none | `app/utils/omp/transcript.ts` |
| W29 | One row per conversation, its versions, and an outline: the sidebar folds files that went back into one row and opens a conversation where it was left off; versions in other files show at the message, can be switched to, and the earlier ones deleted; the outline replaces Tree and lists a conversation's turns, with Go to message (⌘G). What wasn't seen is in the backlog | [plans/W29-conversations.md](plans/W29-conversations.md) |
| W30 | Right-click menus where they were missing: what can be acted on has its actions on a right-click menu too, rows in dialogs included; then the new session's Continue rows, the side panel's tabs (Close, Close the others, Show in Finder), a diff's hunks, code blocks, inline code, maths and drawings in replies, and Settings › Modes. A table artifact had its own already. Asked for by the user on 11 December ("the lack of use of right click context menus throughout the app … it's uncanny") | `app/utils/menus.ts` |
| W31 | Palettes apart from layouts: a layout (Minimal, Default, Technical) owns no colour; a palette is one flavour of nine colours, chosen for day and for night; the accent overrides the palette's; palettes can be made, exported and imported; Catppuccin's four built in. What wasn't seen is in the backlog | [plans/W31-palettes.md](plans/W31-palettes.md) |

## Before the roadmap

Plans written before items had IDs keep their names: `plans/PLAN.md`, `FUNCTIONAL.md`,
`UI-OVERHAUL.md`, `UI-POLISH.md`, `ARTIFACTS.md`, `QOL1.md`, `QOL1-PATCH1.md`, `PERFORMANCE.md`,
`PERFORMANCE-2.md`.
