# W35 — The empty composer: a suggestion taken with Tab, earlier prompts, a recap — plan

Written 11 December 2026. Status: built (§6); decisions agreed the same day as proposed ("Go with
the proposed defaults for both, then build W34 first").
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space".
Asked for by the user on 11 December, with two pictures of Tern: "Add to backlog: tab complete on
empty composer. tern/omp would have this autocomplete and summary feature when you stop for a set
duration on the current conversation. When input bar is empty for a duration or was used last
time, it shows a placeholder for tab autocomplete, then tab does the autocomplete. And arrow
up/arrow down loads the previous/next messages, like in terminal, arrow up and arrow down on a
blank line rotates through history prompt messages." Then: "Write plan." Backlog:
`sidenotes/missing-features.md` §6.4, §6.5, §7.2 "Prompt history".

## 1. What it is for

Between turns the composer is empty and says "Ask omp to do something…". Most next messages are
short and predictable ("go with the proposed defaults", "continue", "commit it"), or are one the
user sent before. And a conversation left for a while has to be read again to know where it
stood. When W35 is done, the empty composer offers the likely next message, which Tab takes;
↑ and ↓ bring back earlier prompts; and a conversation left alone says, in one muted row, where
things stand.

## 2. What there is

### 2.1 In ompi

- The composer's placeholder is fixed text (`Composer.vue`, `placeholder`): "Ask omp to do
  something…", or what a steer, a plan or an agent takes.
- Tab in the composer moves focus, except in the `/` and `@` lists, where it picks. ↑ and ↓ act
  only in those lists.
- Nothing recalls a prompt, and nothing sums a conversation up.
- The bridge can push to the page without being asked (the jobs list, `watchJobs`).

### 2.2 In omp (source read at 19.5.1, 11 December 2026; not run through the bridge)

All three are written by omp's terminal mode. RPC, which ompi speaks, has no command for any of
them. But each rests on a call of the session itself, which the bridge holds.

- **The suggestion** (`modes/controllers/composer-prediction-controller.ts`). When a turn
  completes and the composer is empty, omp runs a side turn, `session.runEphemeralTurn({
  promptText, maxTokens, minimizeEffort, signal, onUsage })`: the session's own model and
  context, so it reads the prompt cache, at the lowest effort, capped at 4,096 output tokens,
  with a 15 s deadline. The prompt asks for "the user's next message … exactly as the user
  would type it … usually under 20 words", or `NO_PREDICTION`. A reply over 500 characters or
  holding a secret's placeholder is dropped. Tab or → puts it in the composer; nothing is sent.
  A new message, a draft or another session retires it. Its usage is written to the session
  file as a `model_usage` entry (purpose `composer-prediction`, with the reply), which is how
  omp shows it again after a resume without asking the model twice. Settings:
  `composer.predictions` (on), `composer.predictionAlternatives` (up to four, off),
  `composer.predictionTimeoutMs` (15,000).
- **The recap** (`session/idle-maintenance.ts`). `session.enableIdleMaintenance({ isBlocked,
  scheduledTurn, onRecap })` starts one scheduler per session. Once the session has been
  settled for `recap.idleSeconds` (240; 60, 120 or 240 offered) and the last message was the
  model's, it runs a side turn with "User stepped away; returning. Recap: <40 words, 1–2 plain
  sentences… Lead: overall goal, current task; then one next action", writes the reply to
  `history.db` (`session_recaps`: session, folder, text, time) and calls `onRecap`. It is not
  in the session file; on a resume omp shows the newest one again if the conversation hasn't
  moved since. `recap.enabled` (on).
- **The same scheduler compacts when idle** (`compaction.idleEnabled`, on; past 200,000 tokens,
  after `compaction.idleTimeoutSeconds`). Turning the scheduler on for the recap turns this on
  too, unless the setting is off.
- **Prompt history** (`session/history-storage.ts`). `history.db`'s `history` table: each
  prompt once, with when, the folder and the session; the terminal reads the newest 100 of
  every project (`getRecent(100)`) for ↑, and adds each prompt it sends. Over RPC omp neither
  reads nor writes it: the harness's own `history.db` has no such table after every session
  run through ompi, and the user's holds 1,110 prompts from the terminal, 237 of them from
  ompi's folder.

## 3. Design

By the rule, each thing on its level:

| What | Level | Where |
|---|---|---|
| The suggested next message | None of its own | Where the placeholder already stands; it takes no space and moves nothing |
| Earlier prompts | Reference | Hidden until ↑ is pressed in an empty composer |
| The recap | Reference | One muted row at the conversation's end, only after a pause, gone when the conversation moves on |

Drawn in [mockups/W35-empty-composer.svg](mockups/W35-empty-composer.svg).

### 3.1 The suggestion

- **When it is asked for:** a turn has ended, the session is in front, the composer is empty,
  no request waits on the user, no plan is under review, and the conversation is the main one
  (not an agent's thread). A turn that ended while the session was behind is asked about when
  the session is next shown, if nothing has changed since.
- **How:** the bridge starts the side turn and answers at once; the suggestion comes back as a
  push, so nothing waits behind it (a bridge call holds up the calls after it, W17 §6). The
  bridge stops the side turn the moment a message is sent or a turn starts. Its usage is
  written to the session file as omp writes it, so the cost shows in the session's totals and
  a reload brings the suggestion back from the file.
- **What shows:** the suggestion as the composer's placeholder, in the placeholder's colour,
  with a small "Tab" at the composer's right edge. While it is being written, the usual
  placeholder stands; nothing spins.
- **Taking it:** Tab, or → at the start of an empty composer, puts the text in the composer with
  the caret at its end. Nothing is sent: Enter sends, as always. With no suggestion, Tab moves
  focus as it does now.
- **It goes** when anything is typed, when a message is sent, when another version of the
  conversation is chosen, and when a new turn ends.
- **Not shown** while a turn runs (the placeholder says how to steer), in an agent's thread,
  in plan mode's "Describe what to plan…" before any turn, or when the model gives none.

### 3.2 Earlier prompts

- ↑ in an empty composer puts the newest earlier prompt in it; ↑ again goes further back, ↓
  comes forward, and ↓ past the newest empties the composer again. A small "2 of 100 ↑ ↓" at
  the composer's right edge says where it is.
- The arrows recall only while the composer is empty or holds a recalled prompt nobody has
  changed. Once a character is typed or removed, the text is a draft and the arrows move the
  caret, as in any text.
- The prompts are the ones sent from this project's folder, newest first, each once, up to 100,
  from omp's own history (D3): what was typed in the terminal there is recalled in ompi, and
  what is sent from ompi is added, so the terminal recalls it too. Attachments aren't recalled,
  only text. Slash commands are, as in the terminal.
- A suggestion and a recalled prompt don't mix: ↑ leaves the suggestion; coming back down to
  empty shows it again.

### 3.3 The recap

- The bridge turns on omp's own idle scheduler for the session, with ompi's say on when it is
  blocked: while a draft is being written and while a request or a plan waits on the user. A
  session behind another is not blocked: a conversation left alone is the one a recap is for.
- When omp hands over a recap, it shows as one row at the conversation's end: a history icon and
  the text, italic and muted, as a thought's row is (W32). It is not a message: it has no
  actions but Copy, and it is not in the outline.
- It goes when the next message is sent. After a reload or a resume the newest recap shows
  again, if the conversation hasn't moved since it was written (omp's own rule).
- ompi stops a session that is hidden and idle after ten minutes; the recap comes at four, so
  it is written first.
- Compacting when idle stays off in ompi's sessions (D5).

### 3.4 Settings

Settings › Appearance gets a Composer group: **Suggest my next message** (on) and **Recap after
a pause** (on; after 1, 2 or 4 minutes). They are omp's own keys (`composer.predictions`,
`recap.enabled`, `recap.idleSeconds`), so the terminal and ompi agree. The search finds them
under "suggestion", "Tab", "recap", "summary".

