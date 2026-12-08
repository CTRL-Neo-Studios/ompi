# W15 — `@` mentions — plan

Written 8 December 2026. Status: planned; decisions open (§4); W15.0 probe next.
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space". Backlog:
`sidenotes/missing-features.md` §6.1.

## 1. What it is for

Pointing omp at a file means the paperclip's file dialog, a drop, or typing the path from
memory. A folder can't be picked at all. omp's terminal has a list for it: type `@`, a few
letters, Enter.

## 2. What omp gives a host (19.4.8: source read; to be probed, §6)

**No list over RPC.** No command lists or searches the project's files.

**The list's engine loads in an extension, probably.** omp's terminal list is
`fuzzyFind({ query, path, hidden: true, gitignore: true, cache: true, maxResults: 60, timeoutMs: 1500 })`
from `@oh-my-pi/pi-natives` → `{ matches: [{ path, isDirectory, score }], totalMatches }`. Its
sibling `@oh-my-pi/pi-natives/vcs` loads from ompi's bridge (W10); this entry is not yet tried.
Around it, omp (`autocomplete/mentions/sources/files.ts`):

- shows 25, ranked: the name itself, a name that starts with what is typed, one that contains
  it, then fuzzy; files with uncommitted changes and files the session touched go up;
- with nothing typed, lists the folder as it is on disk (so `node_modules/` and `dist/` show,
  as in the backlog's screenshot); once something is typed, ignored files are left out and
  dot-files are kept;
- with `src/comp`, searches inside `src/`; with `../`, `~/` or `/`, lists that folder;
- puts a path with a space in quotes; picking a folder keeps the list open inside it.

**A mention in a prompt already works over RPC.** ompi's attachments rest on it. omp
(`utils/file-mentions.ts`) finds `@path`, `@"a path"` and `@'a path'` at the start of a word,
drops punctuation after a bare one, and resolves each against the session's folder; one that
doesn't exist stays prose. Then, in a `fileMention` message after the user's
(`files[]: { path, content, lineCount?, byteSize?, skippedReason?: 'tooLarge' | 'binary', image? }`):

| Mentioned | What omp attaches |
|---|---|
| A text file | Its text, cut at omp's read limit; none over 5 MB (`tooLarge`) |
| A picture | The picture, resized; none over 25 MB |
| A video | A sheet of frames |
| Another binary file | Nothing (`binary`) |
| A folder | Its entries with their ages, 500 at most |

**Other kinds of mention** exist in the terminal: `@m:` models, `@chat:`, `@git:`, `@mcp:`,
`@ssh:`, `@s:` secrets, `^`, `#N`. What a prompt over RPC does with them is not checked.

ompi today: two text boxes (plain, and the one that formats Markdown), neither doing anything on
`@`. Attached files are chips above the text, sent as `@path` after it. A sent message has every
mention taken out of its text and shown as a chip (`splitMentions`), so one typed in the middle
of a sentence would leave a hole there. ompi's code has no mention of `fileMention`: what omp
attached, or skipped, never shows.

## 3. Design

By the rule, each thing on its level:

| What | Level | Where |
|---|---|---|
| The list while typing `@` | Part of writing the message | Over the composer, where the `/` list is, only while the word at the caret starts with `@` |
| A mention in a sent message | What the user said | In the message, in place |
| A mention omp didn't read (too large, binary) | Needs the user | Said on that mention, in the message |

### 3.1 The list (W15.1)

- `@` at the start of a word opens it; it follows what is typed and closes on a space, Esc, or
  when the word stops being a mention. ↑ ↓ move, Enter or Tab picks, a click picks.
- A row: a file or folder icon, the name, its folder dimmed after it; a dot on a file with
  uncommitted changes.
- With nothing typed: the files this conversation changed, then the folder's own entries. Typed
  letters search the whole project as omp does.
- Picking a file puts `@path ` in the text. Picking a folder puts `@path/` and lists inside it;
  a space after it mentions the folder itself.
- In both text boxes, and in a subagent's composer.

### 3.2 In the sent message (W15.2)

- A mention typed in a sentence stays where it was, drawn as a path chip. The paperclip's files
  stay as chips above the text, as now.
- A chip says what omp did with it, from the `fileMention` message: "212 lines", "folder, 38
  entries", "too large, not read", "binary, not read". Its menu: Reveal, Copy path.
- A mention of something that doesn't exist is drawn as the text it is.

## 4. Decisions (defaults proposed; say to change)

| # | Question | Default |
|---|---|---|
| W15.D1 | Where the list comes from | omp's own search, through the bridge: the terminal's ranking, ignore rules and cache, and no new code in ompi's host. It needs the session's omp running, which it is while a tab is open. The other way: an index in ompi's host (a walk honouring `.gitignore`, which needs a new Rust dependency), working with no omp |
| W15.D2 | What draws the list | ompi's own list, as the `/` menu is, fed by the word at the caret: one piece for both text boxes. The other way: Nuxt UI's editor mention menu, which covers only the formatting box |
| W15.D3 | A mention while it is being written | Plain text, `@src/app.vue`. The other way: a chip inside the text, which needs the plain box replaced |
| W15.D4 | Folders | Offered, with stepping into them, and attached as omp attaches them: a listing, not the files' contents |
| W15.D5 | The list with nothing typed | This conversation's changed files first, then the folder's entries. The other way: the folder's entries only, as omp's terminal |
| W15.D6 | Models, chats, git refs, secrets and the rest after `@` | Not in W15: files and folders only |
| W15.D7 | The paperclip and dropped files | As now: chips above the text, sent after it |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W15.0 | Probe: (a) `fuzzyFind` from the bridge: does it load, how long cold and warm in this repository with its `node_modules`, what it leaves out; (b) over RPC with a local model, the `fileMention` entry for a text file, a picture, a folder, a quoted path, a path with `:12-40`, a missing path, a file over 5 MB; (c) whether a steer and a follow-up resolve mentions too; (d) what `@m:…` and `@git:…` do in an RPC prompt | Findings in §6; the design corrected |
| W15.1 | The list: a bridge op for the search; the word at the caret, and putting the pick in its place, for both boxes; keys and mouse | Unit tests for the word at the caret and the replacement; contract test for the op; e2e: `@ap`, pick a file, pick into a folder, send |
| W15.2 | Sent messages: mentions in place, what omp did with each | Unit tests for the message's parts and the chip's words; e2e: a file, a folder and a too-large file in one sentence |
| W15.3 | The `/` list and the `@` list never both open; subagent composer; backlog and docs | e2e: `/` then `@` in one message |

## 6. Findings

None yet: W15.0 fills this.

**Not in W15:** the other kinds of mention (§2); an inline `#N` marker for pasted pictures
(backlog §6.2); the choice on pasting long text (§6.3); a suggested next prompt (§6.4).
