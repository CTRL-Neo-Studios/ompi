# W39 — Agents: one roster for the session, its tree and totals, and parked agents back — plan

Written 12 December 2026. Status: built 12 December, decisions agreed as proposed; what differs from §3 is at the end of §6.
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space".
Asked for by the user on 12 December, choosing it as the next item from the backlog
(`sidenotes/missing-features.md` §3, "Hub").

## 1. What it is for

omp's task tool starts agents that work beside the session: scouts, reviewers, workers, and
agents those agents start. In ompi each shows in the conversation (W2's agents block), opens as
its own thread, and is listed in the Session view with its model, context, time and cost. What
the user can't do: see the whole family at once, as a tree, with what it all cost; find the one
that failed among twenty; see where an agent wrote its output or which worktree it works in; and
talk to an agent that finished, or one from before a restart, which omp keeps parked and can
bring back. When W39 is done, the Agents view is that roster.

## 2. What there is

### 2.1 In ompi

- **The agents block** in the conversation, where the task call is (`AgentsBlock.vue`): each
  agent's row, its doing line, its glyph.
- **An agent's thread** (`AgentThread.vue`): its own conversation, a composer that steers it
  while it runs (`steer_subagent`), Stop (`cancel_subagent`).
- **Session › Agents** (`AgentsList.vue`): every agent, working ones first; a row opens its
  model, context, time and latest steps, with Open and Stop.
- **The live line**: "2 of 5 agents running", opening the list.
- **What ompi knows** (`agents.ts`): live from the subagent frames (`set_subagent_subscription`),
  and for a session read back from disk, from the task call's result, the `wait` results after
  it and each agent's session file: id, kind, task, status, steps, tool calls, requests, cost,
  time, model, context. Not its parent agent, not whether omp has it parked.
- `/hub` and `/agents` open Session (W6).

### 2.2 In omp (source read at 19.5.1, 12 December 2026; not run)

- **Agent Hub** (`modes/agent-hub-runtime.ts`, `ui/overlays/pickers/agent-hub`) is the terminal's
  roster: status (running, idle, parked, aborted), parent, model, current task, cost, time,
  requests, tool calls and tokens; a flat list or a parent/child tree; a filter; an inspector
  (current tool, context use, lineage, output and patch paths, worktree branch); the transcript;
  chat (steer), revive and kill. It finds the parked agents of a resumed session and lists
  advisor transcripts read-only.
- **The registry** (`registry/agent-registry.ts`) holds a record per agent: `parentId`, `kind`
  (`main`, `sub`, `advisor`), `status`, `sessionFile`, `activity`, a history summary. ompi's
  bridge already reads it (`AgentRegistry.global().list()`, to find the main session).
- **Parked and revived** (`registry/agent-lifecycle.ts`): an idle agent is parked (its session
  closed, its transcript kept); `ensureLive` revives it, a killed one too. Agent Hub's chat
  revives then prompts; RPC's `steer_subagent` reaches only running agents.
- **Over RPC:** `get_subagents` (id, agent, status, task, session file, progress with tokens,
  requests, cost, context, model), `get_subagent_messages`, `steer_subagent`, `cancel_subagent`.
  No parent, no parked agents, no revive.

## 3. Design

By the rule, each thing on its level:

| What | Level | Where |
|---|---|---|
| Agents working | Live | The live line, as now; it opens the Agents view |
| An agent that failed or waits on the user | Needs the user | In the conversation, as now (its row in the agents block, its question as a request card) |
| The roster, the tree, totals, details, parked agents | Reference | The Agents view in the sidebar, opened from the live line, an agent's row, `/hub`, `/agents` and the palette |

Drawn in [mockups/W39-agent-hub.svg](mockups/W39-agent-hub.svg).

### 3.1 The Agents view

- **Head:** the totals. "12 agents · 3 running · $1.84 of this session's $4.10 · 1.2M tokens".
- **Filter:** All, Working, Finished, Failed; a search over ids, kinds and tasks.
- **Rows:** a tree by who started whom (D2): the session's own agents at the top level, an
  agent's agents under it, folded once finished. Each row: glyph, id, kind, its doing line or
  how it ended, and on the right its cost or time. A parked agent's glyph says it is resting.
- **A row opens its details** in place, one at a time: task, model, context (used of window),
  requests, tool calls, tokens, cost, time; the current tool while it works; where it came from
  (its parent chain, the task call, with Show in conversation); where it wrote (its output and
  patch files, its worktree and branch when it works in one), each with Open or Show in Finder;
  Open (its thread), Message…, Stop.

### 3.2 Talking to a finished agent

- An agent that finished, or one omp parked, takes a message in its thread like a running one:
  the composer says "Message <id>: it starts again", and sending brings it back (omp's revive),
  then the message goes as its user. Its glyph turns working.
- After ompi restarts or a session is resumed, its earlier agents are listed as parked (from
  omp's registry, through the bridge), and can be opened and messaged the same way.

### 3.3 Advisors

An advisor (an agent omp attaches to watch the session) is listed under its own head, its
transcript read-only (D5).

### 3.4 What moves

Session › Agents becomes a link to the Agents view; the view is the one roster. The agents
block in the conversation and the thread stay as they are.

## 4. Decisions (agreed with the user, 12 December, as proposed)

| # | Question | Agreed |
|---|---|---|
| W39.D1 | Where the roster lives | An Agents view of its own in the sidebar, opened from the live line, `/hub`, `/agents`, an agent's row and the palette; Session keeps a link. The other way: keep it as a section of Session, with the totals, tree and details added there |
| W39.D2 | Tree or list | A tree by who started whom when an agent started agents; a flat list otherwise, so most sessions look as now. The other way: always a flat list with the parent named in each row's details |
| W39.D3 | Messaging a finished or parked agent | Allowed: the message brings it back (omp's revive) and it works again, at its model's cost; the composer says so. The other way: messages reach running agents only, as now |
| W39.D4 | Totals | In the view's head: the agents' cost and tokens beside the session's own. The other way: only per agent |
| W39.D5 | Advisors | Listed read-only under their own head when the session has one. The other way: left out, as the Agents view is about agents the session started |
| W39.D6 | Agents from before a restart | Listed as parked from omp's registry, openable and messageable (D3). The other way: listed from the saved results only, as now, readable but not reachable |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W39.0 | The probe, with Claude Haiku through the bridge: (a) the registry from the bridge: each record's `parentId`, `kind`, `status` (`idle`, `parked`) for agents and agents' agents; (b) revive from the bridge (`AgentLifecycleManager.ensureLive`, then a prompt as Agent Hub's chat does) on a finished agent and on a parked one after a restart; the frames ompi gets; (c) after a resume, `registerPersistedSubagents`: whether the registry lists the earlier agents; (d) where an agent's output and patch files and worktree are recorded; (e) an advisor's record | §6 says what holds; the plan changes where it doesn't |
| W39.1 | The bridge's `agents` op (parents, kinds, parked) and `agents.message` (revive and prompt); `agents.ts` takes parents and parked | Tests for the tree and the totals; a contract test for the op |
| W39.2 | The Agents view: head, filter, tree, details; Session's link; the ways in | Tests for the filter and the folding; in the harness, a session with agents |
| W39.3 | Messaging a finished or parked agent from its thread | In the harness: a finished agent messaged, working again |
| W39.4 | Advisors; README, the backlog | The full checks; a walk in the built app |

**Not in W39:** agents of other sessions (omp's fleet view); renaming agents; moving an agent to
another session; the IRC between agents beyond what the thread shows (W2).

## 6. Findings

Probed 12 December with Claude Haiku through the bridge (omp 19.5.1), the throwaway
`test/w39-probe*.ts`, in a folder whose `.omp/config.yml` sets `task.maxRecursionDepth: 2`.

- **Agents' agents:** omp's default `task.maxRecursionDepth` is 1, so agents can't start agents
  unless the user raises it; the tree shows only then (D2 holds). An agent's agent is named
  `Outer.Inner`, and its frames reach the session's subscription as the session's own do.
- **The registry from the bridge** (`AgentRegistry.global().list()`): `Outer` with `parentId`
  `Main`, `Outer.Inner` with `parentId` `Outer`, both `kind` `sub`; `idle` once finished.
  `get_subagents` lists running agents only (empty once they finish).
- **Messaging a finished agent** (`sendOperatorMessage` with `AgentLifecycleManager.global()`):
  it works again; ompi gets `subagent_lifecycle` started, `subagent_progress`, completed, as for
  a new run; it goes back to `idle`.
- **After a resume:** the registry is empty until `session.hydratePersistedSubagents()` runs;
  then both agents are `parked`, with their parents. Messaging a parked one revives it (omp
  19.5's cold reviver, installed for every mode but ACP) and the same frames follow. omp refuses
  when the agent's folder is gone ("no reviver registered") or it ran isolated ("isolated runs
  are not resumable by design"); ompi shows omp's words.
- **What an agent wrote:** the registry's `history` holds `outputPath`, `patchPath`,
  `branchName` (isolated runs), `metrics` (tokens, requests, tools, cost, time, context),
  `resolvedModel` and `rootSessionId`, the session whose tree it belongs to. An isolated
  agent's worktree is gone once it finishes; its branch and patch are what remains, so the
  details show those rather than a worktree folder.
- **Totals:** the session's `getUsageStatistics()` gives `cost` (everything, the agents' results
  included) and `subagentCost`, the split omp's status line uses.
- **Advisors** were not probed (none attached in the probe); their records carry `kind`
  `advisor` and list like the rest.

**Built, and what differs from §3:** the bridge's `agents` and `agents.message` ops (version 23,
capability `agents`), `utils/omp/roster.ts`, `side/AgentsPanel.vue` (Session's agents list
removed), the thread composer messaging a finished agent. `/agents` isn't a way in (in omp it
opens the settings of each agent type: model, prewalk, advisor); `/hub` and `/subagents` are. The filter and search show
once there are more than five agents. There is no Message… button: Open leads to the
conversation, whose composer says "Message <id>: it starts again". No "Show in conversation"
and no worktree folder (gone once an isolated agent finishes; its branch shows). Seen in the
harness with gemma: an agent started, its details, a message bringing it back.
