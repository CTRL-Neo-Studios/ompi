# W17 — Review — plan

Written 8 December 2026. Status: decisions taken (§4, the defaults); W17.0 probe next.
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space". Backlog:
`sidenotes/missing-features.md` §7.7 "Review", "Annotate".

## 1. What it is for

omp reviews changes: `/review` hands a diff to reviewer agents, which report findings (what is
wrong, how serious, how sure, which file and lines) and a verdict. In ompi `/review` can be
typed and runs, and what comes back is a long prompt in the user's bubble, some agents in the
Session view, and the main model's prose. The findings themselves, the part made to be a list,
are never drawn.

## 2. What omp gives a host (19.4.8: source read; to be probed, §6)

**`/review [<folder>] [<ref>] [instructions]`** is a command omp ships as a bundled custom
command (`extensibility/custom-commands/bundled/review/`), and it runs over RPC.

- **With a pull or merge request** (`#12`, `!12`, `owner/repo#12`, a GitHub or GitLab address,
  `pr://…`, `mr://…`) it fetches the diff and asks nothing.
- **Without one**, in the mode ompi runs omp in, it asks through dialogs, which ompi already
  draws as request cards:

  | Its question | Then |
  |---|---|
  | "Review Mode": a request found in the conversation; against a base branch; uncommitted changes; a commit; a request; custom instructions | |
  | Against a base branch | "Select base branch to compare against" |
  | A commit | "Select commit to review", the last 20 |
  | A request | The open ones, with a search |
  | Custom instructions | A text box |

  The command's own words can't name a local target: only the dialogs can.
- **Then** it sends the main model a long "## Code Review Request" (what is reviewed, a table of
  changed files, the diff, or the start of each file past 50,000 characters or 20 files). The
  model starts `task` with `agent: "reviewer"`, one or several at once.
- **The reviewer** (`prompts/agents/reviewer.md`) reads, searches and runs commands, changes
  nothing, uses the model in omp's `slow` role, and may start scouts.

**Findings have a shape.** The reviewer reports with omp's `yield` tool, piece by piece:

| Piece | Fields |
|---|---|
| A finding (`type: ["findings"]`) | `title`, `body`, `priority` 0–3 (P0 blocks a release … P3 nice to have), `confidence` 0–1, `file_path`, `line_start`, `line_end` |
| The verdict | `overall_correctness`: `correct` or `incorrect`; `explanation`; `confidence` |

omp keeps them in the `task` call's result, `details.results[].extractedToolData.yield[]`
(`{ data, type, status }` each), and its terminal puts them together (`reviewVerdict()`): "Patch
is correct (82% confidence)", the explanation, a count per priority, then `[P1] title
file:line`. There is no review entry of its own. omp 19.4 runs tasks in the background, so
whether ompi finds the pieces in the `task` result, the `wait` result after it, or the
reviewer's own session file is to be probed.

**`/annotate`**, notes on lines, is a terminal overlay: over RPC it sends nothing. Its message
to the model is plain text ("## Code Review Annotations", then per note the path and line, the
hunk, the line, the note), so ompi could write the same from its own diff.

**Settings:** none for review.

ompi today: omp's dialogs show as request cards; agents list in Session › Agents; a task's
result is drawn as any tool's. The Git view (W10) shows the working tree's diffs.

## 3. Design

By the rule, each thing on its level:

| What | Level | Where |
|---|---|---|
| What to review | Needs the user | omp's questions, as request cards by the composer |
| A review running | Live | The live line's agents, as for any task |
| The review: verdict and findings | What the model made | In the conversation, where the reviewers ran |
| One finding's detail | Reference | Under that finding, on a click |

### 3.1 The review in the conversation (W17.1)

- Where the task ran, once the reviewers end: "**Looks correct** · 82% sure" or "**Found
  problems** · 3 findings · 91% sure", then the explanation.
- Under it the findings, most serious first: a priority tag, the title, `file:lines`. The first
  three show; "5 more" opens the rest. A finding opens to its body and how sure the reviewer is.
- Several reviewers make one review: problems if any found some, every finding in one list.
- A reviewer that failed or was stopped says so, with what it had found.
- `/review`'s bubble shows what was typed, opening to what omp was sent, as `/commit`'s does.

### 3.2 Starting one (W17.2)

- **Review…** in the Git view, beside the commit box, and in the palette; `/review` typed. Each
  sends `/review` with the instructions given, and omp asks the rest.
- The request cards for its questions are checked to read well: no "1." numbers, the branch and
  commit lists searchable when long.

### 3.3 Acting on findings (W17.3)

- On a finding: **Fix this** sends omp the finding as a prompt; **Show in Git** opens that
  file's diff at the lines, when the working tree has a change there; Reveal; Copy `file:line`.
- On the review: **Fix these…** with the findings ticked, P0 and P1 by default.

## 4. Decisions (defaults taken 8 December 2026)

| # | Question | Default |
|---|---|---|
| W17.D1 | Who asks what to review | omp, through its own questions, drawn as ompi's request cards: nothing to keep in step with omp. The other way: one dialog of ompi's own (uncommitted changes, a branch, a commit, a request, instructions) that then answers omp's questions for it, which rests on matching omp's wording |
| W17.D2 | Where the review shows | In the conversation only, folded to its first three findings. The other way: also a Review view in the side panel, a list beside the code |
| W17.D3 | When findings show | When a reviewer ends. The other way: one by one as they are reported, if the probe finds them in the live frames |
| W17.D4 | Going to the code | Show in Git when the file has a change in the working tree, else Reveal and Copy. No code shown under a finding. The other way: the lines themselves under each finding, read by ompi's host |
| W17.D5 | Fixing | A prompt in this conversation, per finding or for the ticked ones. Not a new session |
| W17.D6 | Notes on lines (`/annotate`) | Not in W17. Later: notes on the Git view's diff, sent in omp's own format |
| W17.D7 | Pull requests beyond passing one to `/review` | Not in W17: no list of requests, no CI state, no `/green` |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W17.0 | Probe, in a repository with a bug planted: (a) `/review` with nothing after it: the dialogs as frames, and how ompi draws each now; (b) where the reported pieces land with tasks in the background, with one reviewer and with several, and their exact shapes; a recording kept as a test fixture; (c) whether a local model keeps to the reporting protocol, and which model the `slow` role gets with one model set up; (d) `/review #1` with no `gh` signed in; outside a repository; with nothing changed; (e) how long it takes | Findings in §6; the design corrected |
| W17.1 | The review block: putting the pieces together, the verdict, the findings, several reviewers, a failed one; `/review`'s bubble | Unit tests on the recording; e2e: review the planted bug, the block names it |
| W17.2 | Review… in the Git view and the palette; the request cards' wording | e2e: each way in, each kind of target |
| W17.3 | Fix this, Fix these…, Show in Git at the lines, Copy | e2e: a finding fixed, and the Git view shows the change |
| W17.4 | Backlog and docs | — |

## 6. Findings

None yet: W17.0 fills this.

**Not in W17:** notes on lines; a security scan (omp's `security-reviewer` agent); `/green`;
GitHub and GitLab switches; reviewing in a checkout made for the request (omp's PR checkouts,
see W16.D8).
