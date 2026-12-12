# W43 — Modes — plan

Written 12 December 2026. Status: built 12 December; seen in the harness (see §6); not yet seen
in the native app.
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space".
Asked for by the user on 12 December, choosing the backlog's §7.3 ("Modes",
`sidenotes/missing-features.md`).

## 1. What it is for

omp has several ways of working beyond a plain conversation: planning first, a goal it keeps
working towards on its own, a prompt repeated in a loop, a second model watching over each turn,
a handoff from a planning model to a cheaper one at the first edit. In ompi only Plan has an
interface; the rest are commands that answer "TUI only" or reach omp as typed text with nothing
showing what they did. W43 gives each one that omp can run under ompi a way to start it, one
place that says which is on, and what it is doing while it works.

## 2. What there is

### 2.1 In ompi

- **The composer's Mode menu:** Build, Plan, Creator and the user's own modes (`SessionControls`,
  `useModes`). Plan goes through the bridge (`plan.enter`, `plan.approve`, `plan.exit`) and its
  own review (`PlanReview.vue`): the plan, one comments box, Approve (here, new session, compact),
  Refine, Save.
- **The live line** by the composer (W12): to-dos, jobs, agents, the terminal, scheduled
  messages, changed files, context.
- **Overlays:** ompi writes omp settings for its sessions (`src-tauri/src/overlays.rs`), such as
  `tools.intentTracing` and `compaction.idleEnabled`.
- Nothing for Goal, Loop, the Advisor or Prewalk. `/advisor` and `/prewalk` reach omp as typed
  text and answer as plain lines above the composer.

### 2.2 In omp (source and docs read at 19.5.1, 12 December 2026; not run)

Three read-only scouts read the source; some files are missing from the checkout
(`goals/runtime.ts`, `advisor/settings.ts`, `auto-prewalk/`), so those facts come from the docs
and the RPC wire types.

- **Goal:** an RPC command of its own, `goal {op: get|create|resume|pause|drop, objective?,
  token_budget?}`, answering `{goal, state}`; `get_state.goal`; a `goal_updated` frame on every
  change, the agent's own `goal` tool included. A goal is `{objective, status: active | paused |
  budget-limited | complete | dropped, tokensUsed, timeUsedSeconds, tokenBudget?}`. omp starts the
  next turn by itself only where `goal.continuationModes` lists the run mode: `["interactive"]` by
  default, so over RPC a goal is registered but nothing continues unless `rpc` is added. Stopping
  a turn pauses the goal; a turn with no tool activity stops continuing until the next message.
  Changing the budget has no RPC op (the bridge can call `session.goalRuntime.onBudgetMutated`).
  A goal restored when omp starts comes back paused. Goal refuses to start in plan mode.
- **Loop:** terminal only. Nothing over RPC: no op, no frame, no state. `/loop [N | 30m]
  [--until|--while '<cmd>'] [prompt]` resends the prompt after each turn, 800 ms after omp goes
  idle; `loop.mode` compacts or starts a new session between rounds;
  `loop.conditionTimeoutMs` (30 s) caps the condition command.
- **Advisor:** `/advisor on | off | status | dump` works over RPC (`configure` is terminal only).
  A second model (the `advisor` role, else `slow`) reviews each turn and sends notes with a
  severity (`nit`, `concern`, `blocker`), as steering or as an aside at the next turn's end; a note
  that would have steered while planning or after the user stopped a turn is kept as a card.
  Notes are `custom_message` entries of type `advisor` (`details.notes`). Its state is not in
  `get_state`: the bridge reads `getAdvisorStatusOverview()` (running, quota exhausted, error, no
  model) and `getAdvisorStats()` (model, tokens, cost). `WATCHDOG.md` says what it looks for;
  `WATCHDOG.yml` holds several advisors. Off by default for RPC hosts.
- **Prewalk:** `/prewalk [into] | restart | off` works over RPC. Armed, omp switches from the
  planning model to `prewalk.into` (`@smol`) at the first edit or write, once a to-do list
  exists. Every step is a `notice` with `source: "prewalk"`; the state is
  `session.getPrewalkState()` through the bridge.
- **Plan:** active or off; no "paused" state any more (the backlog's row is stale). Its review
  overlay is terminal only: notes anchored to a line or a section, deleting a section, editing the
  plan in place, and a choice of which model role carries it out. ompi already drives plan mode
  through the bridge, so these are ompi's to draw.
- **Vibe, `/pause`:** terminal only, with no route a host can take short of copying the terminal's
  internals (`#enterVibeMode`; a process-wide pause gate the bridge probably can't import).
- **Autoresearch:** an extension command that works over RPC; its dashboard is a terminal widget,
  fed from a SQLite file per project. **Ratchet** is a prompt plus approvals that arrive as
  ordinary questions; not a mode with state.
