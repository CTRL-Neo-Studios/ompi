# W42 — The composer: the rest of omp's — plan

Written 12 December 2026. Status: built 12 December; seen in the harness (see §6); not yet seen
in the native app.
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space".
Asked for by the user on 12 December, choosing the backlog's composer items
(`sidenotes/missing-features.md` §6, §7.2) and picking ten of them.

## 1. What it is for

What omp's terminal composer does that ompi's still doesn't, so nothing sends the user back to
the terminal: every kind of `@` mention, long pastes that don't swamp the message, pictures the
text can point at, earlier prompts found by searching, a queued message taken back, a stopped
turn carried on, a question on the side, a message sent later, omp's magic words shown, and
finding things in a long conversation.

## 2. What there is

### 2.1 In ompi

- **`@`** lists files and folders with omp's file search (`files.find`), ranked by ompi
  (`rankFiles`, W15); a sent message keeps its mentions as chips saying what omp read.
- **Pasting** an image adds a thumbnail above the text; text pastes as typed.
- **↑ ↓** in an empty composer recall this project's prompts from omp's history (W35).
- **Queued messages** show above the composer with Remove.
- **Retry** on a user message resends it as a new branch. Nothing on a stopped or failed turn.
- No side questions, no sending later, no keyword marks, no find. `!cmd` is W41's.
- Two text boxes: the plain one, and the Markdown one (Settings › Appearance). Neither holds
  chips inside the text (W15.D3).

### 2.2 In omp (source and docs read at 19.5.1, 12 December 2026; not run)

- **Mentions:** one engine for `@`, `^` and `#<N>` (`autocomplete/mentions/engine.ts`,
  `UnifiedMentionEngine`): files, models, chats, git refs and GitHub items, integrations (MCP
  resources, eval preludes such as `help://eval/computer`), SSH hosts, secrets. A pick inserts
  text: `@path[:12-40]`, `^provider/id[:effort]`, `session://<id>` or `agent://<id>`,
  `git://branch/<name>`, `git://commit/<sha>`, `git://diff…`, `pr://<N>`, `issue://<N>`,
  `mcp://<uri>`, `ssh://<host>`, `@s:<id>`. The session reads them when the prompt is sent, the
  RPC `prompt` included (`AgentSession.#prepareUserInput`): files become `fileMention`s, `^model`
  becomes an agent alias the model can delegate to (it doesn't switch the session's model),
  `@s:` a secret placeholder, a prelude is switched on; the URLs stay for the model to read.
  `#123` locks the list to pull requests and issues and inserts `pr://123`.
