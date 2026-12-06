# Missing features

Written 6 December 2026, after the performance pass. The five features the user named on
5 December as still missing from ompi: "omp computer use in ompi, hub, collab, session, Ompi
Artifacts", under the aim that most of omp's features get an interface in ompi.

Facts about omp are read from the docs of the installed omp (19.4.5) unless marked. Nothing
here has been run against omp yet. "Not checked" means exactly that; each feature's plan
starts by checking it.

| # | Feature | Status | Plan |
|---|---|---|---|
| 1 | Ompi Artifacts | A0 and A1 done; A2 (the stage) next | `plans/ARTIFACTS.md` |
| 2 | Computer use | Not started | none yet |
| 3 | Hub | Not started | none yet |
| 4 | Collab | Not started | none yet |
| 5 | Sessions | Not started; scope needs the user's word | none yet |

## 1. Ompi Artifacts

- **What it is:** ompi's version of Claude Artifacts. omp makes a page, document, table or
  image as its own piece of work; ompi shows it beside the chat, keeps its versions and lets
  the user ask for changes.
- **In omp:** no such concept. The nearest thing is the session's `local://` folder
  (`<session>/local/`), where omp can write files that belong to the session and are copied
  on fork.
- **In ompi today:** the right sidebar's Artifacts tab lists every file in the session's
  folder (tool output, subagent transcripts, pasted images, plans) and opens text and images
  in a dialog (`ArtifactsPanel.vue`, `src-tauri/src/artifacts.rs`). Read-only. Nothing is
  rendered as a page, nothing is versioned, and nothing tells omp to make one.
- **Missing:** all of the feature itself. See the plan.

## 2. Computer use

- **In omp:** the `computer` helpers in the eval tool control the desktop: list windows and
  displays, take screenshots, send keyboard and pointer input, read and act through
  accessibility trees, read and write the clipboard. Off by default (`computer.enabled`).
  `/computer`, `/computer on` and `/computer off` switch it for one session. Approval follows
  `tools.approvalMode`, or `tools.approval.computer: allow | prompt | deny`. A physical Esc
  stops takeover input. `computer.takeover` decides when omp may take the foreground.
- **In ompi today:** only the tool's name, in the list of tools that plan mode holds back
  (`overlays.rs`). No switch, no settings, no indication that omp is driving the computer.
- **Missing:**
  - a per-session switch and the settings (`enabled`, `display`, `takeover`, size caps);
  - approval cards that say what a computer call will do;
  - screenshots shown in the transcript;
  - a visible "omp is controlling this computer" state with a stop control;
  - guidance for the macOS permissions omp needs (Accessibility, Screen Recording: assumed,
    not checked).
- **Not checked:** whether `/computer` runs over RPC; what a computer call and its
  screenshots look like in the frames ompi receives; whether today's approval card already
  covers it.

## 3. Hub

- **In omp:** Agent Hub is the terminal view for the session's subagents: a live roster with
  status (running, idle, parked, aborted), parent, model, current task, cost, time, requests,
  tool calls and tokens; a flat list or a parent/child tree; a filter; an inspector (current
  tool, context use, lineage, output and patch paths, worktree branch); transcript access;
  steer, revive and kill. It also finds parked subagents of a resumed session and lists
  advisor transcripts read-only.
- **In ompi today:** agents show in the transcript (`AgentsBlock`), each opens as a thread
  (`AgentThread`), a bar above the composer says how many are running, and ompi can steer and
  cancel one (`steer_subagent`, `cancel_subagent`, `get_subagents`). `/hub` and `/agents`
  answer "TUI only".
- **Missing (to confirm against what the agent views already show):** one roster for the whole
  session with usage per agent and totals, the tree and filter, the inspector's details,
  reviving a parked agent, parked agents after a resume, advisor transcripts.

## 4. Collab

- **In omp:** `/collab` shares the running session live. Guests join from another omp
  (`omp join <link>`, `/join <link>`) or a web browser (`my.omp.sh/#…`), see the same session,
  and with control access can prompt and interrupt; the host runs the agent and the tools.
  `/collab view` shares read-only; `/collab status`, `stop` and `list`; `/leave`. A relay
  carries it (`collab.relayUrl`); `collab.autoStart: view | control` shares every interactive
  session as it starts. Rooms follow the session: `/new`, `/resume` and `/fork` end the room.
- **In ompi today:** nothing. `/collab`, `/join` and `/leave` answer "TUI only".
- **Missing:** hosting from ompi (start, stop, view-only or control, the link and its QR code,
  who is in the room), a guest's prompts shown as theirs, joining someone else's session as a
  guest.
- **Not checked, and it decides the whole design:** whether collab works at all in the RPC
  mode ompi runs omp in, or only in the terminal UI. `collab.autoStart` through ompi's config
  overlay is one route to try.

## 5. Sessions

The user's word was "session", without detail. ompi already lists, opens, resumes, starts,
forks, renames and deletes sessions, walks the tree, rewinds, and pages long histories. What
omp has around sessions that ompi doesn't, as candidates:

- `/export` (the session as one HTML file) and `/share` (an encrypted link);
- `/dump` (the transcript to the clipboard);
- importing a Claude Code or Codex session (`--from-claude`, `--from-codex`, `/resume @claude`);
- `--restore`: resuming and carrying on with the interrupted turn and its subagents;
- `/fresh` and `/clear` (reset the conversation, keep the session);
- `/session info`;
- searching sessions (the palette's "Open session…" lists 300; no full-text search).

**Open:** which of these "session" meant, or something else (the terminal UI's session
picker, moving sessions between projects, archiving).

## Also answering "TUI only" today

Not on the user's list; recorded so they aren't forgotten (`TUI_ONLY` in
`app/utils/omp/slash.ts`): `/btw`, `/cleanse`, `/copy`, `/debug`, `/extensions`, `/git`,
`/goal`, `/guided-goal`, `/live`, `/login`, `/logout`, `/loop`, `/omfg`, `/open`, `/pause`,
`/plan-review`, `/providers`, `/record`, `/restart`, `/setup`, `/skills`, `/status`, `/tan`,
`/vibe`.
