# W17 — Review — plan

Written 8 December 2026. Status: **done**, 9 December 2026 (§6). Decisions taken (§4, the
defaults; W17.D8 added by the probe).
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

**Findings have a shape, but only when omp is asked for it** (§6). The reviewer's definition has an
output schema, and omp honours it only with `task.structured` on (off by default): then the
reviewer reports with omp's `yield` tool, piece by piece:

| Piece | Fields |
|---|---|
| A finding (`type: ["findings"]`) | `title`, `body`, `priority` 0–3 (P0 blocks a release … P3 nice to have), `confidence` 0–1, `file_path`, `line_start`, `line_end` |
| The verdict | `type: ["overall_correctness"]` `correct` or `incorrect`; `["explanation"]`; `["confidence"]` |
| The whole | a last yield with `type: null` and every field above in one object |

A background task (omp 19.4 runs them so) saves them in a `custom` entry `job_result` written when
the task call's agents end: `data.toolCallId`, then `data.result.details.progress[]`, one per
reviewer, each with `id`, `status`, `resolvedModel`, `extractedToolData.yield[]` (`{ type, status,
data }`). The model reads the whole as JSON in a `<task-result>` in the `wait` result or an
`async-result` message. With `task.structured` off the reviewer has no `yield` tool and its last
message is the result: free text, in whatever form the model picks.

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

- Where the task ran, once its reviewers end (the `job_result` entry): "**Looks correct** · 82%
  sure" or "**Found problems** · 3 findings · 91% sure", then the explanation.
- Under it the findings, most serious first: a priority tag, the title, `file:lines`. The first
  three show; "5 more" opens the rest. A finding opens to its body and how sure the reviewer is.
- Several reviewers make one review: problems if any found some, every finding in one list.
- A reviewer that failed or was stopped says so, with what it had found.
- A reviewer that reported in text (structured off, or a model that didn't yield) shows that text
  as it is, folded; ompi doesn't guess at findings in prose.
- `/review`'s bubble shows what was typed, opening to what omp was sent, as `/commit`'s does; the
  session's title says "Review of uncommitted changes" (the request's Mode line), not
  "## Code Review Request ### Mode …".

### 3.2 Starting one (W17.2)

- **Review…** in the Git view, beside the commit box, and in the palette; `/review` typed. Each
  sends `/review` with the instructions given, and omp asks the rest.
- The request cards for its questions are checked to read well: no "1." numbers, the branch and
  commit lists searchable when long; the base-branch list starts with the branch checked out,
  which omp then refuses ("No changes between feature and feature"), so that one is left out or
  last.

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
| W17.D8 | Getting findings as data (found by the probe) | ompi turns on omp's `task.structured` in its sessions' run overlay, so reviewers yield findings. It also lets the main model give any task an output schema, which it may then use. The other way: leave it off and show each reviewer's text, which no model kept to a shape in the probe |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W17.0 | Probe, in a repository with a bug planted: (a) `/review` with nothing after it: the dialogs as frames, and how ompi draws each now; (b) where the reported pieces land with tasks in the background, with one reviewer and with several, and their exact shapes; a recording kept as a test fixture; (c) whether a local model keeps to the reporting protocol, and which model the `slow` role gets with one model set up; (d) `/review #1` with no `gh` signed in; outside a repository; with nothing changed; (e) how long it takes | Done, §6 |
| W17.1 | The review block: putting the pieces together, the verdict, the findings, several reviewers, a failed one; `/review`'s bubble | Done, §6 |
| W17.2 | Review… in the Git view and the palette; the request cards' wording | Done, §6 |
| W17.3 | Fix this, Fix these…, Show in Git at the lines, Copy | Done, §6 |
| W17.4 | Backlog and docs | Done, §6 |

## 6. Findings

**W17.0, done 8 December 2026,** with omp 19.4.9: a throwaway driver speaking `rpc-ui` as ompi
does (answering omp's dialogs), a repository whose uncommitted change plants two bugs in
`stats.js` (an average divided by `length - 1`, a max loop from index 1), and one with 3 files and
about 150 changed lines for two reviewers. Local runs used gemma4 (the e2e store, one model). With
the user's agreement, two runs used their own setup (main `anthropic/claude-sonnet-5-5`, `slow`
role `openrouter/moonshotai/kimi-k3.1-pro`), with their sessions in a temporary folder.