- **Long pastes** (`input-controller.ts`): over 10 lines or 1000 characters a paste becomes a
  chip; at `paste.largeMenuThreshold` lines (default 100; 0 is off) a menu offers a wrapped
  block (`<ATT id="N">…</ATT>` to the model), a file (`local://paste-N.md`, written to the
  session's `local/` folder), inline (the raw text), or editable text.
- **Images:** the terminal shows `#1` chips; the model gets `<IMG id="N"/>` tags bound by the
  editor. Over RPC the `images` go with the prompt and the text has no marker.
- **Prompt history search:** `HistoryStorage.search(query, limit, { cwd })`.
- **Queue:** `remove_queued_message` answers with the text and its images.
- **Continue and retry:** RPC `resume` carries on an interrupted turn; `/retry` (a prompt)
  reruns a failed or stopped one.
- **Side questions:** RPC `btw { question, recordId?, inject? }`, `btw_cancel`,
  `get_btw_history`; frames `btw_record` and `btw_delta`; tool-less, beside a running turn,
  never in the transcript; a follow-up passes the record's id; with `btw.inject` the answer can
  carry a block to send as steering.
- **Send later:** `/schedule` is terminal-only; the session's `PromptScheduler` is stored in the
  session file and fires only once a host calls `start()`, which RPC mode doesn't.
- **Magic keywords:** `ultrathink`, `chillax`, `orchestrate`, `workflowz`, `jevify`
  (`modes/magic-keywords.ts`), read by the session in any mode; the terminal tints the word.
  `magicKeywords.enabled` and one switch each.

## 3. Design

By the rule, each thing on its level:

| What | Level | Where |
|---|---|---|
| The `@` list, the paste choice, history search | Asked for | Over the composer while typing, as the `/` and `@` lists are |
| A side question's answer | Needs the user | A card over the composer, until closed (W42.D4) |
| A message waiting to be sent later | Live | One line by the composer: "1 message at 14:05" |
| Continue, Retry | Needs the user | On the stopped or failed turn, in the conversation |
| Find | Asked for | A bar over the conversation, ⌘F |

Drawn in [mockups/W42-composer.svg](mockups/W42-composer.svg).

### 3.1 Mentions

- `@` lists what omp's engine finds, in its order: files first, then models, chats, git, MCP and
  preludes, SSH, secrets, each with its kind; a row of kinds above the list narrows it. `^` lists
  models, `#` pull requests and issues. A pick inserts omp's text.
- In a sent message the URLs show as chips like file mentions: a pull request opens in the Git
  view, a commit in its history, a chat opens that conversation.
- The bridge runs omp's own engine, so the kinds and the ranking stay omp's (W42.D1).

### 3.2 Long pastes

- Over 10 lines or 1000 characters, a paste becomes `[Pasted 140 lines #1]` in the text, its
  content kept aside and put back when sent. From `paste.largeMenuThreshold` lines a small menu
  asks first: a block (sent in `<ATT>` tags), a file in the session (`local://paste-1.md`, written
  through the bridge), inline, or editable text (W42.D2).

### 3.3 Pictures

- A pasted or attached picture puts `[Image #1]` at the caret; its thumbnail above the text says
  `#1`. Removing either removes the other (W42.D3).

### 3.4 Earlier prompts

- Ctrl+R opens a search over the composer: this project's earlier prompts, newest first,
  narrowed as one types (omp's history search); Enter puts one in.

### 3.5 Queued messages

- A queued message gets Edit: it leaves the queue and comes back into the composer, pictures
  too.

### 3.6 Continue and Retry

- A turn the user stopped ends with Continue (omp's `resume`); a turn that failed with Retry
  (omp's `/retry`) beside the error.

### 3.7 Side questions

- `?question`, or `/btw question`, asks on the side, even while a turn runs. The answer streams
  into a card over the composer: Ask more (a follow-up on the same topic), Copy, Send as steering
  when omp offers a block, Close. The palette's "Side questions" lists earlier ones.

### 3.8 Send later

- The send button's menu has Send later: in 30 minutes, in an hour, at a time, or when the usage
  limit resets. While one waits, the line by the composer says "1 message at 14:05"; it opens the
  list, with Cancel. The bridge starts omp's own scheduler, so the schedule is omp's and is kept
  in the session file (W42.D5).

### 3.9 Magic keywords

- A recognised keyword shows as a label under the text ("ultrathink · thinks hardest") while
  typing, and is tinted in the sent message (W42.D7).

### 3.10 Find

- ⌘F opens a find bar over the conversation: matches marked, "3 of 12", Enter and ⇧Enter step,
  Esc closes. ⌥⌘↑ and ⌥⌘↓ jump to the previous and next prompt the user sent (W42.D6).

## 4. Decisions (agreed with the user, 12 December, as proposed)

| # | Question | Agreed |
|---|---|---|
| W42.D1 | The `@` list | omp's engine through the bridge, for every kind, files included: one list, omp's ranking. The other way: keep ompi's file list and add the other kinds beside it |
| W42.D2 | Long pastes | As omp: a `[Pasted N lines #1]` token over 10 lines or 1000 characters, and omp's menu from `paste.largeMenuThreshold` lines (100). The other way: always paste as typed, with the menu only |
| W42.D3 | Pictures in the text | An `[Image #1]` marker at the caret for each picture, sent as text beside the pictures. The other way: thumbnails only, as now |
| W42.D4 | Where a side answer shows | A card over the composer until closed. The other way: a sidebar view with the history |
| W42.D5 | A session with a message waiting | Its omp keeps running while a message is scheduled (ompi stops idle sessions after 10 minutes); the message goes at its time. The other way: it goes when the session is next opened, if overdue |
| W42.D6 | Find | ⌘F, a bar over the conversation; ⌥⌘↑/↓ between the user's prompts. The other way: find only, in the palette |
| W42.D7 | Magic keywords | A label under the text while typing, the word tinted when sent. The other way: tinted when sent only |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W42.0 | The probe, with Claude Haiku through the bridge: (a) omp's mention engine imported and queried from the bridge, every kind; (b) each kind's text sent over RPC and what the model gets; (c) `HistoryStorage.search`; (d) `btw` frames, mid-turn too; (e) the scheduler started from the bridge, a message firing, and after a restart; (f) `resume` and `/retry` on a stopped and a failed turn; (g) an `[Image #1]` marker with an image | §6 says what holds; the plan changes where it doesn't |
| W42.1 | Mentions: the bridge's `mentions` op, the list, chips in sent messages | Tests for the list and the chips; the harness |
| W42.2 | Pastes and picture markers | Tests for the tokens and their expansion |
| W42.3 | History search, Edit on a queued message, Continue and Retry | Tests; the harness |
| W42.4 | Side questions | Tests for the card's state; the harness |
| W42.5 | Send later | Tests; the harness, a message firing |
| W42.6 | Magic keywords, Find | Tests; the harness |
| W42.7 | README, the backlog | The full checks; the built app |

**Not in W42:** dictation and live voice; double Escape; model tags beyond the `^` list; a
mention as a chip inside the text while writing (W15.D3 stands); templates answered aside;
`/skill:` mid-sentence; how steering is delivered.

## 6. Findings

**omp's mention engine can't be reached (W42.0, 12 December).** An extension can't import
`@oh-my-pi/pi-coding-agent/autocomplete/mentions/engine`, `…/mentions`, `…/prompt-actions`,
`…/eval/mentionable-preludes` or `…/ssh/config` ("Cannot find package"), so W42.D1 was revised
with the user ("ompi"): ompi gathers each kind itself and writes omp's text forms
(`^provider/id`, `session://id`, `git://branch|tag|commit/…`, `git://diff[/staged|/unstaged]`,
`pr://N`, `issue://N`, `mcp://uri`, `help://eval/computer|browser`, `ssh://host`, `@s:id`).
Files stay as W15 has them. MCP resources, secret ids and SSH hosts come from the bridge
(`mentions.extra`: `MCPManager`, the secrets settings, `~/.ssh/config`); chats, models, git and
GitHub from ompi's own sources. The preludes are two fixed rows (shortcut: omp's list isn't read).

**What the probe found works over RPC and the bridge:** omp's history search, its keyword list
(`modes/magic-keywords`), `paste.save` writing `local://paste-N.md` in the session's folder, side
questions (`btw` → `btw_record` running → `btw_delta` → `btw_record` complete;
`get_btw_history`), the prompt scheduler started from the bridge (a message fired after 4 s,
the list pushed as `ompi-schedule:`), RPC `resume`, and `/retry` as a prompt ("Retrying the last
failed turn.", then a turn). `[Image #N]` goes as plain text: omp doesn't bind it to the picture.

**In the harness (gemma4, 12 December):** `@` with the scopes row, `@m:`/`^` models, `@int:`
integrations with the user's MCP resources; a long paste as `[Pasted 20 lines #1]`, the menu at
120 lines and "A file in the session" writing `local://paste-2.md`; the keyword line under the
text; Ctrl+R listing and searching earlier prompts; a side question answered in the card; Send
later in 30 minutes on the live line, opened and cancelled; ⌘F with "3 of 4" and highlights;
the sent message with `ultrathink` tinted and `pr://3`, `git://branch/main` as chips; Continue
on a stopped turn. Not seen: Edit on a queued message (the turn ended first), the image number,
Retry on a failed turn, a scheduled message firing in the app, ⌥⌘↑/↓.

**Found on the way:** agents' sessions load the bridge too, so their assignments went into omp's
prompt history (↑ recalled "Complete assignment thoroughly: …"). The bridge now adds only the
main session's prompts.
