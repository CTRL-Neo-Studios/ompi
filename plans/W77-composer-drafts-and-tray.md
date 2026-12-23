# W77 — Composer: drafts that last, one tray, files you can open

Written 22 December 2026. Status: built. [Results and limits](#results-and-limits). Builds on [the composer](W42-composer.md), [mentions](W15-mentions.md), [queue recovery](W73-duplicate-session-and-better-queuing.md) and [attachment delivery](W76-attachment-limits-and-model-context.md).

**What I typed is safe, and I can see at a glance what this message will send.**

## 1. What is wrong today

Seen in the test app on 22 December, or read in the code where it says so.

- **A reload loses the draft.** Typed text, reloaded, empty composer.
- **Closing a tab loses the draft, without asking.** Reopening the tab (⌘⇧T) brings it back empty. `close` in `app/composables/useTabs.ts` asks about taken-back messages, to-do edits, Git edits and terminals, never about typed text, files or pictures.
- **Nothing saves a draft** (code). It is four refs in memory in `app/composables/useSession.ts`. A session that was never sent is saved as an empty tab, so its project choice may go too.
- **Up to seven kinds of row stack above the text** (code): queue, side answer, mode details, warning, scheduled messages, context estimate, attachments. Each has its own look. The estimate and the files it is about are separate rows.
- **`@file` chips don't open** (code). Pasted text and pictures do.
- **Two heights only** (code): short, or 55% of the window.

## 2. What shows, and where

| Thing | Level | Place |
|---|---|---|
| A send that may not have arrived | Needs the user | Above the text, with Check delivery |
| Files, pictures and their size against the model's room | Live, only while attached | The tray |
| A restored draft | Live | The text itself; no notice |
| Earlier drafts, a file's preview | Reference | ↑ in an empty composer; a click on the chip |

## 3. W77.1 — Drafts that last

- Save each session's text, files, folded pastes and pictures shortly after typing stops, and when the window loses focus. Restore them on reload, restart and reopening from a tab or the sidebar. Text goes in a store of its own (`drafts.json`, through `openStore`), so a large draft never rewrites `tabs.json`. Pictures are files beside it, not base64 in JSON.
- Key a draft by session file once it has a saved message, before that by tab. Keep a never-sent session's project and folder with it.
- Closing a tab keeps its draft. No new question on close.
- **↑ in an empty composer** offers the last cleared or closed draft of this project first, then sent prompts as now. Keep 20 per project for 30 days, then delete them and their pictures.
- **Never send twice.** A draft leaves the store when omp confirms receipt, not when Send is pressed. If ompi stops in between, bring it back as *Check delivery*, the state W73 has for this.
- **Never save a secret.** Text starting `/secrets` stays in memory. Drafts are plain text on this computer; say so in Settings › Storage, with Delete saved drafts.
- A missing file stays on its chip as missing, as an attachment check says it today.

## 4. W77.2 — One tray

- One area holds what goes with **this** message: files, pictures, and one right-aligned line for the room left. A file's chip carries its own size and how it goes: `notes.txt ≈23K · full`. The estimate row goes; its popover opens from the room-left line.
- W76's choices (full, progressive, preview, paths only) and refusals open inside the tray, under the chip they are about.
- What isn't about this message leaves the stack: scheduled messages open from the live line as a popover, a goal's or loop's details the same way. The queue keeps its shelf, side answers their card.
- At most one tray and one warning above the text. An empty composer has neither.
- Narrow: chips wrap to two lines, then `+3`.

## 5. W77.3 — Files you can open

- Click an `@file` chip, or a file in the tray, to preview it: text with line numbers and colours, pictures as now, a folder's first entries. Escape returns to the caret, draft untouched. Same preview for a sent message's chips.
- **Send only some lines.** Select lines in the preview, then *Use lines 12–40*. omp doesn't resolve ranges over RPC, so ompi sends those lines as a block that names the file and the range. The chip reads `useTabs.ts 12–40`.
- The excerpt is what the user saw. If the file changed since, say so before sending, as W76 does.
- Reading stays inside what the session may already read. Large and binary files say so instead of opening.

## 6. W77.4 — Any height

- Drag the composer's top edge. ↑ ↓ move it when the handle has focus; double-click returns to automatic. Between the normal minimum and 70% of the window.
- The height is remembered for the app. The corner button stays as the quick way to tall and back.
- The conversation keeps its place while dragging, as it does for questions (W75).

## 7. Decisions

| ID | Proposed | The other way |
|---|---|---|
| W77.D1 | Closing a tab keeps the draft silently | Ask on close |
| W77.D2 | Pictures are saved too | Text and paths only; a restart drops pictures |
| W77.D3 | 20 drafts per project, 30 days | Keep until sent or deleted |
| W77.D4 | Lines are chosen in the preview | Also typed, `@a.ts:12-40` |
| W77.D5 | One height for the app | One per session |

## 8. Order and checks

| Phase | Done when |
|---|---|
| W77.0 | Probe: what a quit, a crash, a hung-page reload and an update each let ompi save; how a file is read for a preview in every folder of a project; how large pasted pictures get |
| W77.1 | A draft with text, a file, a folded paste and a picture survives reload, restart, a killed process, close and reopen, in both editors. Killing ompi between Send and receipt never sends twice. `/secrets` text is not on disk. Two tabs never swap drafts |
| W77.2 | Every W76 choice and refusal works from the tray by mouse and keyboard; nothing else sits above the text |
| W77.3 | The lines the provider receives are the lines shown; a changed file is caught |
| W77.4 | No scroll drift while dragging, at 200 turns, with a question open |
| W77.5 | Four layouts, day and night, 780×560, reduced motion. Typing no slower than W76 (9–18 ms key p95) with saving on. README, catalog §6 and §7.2, roadmap |

**Order:** drafts first. They stop lost work and depend on nothing else here.

### Probe results (W77.0, 22 December)

- **Nothing waits for the page.** A quit and an update's restart go through `ExitRequested`, which closes omp and leaves; a hung page's reload finds its script stuck. So a draft is saved while typing, 400 ms after a pause and at least every 2 s, never on the way out.
- **The store plugin saves a whole file each time.** One file per draft instead, in `drafts/` in ompi's data folder, written beside and renamed (`write_atomic`), so a killed ompi leaves the last whole save and one bad file loses one draft. This replaces `drafts.json` in §3.
- **Pictures are small enough to keep.** The largest of the 8,027 images and files in omp's store on this computer is 1.8 MB.
- **A never-sent conversation without a project loses its empty folder at startup** and gets it back when it opens (`noproject::ensure`), so its draft can return.
- **Reading a file for a preview** goes through the bridge, with omp's rights, as attachments do. The web view gets no command that reads any path.

### Results and limits

**Drafts.** One file per draft in `drafts/` in ompi's data folder, readable only by this user (`src-tauri/src/drafts.rs`, `useDrafts.ts`, `utils/drafts.ts`). Written 400 ms after a pause, at least every 2 s, and at once when a message is handed to omp and when omp has answered. Seen in the test app with a real omp and a local model: text, a file, a folded paste and a picture came back after a reload and after closing and reopening the tab in the Markdown editor. In the plain one, text came back in a conversation without a project whose folder had been deleted. ↑ offered cleared text once and forgot it when sent.

**A stop between Send and omp's answer.** A message omp never got came back under Taken back as *Check delivery*, survived another reload, and returned to the composer with Edit. One omp did get wasn't offered. ompi compares the conversation and the queue with the text it handed over. Slash commands, `!commands`, messages to an agent and scheduled ones don't have this check: a stop in that moment brings their text back as an ordinary draft.

**The tray** is `AttachmentPanel.vue`. Six chips, four in a narrow composer, then a count. With an image or an `@` mention beside a text file, W76's question about unknown cost still comes, now under the chips. Scheduled messages and a goal's or loop's controls are popovers of the live line.

**Previews** read through the bridge (`files.peek`, bridge 30): the first 1 MiB of a text file, pictures up to 8 MiB, a folder's first 200 names, links followed. They need the session running, and show the file as it is now. Other kinds are named, not shown.

**Chosen lines** follow the message as a code block that names the file. Changing the file before sending asks first, and what was sent was what had been shown. The first try let omp attach a second file, because a comment in those lines said `@other.txt`: omp reads every `@path` in a message, code included. An invisible joiner now goes before such an `@` in chosen lines. Folded pastes still behave as in omp's terminal.

**Height.** One height for the app, kept across launches, 48 px to 70% of the window; the conversation stayed at its end while dragging.

**Native window.** Production page, debug host, 60 Hz, one launch: key p95 17 / 13.7 ms at 200 turns and 15 / 15.7 ms while a reply streams (Markdown / plain; W76: 9–18.3), no frame over 34 ms while typing. Draft files were seen appearing on disk while the probe typed. Question scrolling measured 44 ms p95 once and 26–32 ms in three repeats, as in W75. Restoring was seen only in the browser test app, by reloading it, not by quitting the native one. The tray and previews were looked at in Digitization and Technical, not Clean or Minimal. Windows and a real Finder drop weren't tried.

## 9. Left out

A code-block button, `/skill:` in mid-sentence, lists at the caret and saved prompts ([W80](W80-focus-and-saved-prompts.md)). Each stands alone and can follow. Taken-back messages keep their question on close.
