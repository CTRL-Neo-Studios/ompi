# Watching the work: what step is the model on

Written 6 December 2026 from the user's words and ten screenshots of one turn (Performance 2's P1
and P2), shown in ompi and in omp's own interface. A note to come back to before release, not a
plan: nothing here is designed or built.

## 1. The problem, in the user's words

- The core problem is **"showing what step the model is at, and I'd like to view it, and interfere
  quickly once it takes a different turn that I didn't like."**
- The two interfaces fail it in opposite ways:
  - **omp shows everything and clutters.** "They aren't the only things that are in the viewport
    so I often find myself scrolling down/up to keep up."
  - **ompi is fast and clean and hides the work.** "Less transparent and you'd just need to cross
    fingers to hope they work."
- **Not asked for:** copying omp's interface into ompi. "That's not solving the core problem."
- **How the user works:** "I like watching omp work. When I press enter at the prompt, I really
  enjoy myself watching it go; it shows me the screenshots it took, shows me at which part what
  jobs are running, and I can click into them to see what's going on."
- **"There is a better way of doing this. Todo lists for example could be one."** omp makes a
  to-do list on some turns and shows it; ompi doesn't show one, where other harnesses do (Claude
  Code, Antigravity).

## 2. The same turn in both

| Moment | omp | ompi |
|---|---|---|
| The reply's table of numbers | The table, and a chart drawn under it: before and after per run, with the change in percent ([04](screenshots/04-omp-table-with-chart.png)). The user: "a much better diagram comparison than a straight table." | The table only ([01](screenshots/01-ompi-reply-table.png)). |
| A shell command | What it is for ("Locating the P1 exit line"), the command, its output, "Done 0.0s" ([05](screenshots/05-omp-bash-output-and-edit-diff.png)). | One line: "Ran" and the start of the command, cut off ([02](screenshots/02-ompi-tool-rows.png)). |
| Code run in the eval tool | The code, what it printed, and each browser call it made ([07](screenshots/07-omp-eval-with-browser-log.png)). | "Ran code running javascript", the same words for every call: ten such rows say nothing about which did what ([02](screenshots/02-ompi-tool-rows.png), [03](screenshots/03-ompi-failed-row-open.png)). A failed one says "failed" and opens to its error. |
| A screenshot or picture a tool returned | Shown under the call: the app's screenshot ([08](screenshots/08-omp-screenshot-inline.png)), a contact sheet of six looks ([09](screenshots/09-omp-image-grid.png)), a before/after pair ([10](screenshots/10-omp-side-by-side-image.png)). | Nothing. |
| A background job finishing | A card: "1 job settled, 1 done", the job's purpose, its id and how long it ran ([06](screenshots/06-omp-job-settled-and-thinking.png)). | "Waited for the agents" and the wait's purpose ([02](screenshots/02-ompi-tool-rows.png)). It was a shell job, not an agent. |
| Thinking | Its text, in italics, as steps on a line ([06](screenshots/06-omp-job-settled-and-thinking.png), [09](screenshots/09-omp-image-grid.png)). | "Thought", folded ([02](screenshots/02-ompi-tool-rows.png)). |
| An edit | The diff with line numbers, the changed words marked ([05](screenshots/05-omp-bash-output-and-edit-diff.png)). | The diff, clipped, "37 more lines · Show all" ([02](screenshots/02-ompi-tool-rows.png)). Close to omp's. |
| Agents and changed files | Not in these screenshots. | Always in view, in the right panel ([01](screenshots/01-ompi-reply-table.png)). |
| Jobs still running (added 6 December 2026: "omp shows me what jobs are running") | While it waits: "waiting on 2 of 3 jobs, 1 done", a tile per job with its time and latest progress line; a tray above the composer with the running job, the call it is on, and "16 done" ([11](screenshots/11-omp-running-jobs.png)). | "Waited for the agents"; subagents in the right panel's Agents list; nothing for shell jobs. Cataloged in `sidenotes/missing-features.md` §7.1. |

## 3. What ompi doesn't show, and where that is in the code

Read from the code on 6 December 2026; none of it measured or tried.

- **Pictures in tool results.** A tool's result keeps its image blocks (`ToolResult.content`), but
  `ToolCard.vue` renders none. Only images in the assistant's own message show
  (`transcript.ts` `assistantParts`).
- **The to-do list.** A `todo` call is a row reading "Updated the to-do list" (`tools.ts`). The
  list itself, and which item is in progress, appear nowhere.
- **What a call is for.** omp sends an intent with each call (`ToolView.intent`). The `eval` row
  shows its language instead, and a shell row its command.
- **Jobs.** `wait` is worded "Waited for the agents" (`tools.ts`) whatever it waited on, and there
  is no list of running background jobs as there is of agents.
- **Charts for tables of numbers.** Not in ompi.

## 4. What to keep from each

- **From ompi:** the quiet transcript, one row per call; agents, changed files and context always
  in view beside it.
- **From omp:** seeing the evidence as it comes (pictures, output, charts), what each step is for,
  and which jobs are running.
- **Not from omp:** every call opened in full in the one scrolling column, so the current step
  scrolls away.

## 5. Open, for when this becomes a plan

- Where "the step it is on now" lives so it never scrolls away: the to-do list is the user's
  first candidate. The right panel already holds agents and changes.
- What the list shows on turns where omp makes no to-do list.
- How the user interferes from there: today, Stop and a new message.
- Whether pictures show in the transcript, beside it, or both, and how large.
- Whether the chart under a table is omp's to draw or ompi's.