**(a) The questions.** `/review` alone asks `select` "Review Mode": "1. Review against a base
branch (PR Style)", "2. Review uncommitted changes", "3. Review a specific commit", "4. Review a
specific PR/MR", "5. Custom review instructions". Then "Select base branch to compare against"
(every local branch, the checked-out one first) or "Select commit to review" (`90558ee change 2`,
…, the last 20). ompi draws them as request cards with omp's numbers. Then omp sends the user
message "## Code Review Request" (mode, a table of files, "Create exactly **1 reviewer task**",
the reviewer's rules, the diff), which ompi shows whole as the bubble and as the session's title
("## Code Review Request ### Mode Reviewing uncommitted changes (staged + unstag…", header and
sidebar). In ompi's own session the `task` call asked for approval (Edits allowed), then: an agent
row "reviewnotesmdch… Finding: (None)" (the reviewer's last line), "Waited for … · still running",
"Waited for …", and the main model's sentence. Nothing drew the findings.

**(b) Where the pieces land.** omp runs the reviewers as one background `task` call (`details.async
{ state: "running", jobId }`); the main model then calls `wait`, which returns "Still Running", then
each reviewer's `<task-result>` as it ends ("delivered by this wait"); a reviewer that ends while
nothing waits arrives as a `custom` message `async-result` that starts a turn. When all of a call's
reviewers have ended, omp saves a `custom` entry `job_result` (`data.toolCallId`, `data.toolName:
"task"`, `data.result.details.progress[]`). With `task.structured` off (the default), no reviewer has
a `yield` tool ("No `yield` tool exists" in its system prompt) and `extractedToolData` is absent:
the result is the reviewer's last message. With it on (an overlay `task: { structured: true }`),
`progress[0].extractedToolData.yield` held two findings (`type: ["findings"]`, `data: { title, body,
priority: 1, confidence: 1, file_path: "stats.js", line_start: 4, line_end: 4 }`, the second at line
9), `overall_correctness: "incorrect"`, `explanation`, `confidence: 1`, and a last yield with
`type: null` holding all of it in one object; the `wait` text carried the same object as JSON and
"Structured output: schema valid". Several reviewers: one `task` call with `tasks[]`, one
`progress[]` row each (`reviewer-counts`, `reviewer-sums`), each delivered by its own wait. Kept as
`test/recordings/omp-19.4.9-review.json`: the structured run's message entries and its `job_result`,
paths replaced (`/repo`, `~`, `/tmp/x`); it names the user's two models.

**(c) The protocol.** Without `yield`, no model kept a shape: gemma wrote "Finding: incremental
`yield`, `type: ["findings"]`; `data`: - `priority`: P1 …", kimi "Finding - type: ["findings"] -
priority: 1 …"; in the 3-file run gemma's reviewers wrote prose and a refactor, and missed both
bugs. With one model set up, the `slow` role is that model (`modelRole: "slow"`, `resolvedModel:
ollama/gemma4:latest:high`). Not tried: gemma with `task.structured` on. After the review, the main
model went on to fix the bugs unasked in both gemma runs (edits, then tests in `eval`).

**(d) Refusals,** each a `notify`, no turn: `/review #1` without `gh`: error "Cannot resolve #1 in …:
GitHub repository context is unavailable. Pass `repo` explicitly or run the tool inside a GitHub
checkout."; outside a repository, after Review Mode: error "No repository in …; use /review <dir>
or /review owner/repo#N"; nothing changed: warning "No uncommitted changes found"; the base branch
checked out: warning "No changes between feature and feature".

**(e) Time.** gemma: one reviewer 49 s, the whole turn 155 s (with its unasked fix); two reviewers
58 s and 1 m 43 s, the turn 250 s. The cloud setup: reviewer 31.6 s, the turn 40–50 s.

Design corrected above: §2 (findings only with `task.structured`; `job_result`), §3.1 (where the
block reads from; a reviewer's text shown as it is; the title), §3.2 (the base-branch list),
W17.D8 (new).

**W17.1, done 9 December 2026.** ompi's run overlay turns on `task.structured` (W17.D8,
`overlays.rs`). The `job_result` entry is parsed (`schema.ts`), and so is `async-result`, kept
hidden, for the agents' text answers. `review.ts` `reviewOf` puts a task call's reviewers
together: each one's sections and its last whole object, which wins where it has a field;
priorities read from 1 or "P1"; incorrect when any reviewer says so, the least sure reviewer's
confidence, every finding most serious first; a reviewer that gave up keeps its reason (an aborted
yield's `error`), one that reported no data keeps its text (`taskOutputs` reads the
`<task-result>` envelopes); a task with no `reviewer` is no review. `buildItems` attaches the
review to its `task` call, and `ReviewBlock.vue` draws it under the agents: "Found problems ·
2 findings · 100% sure", the explanation, findings as `P1` (P0 red, P1 amber), title,
`stats.js:4`, three shown and "N more", a click opening the body and "100% sure it is a real
bug". `/review`'s bubble reads `/review` with "What omp was sent" (`typedCommand`), and a session
that starts with one is titled "Review: uncommitted changes (staged + unstaged)" (`sessions.rs`
`review_mode`). A detail found on the way: one malformed yield hid all of them (each is now read
on its own), and omp writes the last yield with no `type` and an aborted one with no `data`.

Checks: unit tests on the recording (the verdict and both bugs at `stats.js:4` and `:9`), on
sections alone, several reviewers, a reviewer with text, a stopped one, one that gave up, a
non-reviewer task; `/review`'s bubble; the title (Rust). e2e with gemma, the planted bug in the
workspace, `task.structured` on through the overlay: the first reviewer gave up, and the block
read "No verdict · review-stats-js gave up: Cannot analyze the diff for stats.js because the diff
hunks were not provided…"; gemma started a second, which yielded, and its block read "Found
problems · 2 findings · 100% sure", the explanation, "P2 Incorrect divisor for average calculation
stats.js:5", "P2 Max function incorrectly skips first element… stats.js:10" (gemma's line numbers,
one off), and a finding opened to its body. The header read "Review: uncommitted changes (staged +
unstaged)", the bubble `/review`. So gemma keeps to the protocol once it has the `yield` tool
(§6 (c) left that open).