## 4. Decisions (agreed 11 December 2026, as proposed)

| # | Question | Agreed |
|---|---|---|
| W35.D1 | Who writes the suggestion and the recap | omp, through the session calls its terminal uses (`runEphemeralTurn`, `enableIdleMaintenance`), started by the bridge: the same model, context, cache and limits as in the terminal, and the same records. It rests on omp internals, probed at start as every bridge feature is. The other way: ompi asks a model itself, with its own prompt and its own bill |
| W35.D2 | The prompts' words | omp's own for the recap (the scheduler holds it). For the suggestion the bridge carries a copy of omp's prompt, since the terminal's controller isn't reachable; it is kept word for word |
| W35.D3 | Which prompts ↑ recalls | This project's, from omp's `history.db`, read by ompi's host and added to through the bridge. The other ways: every project's, as the terminal has it; or this conversation's own prompts only, which needs no store |
| W35.D4 | How many suggestions | One. The other way: omp's alternatives (up to four), with Tab stepping through them |
| W35.D5 | Compacting when idle | Off in ompi's sessions (the run overlay sets `compaction.idleEnabled: false`): today nothing compacts by itself there, and W35 shouldn't change that unasked. The other way: on, as in the terminal |
| W35.D6 | The key | Tab, and → at the start, as in omp. Tab with no suggestion moves focus |
| W35.D7 | Sessions behind | No suggestion is asked for until the session is shown; a recap is written anyway. The other way: both only for the session in front |
| W35.D8 | Where the recap shows | At the conversation's end, until the next message. The other ways: kept in place for as long as the page lives, as the terminal's scrollback keeps it; or also on the session's row in the sidebar |
| W35.D9 | What it costs | Said in the setting's line: "one short request after each turn" and "one after a pause", on the session's model. On a local model the side turn is stopped the moment a message is sent, so it doesn't hold the next turn up |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W35.0 | The probe, in a throwaway extension with gemma: (a) `runEphemeralTurn` from an extension: the reply, its usage, how long, that a prompt sent meanwhile isn't held up once the side turn is aborted, and what the session file gains; (b) `enableIdleMaintenance` from an extension in RPC mode: that a recap arrives after the delay, lands in `history.db`, and that `isBlocked` holds it; that nothing compacts with the setting off; (c) whether `session/history-storage` and `session/session-index` load from an extension (add a prompt, read the newest recap), and `history.db` read by ompi's host; (d) a bridge push while a turn runs and between turns | §6 says what holds; the plan changes where it doesn't |
| W35.1 | Earlier prompts: the host's read, the bridge's add, the composer's ↑ and ↓ and the mark | Tests for where the arrows recall and where they move the caret, and for the order; in the harness, prompts sent then recalled |
| W35.2 | The suggestion: the bridge's side turn and push, stopping it, the usage entry; the placeholder, the Tab mark, taking it; back after a reload | Tests for what a reply becomes (omp's own cases: quotes, the skip word, too long, a secret's placeholder); in the harness with gemma: a turn ends, a suggestion shows, Tab takes it, Enter sends; a message sent while one is being written isn't delayed |
| W35.3 | The recap: the scheduler on, blocked while writing, the row, gone on the next message, back after a reload; idle compaction off | In the harness with the delay at its shortest: a recap arrives, and none while a draft stands |
| W35.4 | The settings, their search words, README, the backlog | The full checks; a walk in the built app |

