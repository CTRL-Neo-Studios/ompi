# W83 — What fills the context

Written 24 December 2026. Status: agreed, and built the same day (§10). Follows [making room in the context](W82-keys-and-context.md).

**Say what in the conversation takes the room, so you know what is worth dropping.** Today 90 to 97% of it is one row called “Messages”.

## 1. What was found

Measured on omp 19.8.14, on copies of six of your larger sessions and in a new session in this project. Only counts were read, and no model was called.

**The first idea was wrong.** W83 was going to show what each loaded file and skill uses, and to-dos changed by agents as they change.

| Idea | Found |
|---|---|
| Tokens for each loaded file and skill | Your instruction file and 61 skills use 3.5k tokens of a 1M window. 0.3% |
| To-dos changed by agents, live | omp's `todo_updated` isn't about agents. It is for changes made outside the `todo` tool: from code omp runs, `/todo`, or ompi's own editor. 1 of your 49 sessions with a to-do list recorded any |
| How often a conversation compacted | 44 sessions did, 33 of them more than once, one 59 times |

**What does fill it** is the conversation, and most of that is tool output in four of the six:

| Session | Used | Messages | Tool output | Most of it from |
|---|---|---|---|---|
| 1 | 362k | 96% | 209k | reading files, 114k in 63 calls |
| 2 | 442k | 97% | 204k | reading files, 66k; commands, 60k |
| 3 | 289k | 95% | 148k | commands, 62k in 123 calls |
| 4 | 576k | 97% | 489k | reading files, 313k; searching, 158k |
| 5 | 117k | 90% | 7k | your own messages, 91k |
| 6 | 302k | 96% | 176k | reading files, 104k |

**Not every figure of omp's can be shown.** Each was compared with what a drop really freed:

| Session | Tool output listed | Freed | Thinking listed | Freed |
|---|---|---|---|---|
| 1 | 209k | 167k | 73k | 178k |
| 2 | 204k | 211k | 87k | 156k |
| 3 | 148k | 139k, by omp's count | 45k | 272k |
| 4 | 489k | 463k | 11k | 6k |
| 5 | 7k | 5k | none | none |
| 6 | 176k | 160k | 409k | 1k |

Tool output is close enough to act on. Thinking isn't. Probably providers count it differently; that wasn't looked into.

**A fault in W82.** The line “Dropped thinking · 119k → 115k tokens” uses omp's own count of what was freed. In session 3 that count was larger than the whole context, so the line would have ended at 0. In session 5 omp said 40k and nothing was freed.

## 2. W83.0 — The line after dropping thinking

It says “Dropped thinking · the model no longer sees it”, without figures. The header and the meter show the real count, read again after each drop since W82. The lines for tool output and pictures keep theirs.

## 3. W83.1 — “What fills it” opens the conversation

Under **Messages** in Session › Context › What fills it:

```
Messages                              347k
  Tool output                       ≈ 209k
    Read files · 63                   114k
    Ran code · 46                      34k
    Edited files · 24                  30k
    Searched · 26                      21k
    Ran commands · 34                   8k
    5 more tools                        2k
  Your messages, replies, thinking  ≈ 138k
Compacted 12 times
```

- The five largest tools, in the words ompi already uses for them; the rest in one row.
- The last row is what is left of Messages, so the two always add up. Thinking isn't split off (§1).
- If omp's figure for tool output is larger than Messages, there is no split.
- **Tool output** opens Make room with “Old tool output” chosen.
- **Compacted 12 times** goes to the newest one in the conversation. No row before the first.

**How.** The bridge's `context` op takes `detail` and uses omp's `buildSessionContextView`, sending totals only and never any text. It took 10 to 32 ms the first time and 1 to 8 ms after. ompi asks only while the rows are open, and again after a turn. An omp without that function shows the rows as now.

The same op passes omp an option that no longer exists (`snapcompactSavings`). It does no harm, and goes.

## 4. W83.2 — Make room says what it would free

“Old tool output” gets “Up to about 209k tokens.” in its description. omp keeps the newest 4k tokens, so it is never all of it. Thinking and pictures say nothing about size: there is no figure to trust.

## 5. W83.3 — To-dos changed outside the tool

ompi reads `todo_updated`, so such a change shows at once and not when the step ends. This is a few lines and rarely matters to you. It is here because the list is wrong until then.

## 6. Where it shows

| What | Level |
|---|---|
| The split and the number of compactions | Reference: in Session › Context, after opening What fills it |
| What a drop would free | Reference: in Make room |
| To-dos | Live: the to-do line that is there already |

Nothing new shows on its own.

## 7. Decisions

| ID | Decision | Why |
|---|---|---|
| D1 | No tokens per file or skill in Loaded | 0.3% of the window. It would point at the wrong thing |
| D2 | No figure for thinking, before or after | It was 409k against 1k in session 6, and far too low in session 3 |
| D3 | “About” on both parts of Messages | omp estimates them |
| D4 | No list of the largest single outputs | The five largest together hold 9 to 16% of it in sessions 1 to 4. No single one is worth finding |

## 8. How it is checked

- **Unit:** the split adds up; tool output larger than Messages; no tools; more than five tools; the thinking line without figures; `todo_updated` with a list, an empty list and one ompi can't read.
- **Contract, on the installed omp:** the view's categories and tools, and that no text is sent.
- **In the interface, with a scripted model:** the rows during and after a turn, after a drop, after a compaction and after a reload; Tool output to Make room; the newest compaction; 780 px wide.
- **On copies of your sessions:** the figure in Make room against what the drop frees, counts only.

## 9. Left out

- **A preview of exactly what a drop removes.** omp has none; ompi would have to copy its rules.
- **Dropping one tool's output, or one file.** omp drops by age, not by tool.
- **Warnings when one tool takes much.** The live line near full is enough.
- **Windows:** nothing here is different there, and it will not have been seen there.

## 10. Results and limits

**Built as planned, but for two texts.**

- **Make room doesn't say what a drop would free.** §4's “Up to about 209k tokens” was wrong. On copies of ten more sessions the drop freed more than that in seven, because it takes the thinking around the output with it: 53k listed and 130k freed in one, 112k listed and 73k freed in another. It now says how much tool output there is: “Tool output is about 209k tokens now.”
- **“Everything else”** instead of “Your messages, replies, thinking”, which didn't fit the column. Resting on it says what it holds.

**Seen in the interface, with a scripted model on omp 19.8.14:** the split after each turn; Tool output to Make room; a drop, 48.9k to 19.8k; two compactions, counted, and the newest gone to; a reload; 780 px wide. A to-do list made from code showed while that step was still running, 6 s before the turn ended.

**On copies of your sessions:** the split added up in all ten. Asking for it took 56 to 72 ms, there and back.

- During a turn the rows are hidden, as before: omp is asked only between turns.
- “2 times or more” shows when a very long conversation isn't loaded whole.
- The line after dropping thinking is tested, not seen: the scripted model doesn't think.
- W82's line after dropping old tool output keeps omp's own figures. They were close in §1, but for one session.
