# W32 — A turn's work as rows that say what they are — plan

Written 11 December 2026. Status: built, 11 December (W32.0–W32.4, §6); decisions agreed that
day as proposed, with D3 and D5 made settings (§4). Not yet seen in the built app (§6.4).
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space".
Asked for by the user, with four pictures (two of ompi, two of Tern): "The editor jumps between
these two layouts when it's generating a response"; "'Thought' is just repetitive, so why can't
we just make it similar to tern, where it is thoughts, but it's like shown in one line clipped
with ellipsis and small font and probably in a more muted color"; "why not just take tern's way
of showing these and improving upon it? […] they seem like information block segments, no? And
if we make it intuitive enough, people can just scroll up or watch it go and 'oh, here's the
part that it's doing this doing that!'"

## 1. What it is for

While a turn works, the conversation shows what the model thinks and does. Today that part
changes shape between every two steps, and its rows say little: "Thought", then a raw command.
When W32 is done, a turn's work keeps one shape from its first step to its last, and each row
says in words what that part of the work was, so the work reads as it goes and afterwards.

## 2. What there is

### 2.1 The jump

Read in the code; not yet measured.

- A run of work is "Working", with its last three steps open, only while it ends the reply
  **and a frame of the next step has arrived**: `MessageGroup.vue`'s `working(c)` asks for
  `live`, which `Transcript.vue` derives from `hasLive` (`SessionTab.vue:228`, "the live turn
  holds a message").
- The live turn is emptied when each step ends: `turn_end` syncs, and `synced` sets
  `live: emptyLive()` (`session-state.ts:204`). Until the next step's first frame, nothing is live.
- In that gap the same run reads "Worked for 2m 26s", folded, with every row behind the strip's
  count, and a lone "Thinking" stands under it as a block of its own (`Transcript.vue:96`).
  The turn hasn't ended; the head says it has.
- So the page goes: working with three steps open → folded as if done → working again, once
  per step. A next step that starts within a moment makes the folded shape a flash.

### 2.2 What a row says

- **A thought** is a toggle reading "Thought" (or "Thought for 12 seconds"), its words behind it
  (`ThoughtFold.vue`). Folded, every thought reads the same. Settings › Appearance › Thinking has
  Folded (the default), Preview (the first two lines under the toggle) and Expanded.
- **A call** is a verb and its target in mono: "Ran ls node_modules/@type32/…; command cat
  node_mo…" (`ToolCard.vue`, `toolCallView`). It has no icon in the row. omp's tools carry a
  sentence of what the call is for (`intent`, e.g. "Drawing the panel's shadow apart from the
  panel"); ompi keeps it (`ToolView.intent`) and shows it only when a call has nothing else to
  name.
- **A step** (one model message) is usually a thought and the calls it led to. A run's steps
  show whole or not at all.

### 2.3 Tern's way, from the user's pictures

- **While working:** the run's thoughts, one line each, italic, in a muted colour, clipped with
  an ellipsis, on a hairline rail with a dot per thought; the newest thought in full. The calls
  don't show. What the work made (a picture) shows as a tile.
- **Opened afterwards:** the head ("Worked for 1m 21s +6 −4"), the tiles, the strip of icons,
  then one row per part: an icon for its kind, then what it was: "Read `icon.svg:44–62`",
  "Drawing the panel's shadow apart from the panel +6 −4", "Rendering again"; a thought with the
  thought's icon, in italic, in full.
- A row there is never a label alone: it is the thought's own words, or what a call was for.

## 3. Design

### 3.1 One shape while a turn goes on

A run is working from the turn's first step until the turn ends: it asks whether the session is
streaming and the run ends its last reply, not whether a frame has arrived. Between steps the
head stays "Working", the open rows stay, and the "Thinking" line stands under them in the same
reply. "Worked for" shows once, when the turn ends.

### 3.2 One grammar for a row

Every row of work is one line: **an icon for its kind, a sentence, figures at its end.** The
sentence is in the conversation's own type; mono is for a path or a command inside it. A click
opens the row, as today.

| Row | Icon | Sentence | End |
|---|---|---|---|
| A thought | The thought's | Its own words, italic, dimmed, clipped | — |
| A call with an intent | The tool's | The intent: "Drawing the panel's shadow apart from the panel" | `+6 −4`; a failure in red |
| A call that names a file or a search | The tool's | Verb and target: "Read `icon.svg:44–62`" | The same |

- No "Thought" label. A thought that is streaming shows in full as it arrives, in the short
  window it has today, with the thinking glyph in the icon's place; when it ends it folds to
  its line.
- Opened, a call shows what it shows today (the command, the diff, the output); the command or
  path is also the row's tooltip.

### 3.3 Segments

A thought and the calls that follow it, up to the next thought, are one segment: "the part where
it does this". The thought's line is its headline.

- **While working:** earlier segments are their headline, with the icons of their calls and the
  lines they changed at its end; the newest segment is open, its calls as rows. The page grows
  by a line per segment, not by a block.
- **Done:** the run folds to its head and strip, as today. Opened, every segment shows.
- A segment without a thought (a model that doesn't think aloud) has no headline: its calls are
  rows.

### 3.4 What shows, and on which level

Nothing new: a run going on is live work in the conversation, a finished one is reference and
folded (W18 §3). W32 changes what the rows say and stops the shape changing.

## 4. Decisions (agreed 11 December 2026)

The user: "I like the proposed defaults, and each of them look good. Maybe there's a setting
that could dictate what it looks like. Your proposed defaults look better than tern's one, but
I'd still add the rail as an option in settings." So D3's three ways are a setting (Settings ›
Appearance › While omp works: Segments, Thoughts, Steps), and D5's rail is a switch beside it,
off by default. The rest stand as proposed. Each option is drawn in
[mockups/W32-work-rows.html](mockups/W32-work-rows.html), with one turn's work.

| # | Question | Proposed |
|---|---|---|
| W32.D1 | A thought's row | Its own words on one clipped line, italic, dimmed, with the thought's icon; "Thought" and "Thought for N seconds" go. The other way: keep the time at the line's end |
| W32.D2 | A call's sentence | The tool's intent where it has one; verb and target for reads, searches and calls without one. The other way: verb and target always, as now, with the intent as the tooltip |
| W32.D3 | Segments while working | §3.3: earlier segments as headlines with what they did at the end, the newest open. The other ways: Tern's (thoughts only, no calls until opened); or as now (the last three steps whole) |
| W32.D4 | How many headlines while working | The last six, the rest behind the strip's count. The other way: all of the run's, as Tern seems to |
| W32.D5 | A rail | None: the icons in one column mark the rows. The other way: Tern's hairline with a dot per row |
| W32.D6 | Settings › Appearance › Thinking | Kept, reworded: One line (the default), A few lines, All. The other way: the setting goes, a thought is always one line |
| W32.D7 | Where it applies | Every place a reply's parts are drawn: the conversation, a subagent's thread, the live step. The Technical layout gets the same rows |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W32.0 | Probe, nothing built: a real turn with a model that thinks between calls, recorded; the gap between steps timed and pictured (§2.1 seen, not read); which tools' calls carry an intent and which don't; pictures of a run now, working and done | §6: the jump confirmed with its times; a table of tools and whether they say what they are for; D2 and D3 confirmed or changed |
| W32.1 | The jump (§3.1) | A test that a run between two steps is working; the recorded turn played back: one shape from first step to last, no "Worked for" before the end |
| W32.2 | The rows (§3.2): a thought's line, a call's sentence and icon, the setting's words | Tests of what a row says for each kind of call; pictures beside Tern's |
| W32.3 | Segments (§3.3) | Tests of what a segment is (thoughts, none, one at the run's end); the recorded turn while working and opened afterwards |
| W32.4 | The outline's rows if they read differently now (W29), README, the backlog | The full checks; a walk in the built app with a long turn |

**Not in W32:** what the composer's live line says; a subagent's own fold; folding what the
model says; summaries ompi writes itself (a row says what omp or the model said it was).

## 6. Findings

### 6.1 The probe (W32.0)

- **The jump:** a real turn in the e2e harness (gemma4, five reads that each depend on the one
  before) leaves a gap of 80 to 120 ms between a step's end and the next step's first frame,
  four times in that turn. In that gap the old code drew the run as finished (§2.1, read, not
  run again). A remote model's gap is its time to a first token.
- **Intents aren't sent to ompi.** omp turns `tools.intentTracing` on by itself only in its
  terminal: "off in print, RPC, ACP, and SDK processes, where the field only costs tokens"
  (`sdk.ts`, `intentTracingActive`). Sessions ompi ran have none (0 in 392 calls of one made
  that day); Tern's and the terminal's have one per call. So D2 needs ompi to ask for them.
- A tool decides whether its calls carry one (`intent: "omit" | "optional" | "require"`), so
  some never do (`todo`, `yield`); those rows keep verb and target.

### 6.2 Built (W32.1–W32.4)

- **One shape (§3.1):** `Transcript.vue`'s `continues` (the session streams, no prompt came in
  between, and the last block is a reply) goes to the reply as `going`. A run is working while
  the reply is live or going; the "Thinking" line stands at the reply's end, in the run. The
  reply's tiles and its row of actions wait for the turn's end the same way: both used to show
  in the gap too.
- **A thought's row** (`ThoughtFold.vue`, rewritten): the thought's icon and its own words,
  italic and dimmed, on one line, three, or all (`THOUGHT_LINES`; the stored values are the old
  ones, so nothing migrates). A click opens it, the icon folds it. Streaming, it shows in full
  under the thinking glyph and folds when it ends. "Thought" and its seconds are gone (D1).
- **A call's row** (`ToolCard.vue`, `toolCallView`'s `sentence`): its tool's icon, then the
  intent where the call came with one. Reads, searches, the browser, tasks and questions name
  their target; rows with a sentence of their own (a to-do change, a wait, a commit, memory, an
  artifact) keep it. The command or path is the tooltip, and a command shows under its row
  when opened. A search names what it looked for (it named the folder when it had both).
- **Intents asked for:** the run overlay sets `tools.intentTracing: true`
  (`overlays.rs`, `run_body`), which wins over the user's own setting for ompi's sessions.
  Each call costs the few tokens of its sentence.
- **Segments (§3.3)** (`work.ts`: `segments`, `workingView`, `underThought`; `WorkLine.vue`;
  `MessageGroup.vue`): a step with a thought opens a part, steps without one join it. While
  working, Segments shows up to five earlier parts as their thought's line, with the icons of
  their calls and the lines they changed, and the newest part whole; Thoughts shows up to six
  lines and no calls, the newest in full; Steps shows the last three steps whole, as W18 did.
  A click on a line opens its part. A long newest part keeps its thought and its last three
  steps. A model that doesn't think aloud has no lines: its last three steps show, whatever
  the setting. Calls are set in under the thought they follow.
- **The rail** (`main.css`, `.run.rail`): a hairline down the run with a dot for each thought
  in place of its icon; the thought streaming has a larger dot in the accent.
- **Settings › Appearance:** Thinking reads One line, A few lines, All; While omp works
  (`transcript.working`) and Rail (`transcript.rail`) are new, and both wait on Fold work.
- **The outline's steps** (W29) say a call's intent too.

### 6.3 Checked

- Tests: what a part is, a thought's line, what each setting shows while working (a silent
  model, a long part), where calls are set in; a call's sentence by kind of tool; the settings'
  defaults and bad values; the overlay. `bun test` 406 pass; `cargo test` 87 pass; typecheck
  and eslint clean; clippy only the two warnings from before W26.
- In the e2e harness with gemma4, the chain of five reads, sampled every 40 ms: under each of
  Segments, Thoughts and Steps the head read "Working" from the run's first sample to the
  turn's end, never "Worked", and no "Thinking" stood as a block of its own; between steps the
  line stood in the run. With the rail on, the same. Its calls came with intents (10 in the
  session file), where none came before.
- A session written by hand with the mockup's turn (thoughts, intents, two edits): folded, then
  opened, with each thought's line over its calls; A few lines; a thought opened by a click and
  folded by its icon; the Technical and Minimal layouts.
- The contract tests: 15 pass, 1 fails for a reason that isn't W32's: omp 19.5.1, installed
  since they last ran, writes a `mode_change` entry after a `/move`'s own, and the test expects
  the move's to be last.

### 6.4 Not seen

The built app; a remote model's long gaps and a long turn (dozens of parts); a subagent's
thread; a thought streaming under Thinking › All; what an intent costs over a long session.
They are in the backlog (§14).
