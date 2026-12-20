# W15 — `@` mentions — plan

Written 8 December 2026. Status: **done**, 8 December 2026 (§6). Decisions taken (§4, the defaults).
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space". Backlog:
`sidenotes/missing-features.md` §6.1.

## 1. What it is for

Pointing omp at a file means the paperclip's file dialog, a drop, or typing the path from
memory. A folder can't be picked at all. omp's terminal has a list for it: type `@`, a few
letters, Enter.

## 2. What omp gives a host (19.4.8: source read, and probed, §6)

**No list over RPC.** No command lists or searches the project's files.

**The list's engine loads in an extension** (probed). omp's terminal list is
`fuzzyFind({ query, path, hidden: true, gitignore: true, cache: true, maxResults: 60, timeoutMs: 1500 })`
from `@oh-my-pi/pi-natives` → `{ matches: [{ path, isDirectory, score }], totalMatches }`: paths
relative to `path`, a folder's ending in `/`. Around it, omp
(`autocomplete/mentions/sources/files.ts`):

- shows 25, ranked: the name itself, a name that starts with what is typed, one that contains
  it, then fuzzy; files with uncommitted changes and files the session touched go up;
- with nothing typed, lists the folder as it is on disk (so `node_modules/` and `dist/` show,
  as in the backlog's screenshot); once something is typed, ignored files are left out and
  dot-files are kept;
- with `src/comp`, searches inside `src/`; with `../`, `~/` or `/`, lists that folder;
- puts a path with a space in quotes; picking a folder keeps the list open inside it.

**A mention in a prompt already works over RPC**, in a new message only (§6). ompi's attachments
rest on it. omp (`utils/file-mentions.ts`) finds `@path`, `@"a path"` and `@'a path'` at the
start of a word, drops punctuation after a bare one, and resolves each against the session's
folder; one that doesn't exist stays prose. Then, in one `fileMention` message right after the
user's, streamed live and saved
(`files[]: { path, content, lineCount?, byteSize?, skippedReason?: 'tooLarge' | 'binary', image? }`):

| Mentioned | What omp attaches |
|---|---|
| A text file | Its text, cut at omp's read limit; none over 5 MB (`tooLarge`) |
| A picture | The picture, resized; none over 25 MB |
| A video | A sheet of frames |
| Another binary file | Nothing (`binary`) |
| A folder | Its entries with their ages, 500 at most |

**Other kinds of mention** exist in the terminal: `@m:` models, `@chat:`, `@git:`, `@mcp:`,
`@ssh:`, `@s:` secrets, `^`, `#N`. Over RPC they do nothing: they stay in the text (§6).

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
- In both text boxes. In a steer, a follow-up and a subagent's composer the list works too, but
  omp doesn't read what such a message mentions (§6): the model gets the path as text and can
  read it itself. The chip says so (§3.2).
- Only what omp resolves is offered: no `:12-40` line ranges.

### 3.2 In the sent message (W15.2)

- A mention typed in a sentence stays where it was, drawn as a path chip. The paperclip's files
  stay as chips above the text, as now.
- A chip says what omp did with it, from the `fileMention` message: "212 lines", "folder, 38
  entries", "too large, not read", "binary, not read"; in a steer or a follow-up, "path only:
  sent while omp was working". Its menu: Reveal, Copy path. The paperclip's chips say the same.
- A mention of something that doesn't exist is drawn as the text it is.

## 4. Decisions (defaults taken 8 December 2026)

| # | Question | Default |
|---|---|---|
| W15.D1 | Where the list comes from | omp's own search, through the bridge: the terminal's ranking, ignore rules and cache, and no new code in ompi's host. It needs the session's omp running, which it is while a tab is open. The other way: an index in ompi's host (a walk honouring `.gitignore`, which needs a new Rust dependency), working with no omp |
| W15.D2 | What draws the list | ompi's own list, as the `/` menu is, fed by the word at the caret: one piece for both text boxes. The other way: Nuxt UI's editor mention menu, which covers only the formatting box |
| W15.D3 | A mention while it is being written | In the Markdown composer, picking a file or folder shows a compact `@name` chip. Hover for the path. Typing after a folder continues inside it; Space accepts the folder. Copy and send keep the full reference. The plain composer shows the literal text. |
| W15.D4 | Folders | Offered, with stepping into them, and attached as omp attaches them: a listing, not the files' contents |
| W15.D5 | The list with nothing typed | This conversation's changed files first, then the folder's entries as omp's search lists them: ignored folders such as `node_modules/` left out (§6). The other way: the folder's entries only, as omp's terminal |
| W15.D6 | Models, chats, git refs, secrets and the rest after `@` | Not in W15: files and folders only |
| W15.D7 | The paperclip and dropped files | As now: chips above the text, sent after it |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W15.0 | Probe: (a) `fuzzyFind` from the bridge: does it load, how long cold and warm in this repository with its `node_modules`, what it leaves out; (b) over RPC with a local model, the `fileMention` entry for a text file, a picture, a folder, a quoted path, a path with `:12-40`, a missing path, a file over 5 MB; (c) whether a steer and a follow-up resolve mentions too; (d) what `@m:…` and `@git:…` do in an RPC prompt | Done, §6 |
| W15.1 | The list: a bridge op for the search; the word at the caret, and putting the pick in its place, for both boxes; keys and mouse | Done, §6 |
| W15.2 | Sent messages: mentions in place, what omp did with each | Done, §6 |
| W15.3 | The `/` list and the `@` list never both open; subagent composer; backlog and docs | Done, §6 |

## 6. Findings

**Probe, 8 December 2026.** omp 19.4.8, `ollama/gemma4`, a throwaway extension and scripts on
`test/omp-rpc.ts` (not kept).

- **(a) The search.** `fuzzyFind` imports in an extension at once (omp has it loaded). In this
  repository (1,599 entries once ignored ones are left out): 7 ms cold, 1–2 ms warm. `ap` → 378
  matches, best first `app/`, then `.agents/skills/tauri/api/`, `app/app.config.ts`,
  `app/app.vue`, `app/components/AppSidebar.vue`; `compv` → `Composer.vue`,
  `ComposerEditor.vue`. Ignored files are left out (`node_modules` → nothing), dot-folders are
  in (`.github/`, `.agents/`). An empty query lists the top folders first (`.agents/`,
  `.github/`, `app/`, `plans/`…), usable as the "nothing typed" list. Searching in `app/` gives
  paths relative to it. omp's source clone (12,206 files): 35 ms cold, 3 ms warm; `~/Documents`,
  not a repository: 697 ms cold. The home folder itself gives nothing, at once, whatever the
  timeout; a folder that doesn't exist throws "Native directory scan failed".
- **(b) What a prompt attaches.** One `fileMention` message after the user's, its files in the
  order first mentioned, each once by its exact text; `message_start`/`message_end` frames for
  it come live, and `get_messages` and the session file have it. ompi parses it today as an
  unknown role and drops it.

  | Mentioned | Attached |
  |---|---|
  | `@notes.txt`, and `@notes.txt,` | `{ path: 'notes.txt', lineCount: 2, content: '[notes.txt#0127]\n1:one\n2:two' }`: omp's numbered lines |
  | `@"with space.txt"` | The same, path without quotes |
  | `@docs` and `@docs/` | Both, separately: `{ lineCount: 3, content: 'a.md\nb.md\ninner/' }` (no ages for files just made) |
  | `@pic.png` | `image: image/webp`, resized; `content` notes the size it is shown at |
  | `@big.txt` (6 MB) | `{ byteSize: 6291456, skippedReason: 'tooLarge', content: '(skipped auto-read: too large, 6.0MB)' }` |
  | `@bin.dat` | `{ byteSize: 6, skippedReason: 'binary' }` |
  | `@missing.txt`, `@long.txt:12-40` | Nothing: prose. A line range doesn't resolve over RPC |
  | `me@me.txt`, `x@notes.txt` | Nothing: not at the start of a word |
- **(c) A steer and a follow-up** with `@long.txt` and `@docs/a.md` attached nothing: omp reads
  mentions only in a prompt that starts a turn. ompi's paperclip has the same gap today. A
  subagent's message is not probed; it goes by `irc`, not a prompt, so the same is expected.
- **(d) `@m:gemma4 @git:main @chat:x ^notes #1`** stayed text: no model change, no entry.

**Not in W15:** the other kinds of mention (§2); an inline `#N` marker for pasted pictures
(backlog §6.2); the choice on pasting long text (§6.3); a suggested next prompt (§6.4).

**Design corrected:** a steer's, a follow-up's and a subagent message's mentions are paths
only, and their chips say so (§3.1, §3.2); no line ranges; the empty list leaves ignored
folders out (W15.D5).

**W15.1, done the same day.** Bridge 14, capability `files`: `files.find { query }` runs omp's
`fuzzyFind` in the session's folder (`src/comp` inside `src/`) and returns
`{ matches: [{ path, dir }] }`, paths from the session's folder. `utils/omp/mentions.ts`
(unit-tested): `mentionAt` (the mention at the caret: after a space, a bracket or a quote;
quoted ones until their closing quote), `mentionTail` and `fitBefore` (picking with the caret
back inside a mention replaces the whole word, without a doubled space), `mentionText`
(`@path `, `@path/` for a folder, quoted when the path has a space), `rankFiles` (omp's tiers:
the name, its start, a part, else omp's order; uncommitted files first among equals; with
nothing typed this conversation's files first; 25 rows). The composer draws the list where the
`/` list is, never both; each box reports the text before its caret (the plain one on key-up,
click and change, the Markdown one from its selection); a dot marks uncommitted files, from one
Git status read each time the list opens. Contract test: a folder listed inside, its ignored
`node_modules` left out, a file found by name, nothing for nonsense. e2e, gemma4: `look at @no`
listed `notes/`, `notes.md`, `notes.txt`; ↓ ↓ Enter wrote `@notes.txt `; `@do` Tab wrote
`@docs/` and listed `a b.md` and `guide.md` inside it; Esc closed the list and typing brought
it back; a click on `a b.md` wrote `@"docs/a b.md" `; sent, omp attached `notes.txt`,
`docs/guide.md` and `docs/a b.md` and left the unfinished `@guid` as text. In the plain box the
same, and with the caret moved back to `see @d|ocs/guide.md then`, picking replaced the whole
mention. As expected until W15.2, the sent bubble still lifts the mentions out of the sentence
("look at and also @guid").

**W15.2, done the same day.** omp's `fileMention` message is parsed (`schema.ts`, keeping each
file's path, what it was, and its line count, not its contents) and goes with the user message
before it as `read`. The paperclip's files are now only the message's last paragraph when it
holds mentions alone (`splitAttachments`); mentions written in the text stay in place
(`mentionPieces`, omp's rules: the start of a word, quotes, trailing punctuation left out, a bare
word needs a `/` or `.`). Each becomes a `MentionChip`: a file or folder icon, the name, and
what omp did: "212 lines", "folder, 3 entries", "picture", "too large, not read" and "binary,
not read" in the warning colour; a path omp didn't resolve stays text; in a message omp read
nothing of (a steer, a follow-up), "not read", its title saying why. Its menu: Reveal, Copy
path. In the Markdown bubble a chip goes in as inline code marked like maths
(`bubbleMarkdown` → `markdown-visuals.ts` `MENTION` → `OmpCode`), so code the user wrote stays
code; the plain bubble draws pieces. Whether a read file is a folder is guessed from its text
(omp doesn't say; `readKind`, marked `ponytail:`). e2e, gemma4: "Files: @notes.txt, the folder
@docs/ and @big.txt, not @missing.txt." drew `notes.txt 1 line`, `docs folder, 2 entries`,
`big.txt too large, not read` in place and `@missing.txt` as text; the chip's menu had Reveal in
Finder and Copy path; a steer "Also mention @notes.txt" drew `notes.txt not read`; both survived
a reload; the plain bubble and dark mode drew the same. Not seen: the paperclip's files, which
use the same chip (the file dialog can't be driven in the harness).

**W15.3, done the same day.** The two lists never open together: `/` lists only while the whole
message is one word starting with `/`, and the `@` list only when that list is empty, so
`/commit only @gui` lists the commands, then after Tab the files (e2e). The new-session hints
add "@ files". A message to an agent draws its mentions as chips too (`UserText`, shared with the
plain bubble), "not read", since such a message is no prompt. The agent composer's `@` list
searches the session's folder (e2e: `@gui` → `docs/guide.md` while an agent ran). Backlog §6.1
rewritten. Fixed on the way:

- **The Markdown box's placeholder** stayed at the first one: UEditor sets it once. A function
  now gives it, redrawn on a change (e2e: "Steer the current turn…" in the session, "Message
  sleep-test-task…" with the agent open, back on Esc). The W10.3 note about it is answered.
- **Two "waiting" lines in an agent's thread** (the user's report): the `wait` row said "Waiting"
  and the status line under it "Waiting for a message", while the agent waited on its own
  `sleep 150` job, and the row before read "Ran sleep 150". Now a call that went to the
  background reads "Started sleep 150 in the background"; a wait on commands reads as them
  running, "Running sleep 150" (several: "Running 3 jobs · 1 done"); on agents, "Waiting on
  Alpha"; a wait read from a session file, with no report yet, names the jobs its agent started
  and hasn't seen end (`transcript.ts` `markWaits`, unit-tested); the status line under a thread
  that ends on a running row is left out; an agent's one-line state says "Waiting", not "Waiting
  for a message", which omp's progress can't tell. e2e: "Started sleep 90 in the background"
  and "Waited for sleep 90 · still running" in an agent's thread; an agent running `sleep 120`
  showed one "Running sleep 120" row and no status line. A saved wait still waiting was not
  caught live (gemma's returned at once); the unit test covers it.