- **The terminal's status line** names one mode, the first that is on: Plan, Prewalk, Goal (with
  tokens used of the budget), Vibe, Loop (rounds or time left). The Advisor is an icon after the
  model.

## 3. Design

By the rule, each thing on its level:

| What | Level | Where |
|---|---|---|
| Which mode is on | Live | The Mode button names it (Goal, Loop, Prewalk, Plan), as omp's status line |
| A goal or loop working | Live | One line by the composer: "Goal · 12.4k of 50k tokens · 6m", "Loop · round 3 of 10" |
| Starting a goal or a loop | Asked for | The Mode menu, then a small form over the composer |
| An advisor note | Needs the user (concern, blocker) / Reference (nit) | A card in the conversation where it arrived |
| The Advisor's state and spend | Reference | An icon by the model; its details in Session |
| A goal complete, budget reached, loop done | Needs the user | One row in the conversation |
| Prewalk armed | Live | The model button: "opus → smol" |
| Plan review | Needs the user | As now, with notes on lines, editing and a model choice |

Drawn in [mockups/W43-modes.svg](mockups/W43-modes.svg).

### 3.1 One name for the mode

- The Mode button names what is on, in omp's order: Plan, Prewalk, Goal, Loop, else the chosen
  mode (Build, Creator, the user's own). A paused goal or loop shows in the warning colour.

### 3.2 Goal

- **Start:** the Mode menu's "Goal…" opens a small form over the composer: the objective (the
  composer's text, if any), and a token budget, off unless set. Start sends omp's `goal create`.
- **While it works:** the live line says "Goal · 12.4k of 50k tokens · 6m" (without a budget,
  "Goal · 12.4k tokens · 6m"). It opens the goal's details: the objective, Pause or Resume, Change
  budget, Drop. Stopping a turn pauses it, as in omp: "Goal paused" with Resume.
- **Ends:** "Goal complete · 48k tokens · 22m", or "Goal reached its budget", as one row in the
  conversation; the live line goes.
- omp continues the goal by itself: ompi's overlay adds `rpc` to `goal.continuationModes` for its
  sessions (W43.D1). A goal brought back when the session opens is paused: the live line says so,
  with Resume.

### 3.3 Loop

- **Start:** the Mode menu's "Loop…" opens a form: the prompt (the composer's text), and when to
  stop: after N rounds, after a time, until a command succeeds, while a command succeeds, or never;
  and between rounds: carry on, or compact first.
- **While it works:** "Loop · round 3 of 10" or "Loop · 12m left" on the live line, with Stop.
  ompi resends the prompt itself, as omp's terminal does, 800 ms after omp is idle with nothing
  queued and the composer empty (W43.D2). Stopping a turn pauses the loop; typing a message
  doesn't end it.
- **Ends:** "Loop finished after 10 rounds" or the condition's result, one row.
- A condition command runs through the bridge in the session's folder, with omp's 30-second
  limit; exit 0 and 1 mean what they mean in omp, anything else stops the loop with its output.

### 3.4 Advisor

- **Switch:** an Advisor switch in the session's controls, beside Computer use, sends
  `/advisor on` or `off`. With no model for the `advisor` role it says so and opens Settings ›
  Models.
- **Its state:** an eye icon after the model name while it is on: plain while it watches, warning
  when its quota is out, error when it fails, with the reason on hover.
- **Notes:** each arrives as a card in the conversation where it was given: the advisor's name,
  the severity as a word (Nit, Concern, Blocker), the note. Concerns and blockers are marked; nits
  are quiet. A note omp kept instead of steering says "Held: goes with your next message".
- **Details:** Session › Advisor: the model, context, tokens and spend, each advisor of a
  roster, and "Edit what it looks for…" opening `WATCHDOG.md` (made if missing).

### 3.5 Prewalk

- In the model popover, "Plan here, then hand off at the first edit to [model]" arms it
  (`/prewalk <model>`); the button reads "opus → smol" while armed, and Cancel disarms it.
- The switch, and omp's other prewalk notices, show as small rows in the conversation where they
  happened ("Switched to smol after the first edit").

### 3.6 Plan review

- Select a line or a heading in the plan and add a note to it; notes show beside their text and go
  to omp with Refine, each quoting what it is about, as omp's review sends them.