**W17.2, done 9 December 2026.** **Review…** sits beside Have omp commit its work… in the Git view
(shown with any repository): a popover says what omp's reviewers do and that omp asks next what
to review, with a box for what to look at; it sends `/review <that>`. The palette's This session
has **Review changes…**, which sends `/review`; `/review` typed works as before. omp's questions
read as ompi's: a list numbered "1. …", "2. …" in order loses its numbers (omp still gets its
own words), "Review Mode" reads "What should omp review?", the branch question "Compare with
which branch?", the commit one "Which commit?" (`requests.ts` `dialogView`); a choice of more than
8 gets a filter and scrolls. The branch the session is on goes last, "Checked out: nothing to
compare". It comes from the last status the Git view or This session read (`useSession`
`lastGit`): a bridge call made while omp's question is open waits behind the `/review` that asked
it (found here), so the card can't ask. With neither read yet, the order is omp's.

Checks: unit tests (numbers dropped only from a list counting 1, 2, 3; the titles; the branch
last). e2e, the workspace a repository on `feature` (10 commits ahead of `main`, one file
changed): the Git view's Review… with "the notes" sent `/review the notes`; "What should omp
review?" listed four choices without numbers (omp drops Custom when instructions are given);
the branch question listed `main`, then `feature` "Checked out: nothing to compare"; `main` gave
the title "Review: changes between `main` and `feature` (PR-style)". The palette's Review changes…,
then "Review a specific commit": 11 commits with a filter; "note 7" left one, which gave "Review:
commit `2f139e7`". `/review` typed, then "Review a specific PR/MR": omp's notice "Failed to
resolve repository for PR picker: GitHub repository context is unavailable…" (no `gh`). Each
review was stopped once omp sent its request. Not checked: Custom review instructions' text box.

**W17.3, done 9 December 2026.** An opened finding has **Fix this**, **Show in Git** and **Copy
`file:line`**; its menu adds Reveal. Fix this sends omp the finding (`review.ts` `fixPrompt`:
"Fix this finding from the review:", then `[P1] title (stats.js:3)` and the body), as a
follow-up while a turn runs. Show in Git shows only for a file the working tree has changed
(from the last status read; offered when none was) and opens its diff with the finding's lines
marked by an amber bar and scrolled to (`openView` takes the lines, `GitDiff` `mark`). A review
with two or more findings has **Fix these…**: a list to tick, P0 and P1 ticked, then "Fix N", one
prompt numbering them.

Checks: unit test (`fixPrompt` for one and for several). e2e with gemma, the planted bug, the Git
view open first: Review… then uncommitted changes gave "Found problems · 2 findings · 98% sure",
"P1 Incorrect divisor in average function stats.js:3", "P3 Non-idiomatic and overly complex max
implementation stats.js:6" (gemma's numbers, one off; it called the skipped first element a
style point). Show in Git opened `stats.js`'s diff with line 3 marked. Fix these… had the P1 alone
ticked; Fix 1 sent "Fix this finding from the review: [P1] Incorrect divisor…", omp changed the
divisor back, and the Git view then showed `stats.js` with only the `max` change left, marked as
this session's. Not checked: Copy (the clipboard) and Reveal (Finder).

**W17.4, done the same day.** Backlog §7.7's Review row says what is built and what is left (a
request reviewed in its own checkout, a security scan, `/green`, a list of requests); §8 notes
that `/review`'s menu arrives as dialogs. W17 moved to Done in `ROADMAP.md`.

**Not in W17:** notes on lines; a security scan (omp's `security-reviewer` agent); `/green`;
GitHub and GitLab switches; reviewing in a checkout made for the request (omp's PR checkouts,
see W16.D8).
