# W67 — Collab: joining a live session — plan

Written 19 December 2026. Status: built 19 December; the decisions in §4 agreed as proposed.
Direction: interface first, commands second (`AGENTS.md`). From the [catalog, §4](../sidenotes/missing-features.md#4-collab).

## 1. What it is for

Someone sends me a live session. I can join it without typing a command. If I already have a
session sharing from omp on this machine, I can find it and invite someone to watch or help.

**The probe rules out sharing the current ompi tab with omp 19.8.4.** Only the interactive
terminal hosted a room (§6). W67 keeps the host in omp and opens the guest in the browser.
Neither changes the conversation open in ompi. Hosting this tab needs the support in §3.5.

## 2. What there is

| Where | What works | Limit |
|---|---|---|
| Session menu › Share a link… (W50, `useSessionTools.ts`) | Uploads a copy of the conversation | Not live. Its secret filtering is not a promise about Collab |
| ompi's `omp --mode rpc-ui` with the bridge | `/share` and `/ompi` | No Collab commands, host, guest or room events in the probe. The auto-start overlay didn't host |
| `omp collab list --json` | Lists published hosts under the same omp configuration root, across projects, without links | Not a list of ompi tabs or remote rooms. No participant names, no Start or Stop |
| `omp collab link <instanceId> --view --json` | One browser invite for one room. Without `--view` it asks for **control** | The room can change between the visible list and the click |
| omp's web guest | The host runs the model and tools. A browser invite opens the live conversation | The browser, not ompi, knows if the guest joined or left |

## 3. Design

### 3.1 One place, available without a project

**Collab…** on Home and in the palette opens one dialog. Nothing permanently added to the
header, sidebar or composer. The session's **Share a link…** becomes **Share a snapshot…**
with the same confirmation and action as today. Don't put another room's invite on this tab's
menu. In Collab, say “To share this conversation as a copy, use Share a snapshot. This version
of omp can only host live sessions from its terminal.” Only refer to a copy when one is available.

### 3.2 Join in browser

- A masked field for a **browser invite** and **Open in browser**. No clipboard read on open,
  automatic navigation, preview request or model call. Show the destination origin before opening.
- Accept an absolute HTTPS browser link with a Collab invite in the fragment, no credentials or
  query. Plain HTTP only for loopback development. Check the form locally, not the room's validity.
  A terminal code or direct relay address gets “Ask for the browser link.” Never guess a web host
  or move a secret into a path or query. Do not treat arbitrary web URLs as invites.
- A custom web client can read the invite. Show its actual origin and require explicit confirmation
  before handing it the secret. Use the system browser, not an embedded privileged webview.
  Clear the field on handoff or dismissal. Browser history may retain the URL.
- “Open” means the browser accepted the URL. No fictitious Connected state or Leave button.
  Leave in the browser; the current ompi tab, its draft and its process stay put.

### 3.3 Rooms on this computer

- Read on open and Refresh, not on a timer. Use the configured omp and its environment, not a
  shell or a session prompt. Show the session name and folder, access, **guests** (participants
  less the host), and reconnecting when applicable. A missing CLI feature leaves Join available;
  distinguish unsupported, failed with Retry, and “No sessions are sharing on this computer.”
- **Copy view link** is the ordinary action. Explain first: anyone with the link can see the
  earlier conversation, live messages, tool output and subagent work. This is not a redacted copy.
- Only a control host offers **Copy control link…**. Confirm each time, naming the room:
  “Anyone with this link can also send prompts, interrupt work, control agents and answer prompts
  for permission on the host. Share only with someone you trust.” Cancel fetches nothing.
  Both links go to the clipboard only on that action. Stopping sharing belongs to the host.
- A narrow Rust call lists metadata; another takes the chosen instance ID, generation and explicit
  access. No PID or folder matching. Check the CLI reply's version, instance, generation, access
  and browser URL **before** copying. The CLI lists again internally; it doesn't know which
  generation the user saw. On a mismatch, closed room or lost access, discard the result, refresh
  and require a new choice. Never retry with stronger access. Don't copy after cancellation.
- Keep URL-bearing output out of logs, diagnostics, toasts, session files, saved tabs and model
  context. Parse bounded JSON, treat host labels as untrusted text and report errors without
  echoing command output. No links fetched while listing, no raw registry files read by ompi.

### 3.4 Commands and what earns space

`/join` opens Join; `/join <browser invite>` fills it but never opens the browser on its own.
`/collab list` opens Rooms. `/collab`, `view`, `status`, `stop` and `/leave` explain which app
owns the action; don't silently act on a local room with a similar title. Keep these commands
local even if an extension advertises the same name. A reserved command with attachments, in an
agent message or scheduled for later is refused locally, keeping the draft. Check before those
send paths, including expanded pastes and follow-ups, not just in `routeSlash` (§6).

| What | Level | Where |
|---|---|---|
| Granting control, a changed room, a failed handoff | Needs the user | At the action in the dialog; a refused composer action beside the draft, without the invite |
| Room list, access, count, copy and join | Reference | Collab, only while open |
| A room hosted or watched elsewhere | No live item in ompi | Its state belongs to the terminal or browser, not the open conversation |

### 3.5 What would unlock sharing this tab

Re-probe a newer omp before offering **Share live…**. Require a way to start view-only, request
control deliberately, read current state and participants, get an access-specific link, stop and
observe disconnection **on the running RPC session**. Prove guest attribution and who can answer
approvals. A command name alone is not enough.

Then: view-only first, a separate confirmation for control, link and QR on request, guest names
on their messages, approvals and failures in the conversation. “Sharing · 2 guests” with Stop
on the live line, including a visible sharing state at zero guests. Keep the host out of idle
shutdown, recover state on webview reattach, end access on close or session replacement, and prove
an old link cannot follow a fork or resume. Native guest tabs need a guest API with enforced
read-only mode, replica isolation, Leave and disconnect events. No second writer on a session
file, terminal automation, private protocol implementation or automatic sharing of every session.

## 4. Decisions (agreed as proposed, 19 December)

| # | Question | Agreed | Other way |
|---|---|---|---|
| W67.D1 | What to build now | Join in the browser and invite from existing local hosts | Wait for omp to support sharing the current ompi tab over RPC |
| W67.D2 | Where | Home and palette; rename the existing action Share a snapshot… | Put both in the session menu, suggesting the list shares that session |
| W67.D3 | Which invites to open | Browser links only, destination shown; confirm custom origins | Only the default web client, excluding self-hosted clients |
| W67.D4 | Which invites to copy | View first; control only on explicit confirmation for a control host | View only, leaving control to the host terminal |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W67.0 | Probe RPC, bridge, auto-start, CLI and a terminal guest | Done, §6 |
| W67.1 | Local handling and Join; Home, palette, snapshot wording | Valid, malformed, custom and unsafe destinations. Cancel, failed opener, no project, attachments, agent, Send later, follow-up and a colliding command. No invite in RPC frames or history |
| W67.2 | Rooms, listing and access-specific copying | Empty, unsupported and failed list; same-name hosts; view/control, decline, reconnect, rotation between list and click, stopped host, clipboard failure. No URL in diagnostics |
| W67.3 | Walk the dialog with a real local host and browser guest; update README, catalog and roadmap | Open the copied view link, verify read-only, join and leave; confirm and try control on a disposable host; stop, refresh, check the original tab and draft. Check native browser handoff and clipboard separately |

**Not in W67:** §3.5, QR codes for other processes, changing global auto-start,
starting a new terminal session in place of the user's conversation, or operating a relay.

## 6. W67.0 — 19 December 2026

Installed omp 19.8.4 on macOS, empty working directory, disposable home, agent and session storage,
no provider credentials. A WebSocket relay on `127.0.0.1` only. No real session shared or invite
printed. The probe used `test/omp-rpc.ts` with `-e` loading ompi's bridge, plus a temporary
extension to inspect the API. `omp config get` verified the overlay's relay and auto-start mode.

| Probe | Observed |
|---|---|
| `rpc-ui`, `collab.autoStart` set to `view`, then `control` | Bridge `hello` succeeded. Of 62 advertised commands, `share` and `ompi` were present; `collab`, `join`, `leave` absent, including aliases. No relay connection, host row or Collab event in either run |
| RPC requests `collab_status`, `collab`, `join`, `leave` | All four returned Unknown command |
| Raw RPC `prompt` with `/collab status`, `/join` or `/leave`, **without a link** | Each was accepted and emitted `agent_start`, `turn_start` and message events. This is a model turn, not a safe feature probe for an invite |
| Extension API, command context, bridge's main session | No Collab controller found. The SDK exposed `CollabReplicaTurnError`; the session had `isCollabReplica` and `setCollabReplica`, not host or join operations |
| Terminal, same view overlay | Connected as host. Registry showed view, generation 1. View link matched the instance and generation. Control request exited 1. After exit, no host |
| `rpc-ui` without `--offline` alongside an interactive control host, same overlay | Only the terminal PID registered. Distinct view and control links for the same generation. After the terminal closed the registry was empty with RPC still running |
| `omp join` with a disposable view link | Without a terminal, exit 1: requires an interactive terminal. In a PTY, first-run setup intervened. With the setup wizard disabled in the scratch config, the guest connected; participants went 1 → 2 → 1 when it exited |

**From code:** [`InteractiveMode`](https://github.com/can1357/oh-my-pi/blob/v19.8.4/packages/coding-agent/src/modes/interactive-mode.ts)
owns the [controller](https://github.com/can1357/oh-my-pi/blob/v19.8.4/packages/coding-agent/src/collab/controller.ts).
The [commands](https://github.com/can1357/oh-my-pi/blob/v19.8.4/packages/coding-agent/src/slash-commands/builtin-collaboration.ts)
use the terminal context; the [RPC wire](https://github.com/can1357/oh-my-pi/blob/v19.8.4/packages/coding-agent/src/modes/rpc/wire/commands.ts)
has no Collab operations. The [registry](https://github.com/can1357/oh-my-pi/blob/v19.8.4/packages/coding-agent/src/collab/registry.ts)
counts the host and resolves a link against a fresh listing. [Guest permissions and browser links](https://github.com/can1357/oh-my-pi/blob/v19.8.4/docs/collab.md).
Before W67, `app/utils/omp/slash.ts` sent attachments before its terminal-only check;
`Composer.vue` handled agent messages before routing and scheduled separately.

**W67.3, after the build** (ompi's e2e host in Chromium, a disposable omp 19.8.4 terminal host,
the matching upstream web guest and a loopback relay):

- Home without a project and the palette both opened Collab. Opening from a conversation
  left its draft intact. The browser invite field was masked and named the custom origin before
  confirmation. A malformed link couldn't be opened.
- The copied view link opened a live read-only guest. Two guests showed as two, not three;
  after closing both, Refresh showed zero. Declining control kept the clipboard unchanged.
  On confirmation the control link opened a writable guest and its prompt started a host turn.
- Clipboard denial showed a generic error. Copying from a stopped room refreshed to the empty
  list without changing the clipboard.
- `/join` with a synthetic invite via Follow up filled the field without the invite appearing in
  outgoing WebSocket frames, prompt history or saved app data. Attaching a file and Send later
  both refused the command and kept the draft. `/collab list`, `status`, `stop` and `/leave`
  stayed local.
- Not tried: the native window's clipboard and browser handoff, Windows, the public relay, a
  guest answering approvals or interrupting, or other omp versions. Rotation was tested with
  mismatched generations, not a live session switch.