**Not in W35:** searching earlier prompts (Ctrl+R); the suggestion continuing a draft as it is
typed; word completion while typing (`predict_word`); a recap on Home or in the sidebar;
suggestions in an agent's thread.

## 6. Findings

W35.0 run on 11 December 2026 with omp 19.5.1: through the bridge in RPC mode with Claude Haiku
5.5 (`test/omp-rpc.ts`, a throwaway script), then in the harness with gemma.

- **The suggestion.** `runEphemeralTurn` from the bridge works: the reply came 3.7 s after the
  turn's end. With `purpose: 'composer-prediction'` omp journals it as a `model_usage` entry on
  the branch (the leaf moves to it), with the reply; ompi reads it from there, so a reload shows
  it again, and nothing but the push is needed. A prompt sent while one is being written started
  its turn 7 ms later: the bridge aborts the side turn when a turn starts. In the harness gemma's
  suggestion showed as the placeholder with the Tab mark, Tab put it in, and the empty composer
  showed it again after ↑ and ↓. gemma wrote it in the assistant's voice: the prompt's quality
  on a small local model.
- **The recap.** `enableIdleMaintenance` from the bridge works, and `isBlocked` holds it: nothing
  came in 12 s while blocked; 5 s after unblocking (`recap.idleSeconds: 5`) a recap of 40 words
  came. The scheduler must be on before the turn ends: a stretch owes a recap only from a turn's
  end it saw, so ompi turns it on when the session starts. Like the suggestion, the recap is
  journaled in the session file (`model_usage`, purpose `recap`) as well as `history.db`, so ompi
  reads it from the file (§2.2 had it in `history.db` only). With gemma the recap's side turn
  answered with a tool call (`stopReason: toolUse`), which omp doesn't show and neither does ompi.
  No compaction came while idle.
- **Prompt history.** `session/history-storage` loads from the bridge: `HistoryStorage.open()`
  reads this folder's prompts and adds each prompt at `before_agent_start`. ompi reads them
  through the bridge, not its host (D3's source, read another way).

Not yet seen: the recap's row with a model that answers in words (the harness has only gemma);
the settings changed and a session started after; the suggestion after a reload in the app.
