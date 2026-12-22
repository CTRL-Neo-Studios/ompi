# W79 — What's new, and quick looks

Written 22 December 2026. Status: proposed, not agreed, not built. Follows [What earns space](W12-focus.md), [notifications](W60-top-row-and-notifications.md), [the workspace proposals](workspace-refinements.md) §5 (Peek) and [W78](W78-calmer-workspace.md), which left both out.

**Come back and see where new work starts. Point at a file and see it.** Two parts that don't depend on each other; either can ship alone.

## 1. What is there today

- **Coming back lands at the end.** A conversation left at its end follows new output, so after an hour away you see the last lines and scroll up to guess where the new part starts.
- **ompi knows which *other* sessions finished** (`unread` in `useNotifier.ts`: the dot in the sidebar and tabs). For the session in front it says nothing, also when the window was in the background the whole time.
- **A file named in a reply is not a link.** `src/foo.ts:42` is plain code, and a Markdown link to a file is blocked (`linkAction`). Only artifacts, web links and pull requests open.
- **The pieces for a look exist**: `FilePreview.vue` with the bridge's `files.peek`, the commit and pull request tabs, and hover cards on the top tabs that read only what is already loaded.

Counted over the main session files on this computer, 22 December. Only counts were kept.

| What | Count |
|---|---:|
| Replies with text | 14,521 |
| Replies naming a file that exists now, by its path | 2,817 |
| File-like names in replies | 12,517 |
| … that exist as written | 5,516 |
| … short names matching exactly one file omp touched in that session | 2,558 |
| … matching several | 558 |
| … matching nothing | 3,885 |
| Commit-like names, and those git confirms | 440, 331 |
| Links to a GitHub pull request or issue | 24 |
| Turns, and those longer than 5 minutes | 3,752, 1,926 |

What follows from that:

- **The marker matters most.** Half of all turns run over 5 minutes, long enough to leave.
- **Files are worth it, commits are cheap, pull requests aren't worth a card.** See W79.D5.
- **About two in three file names can be links.** The rest stay plain code. A link that leads nowhere is worse than none.

## 2. W79.1 — New since you left

**Away** means the window wasn't focused, or another tab was in front, for at least a minute. Something must also have happened: a reply finished or failed, or omp asked a question.

- **A thin line in the conversation**, `New since 14:32`, above the first block that came after you left. If a reply was under way when you left, the line goes above that reply.
- **The view doesn't move.** If you were at the end you are at the end; if you were reading further up you are still there.
- **While the line is above the view**, a small button sits beside the existing arrow to the end: `↑ New since 14:32`. It goes to the line. It leaves once you have been there. The palette gets **Go to what's new**.
- **With two or more replies**, the line also adds them up: `New since 14:32 · 3 replies · 5 files changed · bun test failed`. It uses the same functions as a turn's own line (`reviewFiles`, `reviewChecks`). With one reply it says only the time, as that turn's line has the rest.
- **It stays until you send a message or leave again.** Not on a timer: reading takes as long as it takes.

Levels (W12): the button is live, shown only while true. The line is part of the conversation. No toast, sound or new badge; W60 already covers those.

How: note the last entry and the time as you leave, per open session, in memory. The line is placed by entry, so compaction and older pages loading don't move it. If a rewind or branch switch removes the entry, the line goes. Quitting ompi forgets it, as it does `unread`; the sessions it runs stop then too.

**What it can't know:** ompi visible on a second screen but not focused counts as away, though you may have watched. This is why the line never moves the view.

## 3. W79.2 — Files in replies are links

Before anything can be previewed on hover, it has to be something you can open.

- Inline code that names a file becomes a link when ompi is sure which file: it exists as written, in the project's folders, or it is a short name that matches exactly one file omp touched in this session. Several matches or none: plain code, as now.
- A Markdown link to a file follows the same rule in place of being blocked.
- **Click** opens the file in `FilePreview`, at its line for `foo.ts:42` or `foo.ts:42-60`. **Right-click**: Open, Show in Git if it has changes, Show in Finder, Copy path.
- It keeps the look of code, with a quiet underline as artifacts have. A paragraph with six file names must not turn into six chips.
- Names are looked up once a reply has finished, for the blocks on screen, together in one call (`files.which`, bridge 31), and kept for the session. Nothing is looked up while text streams.
- Only the project's folders and files omp touched. A reply can't turn any path on the disk into something that is read on hover.

