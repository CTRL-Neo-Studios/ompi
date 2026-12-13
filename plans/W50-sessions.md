# W50 — Sessions — plan

Written 12 December 2026. Status: built 12 December (W50.0–W50.5); decisions agreed as
proposed; changes from the design are in §6.
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space".
Asked for by the user on 12 December, choosing from the catalog's "Sessions" (row 5, §5, and
§7.4 of `sidenotes/missing-features.md`): search all sessions by their text; export, share and
copy a session as buttons; pins, moving a session to another project, unfinished sessions,
storage cleanup.

## 1. What it is for

ompi lists, opens, forks, renames, deletes and rewinds sessions, but a session can only be found
by its title among the newest 300 in the palette, and only the open one can be moved. Nothing
says a closed session stopped halfway, nothing keeps the sessions one comes back to at the top,
and what omp does with a session as a whole (export it as a page, share a link, copy it as
text, clean old ones away) is commands to type, or omp's terminal alone.

## 2. What there is

### 2.1 In ompi

- **The index** (`src-tauri/src/sessions.rs`): every `*.jsonl` under `~/.omp/agent/sessions/`,
  read from its first two lines (title, header: id, cwd, parent, fork) and its end (the last
  message's time, the last prompt), cached by length and mtime; kept current by a folder watcher.
  424 files, 2.4 GB here.
- **The sidebar** (`AppSidebar.vue`): projects, each with its conversations, newest first; a row
  shows a spinner while it runs, a dot while it waits, "Finished" while unread (W48), else its
  age; its menu has Rename, Show in Finder, copies, versions, Forked from, Delete.
- **Search** in the sidebar opens the palette; its "Open session…" lists the newest 300
  conversations by title.
- **Move**: Move to another folder… on the open session sends `/move` (W16).
- **Command output** (`session-state.ts`): a slash command's `command_output` text becomes a row.

### 2.2 In omp (19.5.1; source read 12 December, `gc` run as a dry run)

- **`/export [--themes] [path]`** writes the session as one HTML file and answers `Session
  exported to: <path>`; a relative path is from omp's folder, so a host gives an absolute one.
- **`/share`** uploads an encrypted copy to `share.serverUrl` (`https://my.omp.sh/s` by default;
  a secret gist with `share.store: gist`), the key in the link's `#fragment`, and answers `Share
  URL: <link>`; secrets are redacted when `share.redactSecrets` is on. It needs the network.
- **`/dump`** answers with the whole transcript as text (no clipboard over RPC), and also writes
  the last model request to a temp file; `/dump all` and `/dump anon` write zips.
- **Pins:** `/pin` and `/unpin` (RPC) toggle a session in `<agentDir>/session-pins.json`, a JSON
  array of session ids, written atomically under a lock; omp's own picker lists pinned first. No
  file here yet (nothing pinned). No frame says a pin changed.
- **Unfinished sessions:** omp's picker reads the last `message` entry in the file's last 32 KiB:
  an assistant message stopped by `error` → error, by `aborted` → aborted, by `length` or
  holding a tool call → interrupted; a tool result → interrupted; a user message → pending (no
  reply); else complete. Nothing is stored; a host reads it the same way.
- **Moving:** `/move <path>` (RPC) moves the session file and its artifacts to the new folder's
  bucket and rewrites the header's `cwd`, refusing while another omp holds the session. Doing it
  by hand isn't safe (leases, the title slot, `history.db`); a closed session moves by starting
  omp on it and sending `/move`.
- **`omp gc [--json] [--apply]`**: a dry run by default. It deletes unreferenced blobs, archives
  cold sessions (gzipped to `~/.omp/archive/sessions/`, not deleted; the newest 20 overall and
  10 per folder kept, and none that is pending or interrupted), checkpoints its databases'
  write-ahead logs, and optionally removes stale markers, strips replay state and compresses.
  Keys `gc.*` (archive after 30 days, …). Here: 160 blobs (69 MB) and 7 sessions to archive.
- **Search:** omp has none over RPC or the CLI. Its terminal picker filters a bounded scan of
  each file (the first 4 KiB and last 32 KiB); `history.db` has a full-text index of prompts
  only.

## 3. Design

| What | Level | Where |
|---|---|---|
| Sessions found by their text | Reference, asked for | The palette (⌘K, Search): "In conversations", as you type |
| A pinned session | Reference | First in its project's list, with a pin |
| A closed session that stopped halfway | Reference | A muted word in its row, in place of its age: Stopped, Failed, Cut off, No reply |
| Export, share, copy as text | Reference, asked for | The session's menu (its row, the header's title menu) |
| A link shared | Needs the user | A dialog with the link and Copy, after saying what is uploaded and where |
| Storage | Reference | Settings › Storage |

Drawn in [mockups/W50-sessions.svg](mockups/W50-sessions.svg).

### 3.1 Search by text

- The palette, opened from Search or ⌘K, keeps its groups; from the third letter typed it adds
  "In conversations": up to 20 sessions whose prompts or replies hold the words, each with its
  title, its project, the line that matched with the words marked, and its age. Choosing one
  opens the session at that message (the outline's jump, W11).
- What is searched: what the user wrote and what omp replied, not tool output, thinking or
  attachments (W50.D2). Words match in any order, case aside; a phrase in quotes as written.
- Rust reads the text of each session once, keeps it in memory keyed by file length and mtime
  as the index is, and searches it there; the first search builds it, saying "Reading
  sessions…" while it does.

### 3.2 Export, share, copy as text

On a session's menu (its sidebar row, the header's title menu) and the palette's "This session":

- **Export as a page…** asks where (a save dialog, `omp-session-<title>.html` offered), sends
  `/export <path>`, and says "Exported" with Show in Finder.
- **Share a link…** first says what happens: an encrypted copy goes to `my.omp.sh` (or the
  configured server or gist), anyone with the link can read it, secrets are or aren't redacted
  (as `share.redactSecrets` is). On Share it sends `/share`, then shows the link with Copy and
  Open.
- **Copy as text** sends `/dump` and puts the transcript on the clipboard, saying "Copied".
  The temp file `/dump` also writes is said in the toast, as omp says it may hold secrets.
- Their answers don't become rows in the conversation: ompi takes them (`Session exported to:`,
  `Share URL:`) and says them in the toast or dialog.
- A closed session's row runs them by starting omp on it in the background (no tab), sending
  the command, and closing it again (W50.D3).

### 3.3 Pins

- **Pin** and **Unpin** on a session's menu. A pinned session is first in its project's list
  with a small pin, and first in Home's Recent.
- ompi writes `session-pins.json` as omp does (an array of ids, written to a temp file and
  renamed), so omp's own picker agrees; it reads the file with the index and when it changes.

### 3.4 Moving a closed session

- **Move to another project…** on any session's row: a folder dialog, then `/move <folder>` in
  the open session's omp, or in one started in the background for a closed session. The row
  goes to the other project; a refusal (another omp holds it) is said in omp's words.

### 3.5 Unfinished sessions

- Rust reads each session's end as omp's picker does (§2.2) and the index carries `ended:
  'error' | 'aborted' | 'interrupted' | 'pending'` for those that didn't complete.
- A closed session's row shows, muted, in place of its age: **Failed** (error), **Stopped**
  (aborted), **Cut off** (interrupted), **No reply** (pending); its tooltip says what it means
  and when. A running, waiting or unread session shows those instead (W48).

### 3.6 Storage

- **Settings › Storage**, a new section: how much omp's sessions, archive and blobs take; what
  `omp gc` would do, in words ("160 pictures nobody uses, 69 MB; 7 sessions older than 30 days
  archived, kept compressed in ~/.omp/archive"); **Clean up** runs `omp gc --apply` and says
  what it did; the `gc.*` keys that matter as fields (archive after N days, keep the newest N
  overall and per folder, remove unused pictures).
- Archived sessions leave the sidebar, which says nothing of them (W50.D7).

## 4. Decisions (proposed, waiting for the user)

| # | Question | Proposed | The other way |
|---|---|---|---|
| W50.D1 | Where search lives | The palette, as you type: "In conversations" | A Search view of its own, with filters (project, date, who wrote it) |
| W50.D2 | What is searched | What the user wrote and omp replied | Everything in the file: tool output, thinking, attachments' text |
| W50.D3 | A closed session's export, share, copy and move | omp started on it in the background, then closed | Only for an open session: the menu opens it first |
| W50.D4 | Where pins live | omp's `session-pins.json`, written by ompi as omp writes it, so both agree | ompi's own list |
| W50.D5 | Sharing | Always asks first, saying where the copy goes and who can read it | Shares at once, the link in a toast |
| W50.D6 | Unfinished marks | All four: Failed, Stopped, Cut off, No reply | Failed only |
| W50.D7 | Archived sessions | Not listed; Settings › Storage says how many and where | A list of archived sessions, each one brought back |
| W50.D8 | Trying share | In W50.0, once, on a throwaway session with nothing private in it | Not run before it ships |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W50.0 | Probe on a throwaway session and a copy of the agent folder: `/export <abs path>`, `/dump` and (by W50.D8) `/share` over RPC, their `command_output`; `/pin` writing `session-pins.json` and its lock's name; `omp gc --agent-dir <copy> --json --apply` and what it archives; how long reading 2.4 GB of sessions' text takes and how much memory it holds | §6 |
| W50.1 | Unfinished marks and pins: the index's `ended` and `pinned`, the rows, Pin and Unpin | Rust tests on the tail reading; unit tests on the sorting; the harness |
| W50.2 | Search: the Rust text cache and search, the palette's group, opening at the message | Rust tests (words, phrases, case); the harness with sessions holding known words |
| W50.3 | Export, share, copy as text: the menus, background omp for closed sessions, the dialog and toasts | The harness: export to a file, copy, share once (W50.D8) |
| W50.4 | Moving a closed session | The harness: a closed session moved to another project |
| W50.5 | Settings › Storage | The harness against a copied agent folder |
| W50.6 | README, the backlog | The full checks |

**Not in W50:** importing Claude Code or Codex sessions; `--restore`; `/clear` and `/fresh`;
`omp mv` of a whole project; a list of archived sessions (W50.D7).

## 6. Findings

**W50.0, the probe** (omp 19.5.1, a throwaway session with nothing private, an empty agent
folder; the share link went to my.omp.sh once, W50.D8):

- `/export <abs path>` → `command_output` "Session exported to: <path>", `agentInvoked:false`.
  But omp splits `/export`'s argument on spaces ("paths containing spaces were never
  supported"), so a path like `~/WebStorm Projects/x.html` fails with its usage line. RPC has a
  request of its own, `{type:"export_html", outputPath}` → `{path}`, which takes any path:
  ompi uses that, and no command output is involved.
- `/share` → "Share URL: https://my.omp.sh/s/<id>#<key>" in about two seconds.
- `/dump` puts the whole request first: the system prompt, the tool definitions, then the
  messages. Not what "Copy as text" means, and it carries everything the prompt holds. Copy as
  text reads the file instead (Rust `session_text`): the title, then what the user and omp
  said, as Markdown. No omp is started for it.
- `/pin` writes `~/.omp/agent/session-pins.json` (a JSON array of ids) beside
  `session-pins.json.lock`, whatever `PI_CODING_AGENT_DIR` says; `/unpin` leaves `[]`. The probe
  left `[]` in the real file. ompi writes the same file (tmp + rename) without taking the lock
  (a `shortcut:` in `sessions.rs`).
- `omp gc --agent-dir <copy> --apply` on a 228 MB copy (3 session folders and the blobs):
  nothing archived (the 4 sessions recent, "active"), and no blob deleted though 2,441 of 2,442
  were unreferenced in the copy: gc seems to spare recent blobs [inference]. The JSON report's
  fields are those §2.2 lists; `--apply` adds `archived`, `deleted`. The harness's own agent
  folder was cleaned for real from Settings › Storage: 20 unused files, 1.7 MB, deleted.
- Reading what was said: 114 top-level session files (1.89 GB; agents' files one folder deeper
  aren't listed and aren't searched) hold 12,489 messages, about 8 MB of text. The first search
  takes 0.2 s in a release build with the files in the OS cache (0.8 s debug), then 2–8 ms; a
  non-ASCII word 27 ms. After a restart with a cold disk cache, the first search will be slower
  [unmeasured].

**Changes from the design:**

- Copy as text reads the file (above), and so needs no omp, open or closed.
- A Share button's `/share` is answered to the button only while it waits (`sharing` in the
  session's state); a `/share` the user types is answered in the conversation as before.
- The link shows in a dialog with Copy link and Open.
- Pins are per conversation: a conversation is pinned if any of its files is, and Unpin removes
  every file's pin.

**Seen in the harness (gemma4):** a Stopped mark on two closed sessions; Pin moving a session to
the top of No project with its pin; "In conversations" for a word and for a quoted phrase, and
opening a closed session from it; Export as a page for an open session (a path with spaces) and
a closed one (a background omp); Copy as text; Share's question (cancelled, not sent again);
moving a closed session from No project to the workspace; Settings › Storage, its report and
Clean up. Not seen: Failed, Cut off and No reply marks; the header's and the palette's items
(the same list as the row's); the Archived row with an archive present.