- Edit the plan in place before approving; the edit is saved to the plan file.
- Choose which model carries it out (omp's tiers: the default, smol, slow, and so on), applied
  when approving.
- A plan row in the conversation keeps "Review the plan" while its review is closed and unanswered.

## 4. Decisions (agreed with the user, 12 December, as proposed)

| # | Question | Agreed | The other way |
|---|---|---|---|
| W43.D1 | Goal continuing by itself | ompi's overlay adds `rpc` to `goal.continuationModes`, so a goal runs on as in omp's terminal | Leave omp's default: a goal is registered, and each turn waits for the user |
| W43.D2 | Loop | ompi drives it (omp has no loop over RPC), with omp's stop conditions, commands included | Rounds and time only, no command conditions |
| W43.D3 | Where a goal or loop shows while it works | The live line by the composer, opening its controls | A chip in the header |
| W43.D4 | Advisor notes | Cards in the conversation, severity as a word, held ones marked | A count by the Advisor icon, the notes in Session |
| W43.D5 | Plan review | Notes on lines, editing, the model choice, reopening | Notes on lines only |
| W43.D6 | Vibe, Autoresearch, Ratchet, `/pause` | Not in W43: Vibe and `/pause` have no route over RPC; Autoresearch's dashboard and Ratchet are their own work | Autoresearch's start, stop and clear with a one-line status, in W43 |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W43.0 | The probe, with Claude Haiku: (a) `goal create` over RPC with `rpc` in the overlay, `goal_updated` frames, continuation, pause by abort, a restored goal; (b) the budget through `goalRuntime`; (c) `/advisor on` with Haiku as the advisor, its notes' frames and entries, `getAdvisorStatusOverview` from the bridge; (d) `/prewalk` and its notices; (e) omp's plan tiers from the bridge | §6 says what holds; the plan changes where it doesn't |
| W43.1 | The mode's name on the button; the bridge's `modes` op and frames | Tests for the order |
| W43.2 | Goal: the form, the live line, its controls, the rows | Tests; the harness |
| W43.3 | Loop: the driver, the form, the live line | Tests for the driver's stops |
| W43.4 | Advisor: the switch, the icon, note cards, Session › Advisor | Tests for the cards; the harness |
| W43.5 | Prewalk | The harness |
| W43.6 | Plan review | Tests; the harness |
| W43.7 | README, the backlog | The full checks; the built app |

**Not in W43:** Vibe; `/pause`; Autoresearch; Ratchet; `/guided-goal`'s interview; the
Advisor's roster editor (`WATCHDOG.yml`); `loop.mode: reset` (a new session each round);
Prewalk's `restart` and `prewalk.auto`.

## 6. Findings

**The probe (W43.0, Claude Haiku, 12 December).**

- **Goal** works over RPC once `goal.continuationModes` lists `rpc` (ompi's run overlay now does):
  `goal create` answers with the goal and starts a turn; `goal_updated` frames carry the tokens
  and time as they grow; the goal completed through the agent's own tool, and `get_state.goal` was
  then `null`. Stopping a turn paused it. The budget changed through `goalRuntime.onBudgetMutated`
  on a paused goal. omp journals the goal on every change (`mode_change` `goal`, `goal_paused`,
  then `none`), each entry carrying the goal: the transcript shows only its end, once.
- **Advisor:** `/advisor on` answered "Advisor enabled."; the bridge read
  `getAdvisorStatusOverview` and `getAdvisorStats`; an `advisor_yielded` frame came after a turn.
  No note was given in two tries, so the note cards are drawn from omp's entry type
  (`custom_message` `advisor`, `details.notes`) and a test, not from a note seen live.
  [INFERENCE] A held note can't be told from a delivered one in the session file, so cards don't
  say "Held" (a deviation from §3.4).
- **Prewalk:** `/prewalk <model>` and `/prewalk off` each sent a `notice` with source `prewalk`
  and a line of command output; `getPrewalkState()` named the target. The handoff itself is a
  `model_change` entry with role `prewalk` (from the source, not seen).
- **Plan tiers:** `getRoleModelCycle` needs the cycle order; omp's setting read back undefined,
  so ompi passes omp's default order (smol, default, slow).

**In the harness (gemma4, 12 December):** the Mode menu with Goal… and Loop…; a goal with a 40k
budget started from its form, the Mode button reading Goal and the live line "Goal · 0 of 40k
tokens · 0s"; omp asked to use its `goal` tool (Ask first), and once allowed the row "Goal complete
· 15.6k of 40k tokens · 4m" appeared and the live line went. A loop of two rounds sent the prompt
twice and said "Loop finished after 2 rounds". The Advisor's switch with no model for its role:
the warning to pick one, and the button marked. Prewalk's switch: omp's notice that the target
(the same gemma) already matched. Plan review: a note on selected text, the "Carry it out with"
choice, an edit saved to the plan file, and Review the plan after leaving plan mode, which opened
it again (its notes don't survive that). Not seen: an advisor note, a goal paused and resumed
from its controls, a budget changed from them, a loop by time or command, Prewalk's handoff,
approving with another tier.

**Also changed:** the goal tool's approval reads "Change the goal: update it or mark it complete?"
instead of its bare name.