## 4. W79.3 — A look at a file

- Rest the pointer on a file link for 400 ms: a card with its name, folder, and about 12 lines with their numbers and colours, around the named line or from the top. A picture shows small. If omp changed the file in this session: `+4 −2`.
- The same card on the file chips in your sent messages.
- **Not on tool rows, the changed-files list or the sidebar.** They are dense and the pointer crosses them all the time; each already opens on a click.
- The card reads a small part of the file (`files.peek` gets a range), as it is now. If the file is gone it says so.

The card's manners, for files and commits:

- One at a time. None while scrolling, while a menu or dialog is open, or while a button is held.
- The pointer can move into it. Escape, scrolling or leaving closes it, and that Escape doesn't stop the turn.
- Keyboard focus on a link shows it too. It never takes focus.
- **Nothing is only in the card.** Everything in it is a click away as well.
- One card for the whole window, as there is one right-click menu (`v-menu`), so a long conversation doesn't mount a popover per name.

## 5. W79.4 — A look at a commit

- A name of 7 to 40 hex characters that git confirms in this session's repository becomes a link; a click opens its tab, as **Show commit** on a tool row does.
- The card: subject, author, when, and `4 files +120 −30`. Read from the local repository, never the network, and kept, as a commit doesn't change.

## 6. Decisions

| ID | Proposed | The other way |
|---|---|---|
| W79.D1 | The marker first, then files, then commits | Previews first |
| W79.D2 | Coming back doesn't move the view; a button goes to the new part | Open at the line |
| W79.D3 | Away starts at one minute | Any switch away, which would put a line in after every glance at another window |
| W79.D4 | The line's sum is counted, not written | A model writes a summary: reads better, costs money and can be wrong |
| W79.D5 | No card for pull requests: 24 links in 14,521 replies, and each look would ask GitHub. The link keeps opening its tab | A card from what ompi has already loaded, else nothing |
| W79.D6 | A file click opens the preview in ompi | Opens your editor. **Open in** in the header stays for that |

## 7. Order and checks

| Phase | Done when |
|---|---|
| W79.0 | Probe, natively: when WKWebView says the window lost and regained focus (another app, Space, minimised, sleep); how long `files.which` takes for 50 names in this repository and a large one; how fast a first card opens |
| W79.1 | Tried: left for less and more than a minute; at the end and further up; one reply and several; left mid-reply; a question and a failure; compaction, rewind and a reload while away; two tabs. The view never moves |
| W79.2 | Tests: as written, short, several, none, with lines, with spaces, outside the project, deleted since, several folders, Windows paths. A wrong link is a release blocker |
| W79.3–4 | Mouse and keyboard, four layouts, day and night, 780×560, reduced motion. Escape with a card open and a turn running stops nothing |
| W79.5 | Scrolling, tab switch and opening a long session against W78, builds run in turn. README, roadmap |

**Order:** W79.1 needs no bridge change and helps on half of all turns. W79.2 comes before W79.3, because a look needs a link. W79.4 is small once W79.3 is there.

**Risks:** `files.which` reads the disk for names a model wrote, so it is limited to the project and what omp touched, and to one call per finished reply. Links in every reply add work to the busiest view in the app; W79.5 stops the release if scrolling gets slower.

## 8. Left out

- **Hover on tool rows, issues, web links and sessions.** Rows open already, web pages would mean fetching them, and tabs have their own card.
- **Pinning a look into the side panel** (Peek → Dock in the workspace proposals). A good next step if the looks get used.
- **What's new across all sessions.** The bell's list and the dots do that.
- **Focus mode**, dictation and saved prompts: separate items.
