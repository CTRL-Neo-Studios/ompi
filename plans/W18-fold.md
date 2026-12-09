# W18 — Fold a turn's work — plan

Written 9 December 2026. Status: done (W18.1, 9 December 2026); decisions taken (defaults, §4).
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space". Asked
for by the user, after omp's own GUI (Tern, its "Fold work").

## 1. What it is for

A long turn fills the conversation with rows: a thought, a read, an edit, a command, again and
again. By the rule, finished work is reference: it should fold away, and what the model says
stays. Tern folds it; ompi shows every row.

## 2. What omp gives a host

Nothing to call: the fold is Tern's own, and Tern's code isn't in omp's source. omp's tests state
its rule (`test/modes/components/irc-tool-activity-visibility.test.ts`, Tern 0.9.41): a step is a
tool call with the blocks after it that add nothing; two or more steps in a row go under one
"Worked for" head; any other block ends the run. Tern's screenshot adds: while the turn works, the
head reads "Working" with the run's lines added and removed, then a strip of the steps' icons with
a count, and the last rows stay open.

## 3. Design

| What | Level | Where |
|---|---|---|
| A run of work while it goes on | Live | The head ("Working +99 −64"), the strip, and the last rows open under it |
| A finished run | Reference | The head ("Worked for 3m 12s +99 −64") and the strip; a click opens it |
| What the model says, asks or makes | Conversation | Never folded: text, pictures, questions, artifacts and reviews end a run |

- **A run** is consecutive steps of a reply (one model message each) that hold only thinking and
  tool calls, with two or more calls among them. A step with text, a picture, an error, a
  question, an artifact card or a review isn't work and ends the run.
- **The head**: "Working" while the run is the end of the turn that is streaming, else "Worked for"
  and the time from its first step to its last; the lines its edits added and removed.
- **The strip**: the icons of the kinds of step it holds, in the order they first came (a thought,
  a command, an edit…), and the number of rows folded.
- **While working**, the last three steps stay open under the strip, and the step streaming now
  under them, as today.
- **A click** on the head or strip opens the run: every step, as today. Another folds it.
- **Settings › Appearance › Fold work**, on by default: off, every row shows as before.

## 4. Decisions (defaults taken)

| # | Question | Default |
|---|---|---|
| W18.D1 | What a run is made of | Whole steps (model messages) of only thinking and calls. The other way: Tern's, block by block, so a step's text ends the run and its call starts the next; ompi renders a reply step by step, so that would mean splitting steps |
| W18.D2 | Whether thinking is part of a run | Yes, as in Tern's screenshot (its strip has the thought icon). The other way: thinking ends a run, as omp's test reads |
| W18.D3 | What stays open while working | The last three steps. The other way: none, only the step streaming |
| W18.D4 | A finished run | Folded, head and strip only. The other way: the last rows stay open after the turn too |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W18.1 | The rule (`workRuns`, `runSummary`), the fold (`WorkFold`) in a reply (`MessageGroup`), the setting | Done 9 December 2026. Unit tests (runs and what ends them, the summary, the setting); e2e with gemma, five `bash` calls: while working "Working" with the last three steps open under it and the step streaming; once done "Worked for 1m 09s" with a thought and a terminal icon and "+10"; a click opened all ten rows, another folded them; Fold work off showed every row |

## 6. Findings

- **The time** runs from the first step's message to the last, so a wait for an approval in
  between counts (the e2e run's 1m 09s held a minute of waiting for "Allow").
- **A step's place** (first, last) counts only the steps that show, so the copy and branch actions
  stay on the reply's last shown step and Technical's head on its first.
- **The reply's last step** keeps its thought: it holds the answer's text, so it isn't work.

**Not in W18:** folding inside one step (W18.D1); folding a subagent's own transcript; a different
fold for the Technical preset.
