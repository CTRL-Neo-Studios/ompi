# W80 — Focus mode and saved prompts

Written 22 December 2026. Status: proposed, not agreed, not built. Follows [What earns space](W12-focus.md), [the shell](W58-shell.md), [the workspace proposals](workspace-refinements.md) §6 and [the composer](W42-composer.md). Left out of [W77](W77-composer-drafts-and-tray.md), [W78](W78-calmer-workspace.md) and [W79](W79-whats-new-and-quick-looks.md).

**One switch that leaves only the conversation. A prompt worth keeping, kept.** Two parts that don't depend on each other; either can ship alone, or not at all.

## 1. What is there today

**Focus**

- ⌘B hides the sessions and ⌘\ the details. The panel then loses its edge and becomes one sheet.
- What stays: the row of tabs (44 px), the header over the conversation, and the strip of icons at the right (40 px). None of them can be hidden.
- The conversation is centred at reading width already. **Focus mode wins quiet, not room.**
- On macOS the window's three buttons sit in the tab row, and that row is where you drag the window.

**Saved prompts**

- omp already has them: `~/.omp/agent/commands/<name>.md` for you, `.omp/commands/<name>.md` in a project. Each becomes `/<name>`, with an optional description and places for words (`$1`, `$ARGUMENTS`).
- ompi lists them in the `/` menu and the palette. It can't make, change or remove one, and nothing says they exist.
- A running omp doesn't notice a new file until `/reload`.
- ↑ and Ctrl+R already bring back anything you sent in the project.

Counted over the main session files on this computer, 22 December. Only counts were kept.

| What | Count |
|---|---:|
| Prompts sent | 1,538 |
| Texts of 20 characters or more sent word for word in two or more sessions | 12 |
| Longer prompts (40 to 2,000 characters) compared for near-repeats | 856 |
| Groups of near-same prompts across sessions, and the prompts in them | 11, 24 |
| Command files, yours or in a project | 0 |

**What follows:** you rarely send the same longer prompt twice. That may be because nothing helps you keep one, or because you don't need it; the count can't tell. So saved prompts get the smallest version that is complete, on omp's files, with no library to look after.

## 2. W80.1 — Focus mode

- **What goes:** the tabs, the header, the sessions, the strip and the details panel.
- **What stays:** the conversation, the composer, the live line, and everything that needs you: approvals, questions, failures. The browser window stays if it was open.
- **The way in:** a button in the top row, beside the bell; ⌘⇧B; the palette. **The way out:** the same three, and a small button that stays at the window's top right. Escape doesn't leave: it stops the turn, and must mean one thing.
- **Reaching the rest:** the pointer at the top edge brings the tabs and header back over the conversation, at the left edge the sessions. They go when the pointer leaves. Nothing under them moves. Keyboard focus in one brings it too, so Tab never lands on something unseen.
- **Opening something** (an artifact, a commit, the agents) shows the details panel floating over the conversation, as in a narrow window today. Closing it returns to focus.
- **Another session that needs you** still says so, as a notice. One that only finished goes to the bell's list without a notice while you focus.
- **Only over a conversation.** Home and Settings look as usual; back in the conversation, focus is still on. Quitting ends it.
- **The top 44 px stay as empty space** that drags the window, with the window's own buttons in it.

How: focus is one flag over the layout, not a change to it. `showLeft`, `showRight` and `floating` in `app.vue` read it; your saved choices and widths aren't touched, so leaving puts everything back exactly.

Levels (W12): the exit button is the only thing shown all the time, because a way out must be.

## 3. W80.2 — Saved prompts

**Keeping one**

- Right-click a message you sent: **Save as prompt…**. With a draft: **Save this prompt…** in the composer's Options.
- A small dialog: the name, the text, and where: **For me** or **This project**. The project's go in its folder, so they show up in git and reach whoever shares it; the dialog says that.
- Files attached to a message aren't kept, and the dialog says so if there were any. Names written in the text (`@src/a.ts`) are.

**Using one**

- **Saved prompts…** in Options opens a list to search, by name and text. The `/` menu has them too.
- **Choosing one puts its text in the composer, at the caret.** You see it, change it and send it like anything you typed. It isn't sent for you, and what you had written stays.
- With `$ARGUMENTS`, the caret goes there. With numbered places or omp's own template signs, ompi puts in `/<name> ` as today and omp fills it in; ompi doesn't copy omp's rules.
- One marked `side: true` goes in with `?` before it, so it is answered aside, as in omp's terminal.
- A new one works at once, also in sessions already running, because the text is what is sent.

**Changing one:** each row in the list has Edit, Delete (it asks) and Show in Finder. Only files in the two folders above can be changed. Ones from Claude Code's folders or plugins are listed with where they are from.

**Names:** letters, digits and dashes. One that is taken by omp, ompi or a plugin is refused as you type it. A prompt of the project hides yours of the same name, as in omp; the list says so.

## 4. Decisions

| ID | Proposed | The other way |
|---|---|---|
| W80.D1 | Focus mode first, then saved prompts | Prompts first |
| W80.D2 | Build saved prompts, in this small form | Leave them out: the count says you'd rarely use them. ↑ and Ctrl+R stay |
| W80.D3 | Choosing one puts the text in the composer | It sends `/<name>` at once: one step less, but you don't see what goes, and running sessions need a reload |
| W80.D4 | omp's own files, so omp's terminal has them too | ompi's own store: more freedom, a second place to look |
| W80.D5 | In focus, a session that only finished gives no notice | Notices as usual |
| W80.D6 | Edges bring back the tabs and sessions | Only the button and keys: no accidents, but every switch of tab leaves focus |
| W80.D7 | ⌘⇧B | Another key. ⌘⇧F is taken by the sidebar's full width, ⌃⌘F by macOS |

## 5. Order and checks

| Phase | Done when |
|---|---|
| W80.0 | Probe, natively: whether the pointer at the very top and left edge reaches the page or the window's own resize edge; dragging by the empty top; the window's buttons over it; macOS full screen with focus on. In omp: a new file's text sent to a running session, and what the `/` list says of each source |
| W80.1 | Every way in and out, by mouse and keyboard. An approval, a question and a failure while in focus. Opening an artifact, a commit and the agents. The layout before and after is the same, to the pixel, for all four combinations of sidebars. 780×560, reduced motion, four layouts |
| W80.2 | Tests: names (taken, odd characters, upper case), text with front matter, `$ARGUMENTS`, `$1`, `side: true`, the same name in both places, a file changed on disk since it was opened. Save, use, edit and delete one in a browser. **A file of the user's that is overwritten or lost is a release blocker** |
| W80.3 | Tab switch and scrolling against W79, builds run in turn. README, roadmap, catalog |

**Risks**

- Edges that open too easily are worse than none. They need the pointer to rest there a moment, and never open while a button is held or text is being selected.
- Saving a prompt writes a file in a repository. It is only made after the dialog says where, and never over an existing file without asking.

## 6. Left out

- **A line-length or type setting for focus.** The conversation has its reading width.
- **Folders, tags, sync and sharing for prompts.** Files in a repository are already shared.
- **Suggesting prompts to save.** Too few repeats to be right.
- **Forms for numbered places.** omp fills them from the words after `/<name>`.
- **Dimming all but the current paragraph.** It fights with reading code and diffs.
