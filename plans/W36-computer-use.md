# W36 — Computer use: a switch, cards in words, and omp seen at the controls — plan

Written 12 December 2026. Status: built (§6); decisions agreed the same day as proposed (§4).
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space".
Asked for by the user on 12 December, choosing it as the next item from the backlog
(`sidenotes/missing-features.md` §2, "Computer use").

## 1. What it is for

omp can work the desktop: list windows, take screenshots, click, type and press keys, read and
act through the accessibility tree, read and write the clipboard. It is off by default, and in
ompi there is no way to turn it on short of typing `/computer`, nothing says when omp is moving
the user's pointer or typing into their apps, and its approval cards show raw arguments. When
W36 is done, computer use is a switch on the session, its cards say in words what omp will do in
which app, a line by the composer says while omp is at the controls with a Stop beside it, and
Settings says whether ompi has the macOS permissions it needs and opens the pane that grants
them.

## 2. What there is

### 2.1 In ompi

- The tool's name appears only in the list of tools plan mode holds back (`overlays.rs`,
  `PLAN_GATED_TOOLS`).
- `/computer`, `/computer on` and `/computer off` are offered over RPC, so typing them sends
  them; nothing in the interface does.
- Approval cards title a known tool in words (`requests.ts`, `ASKS`: "Run this code?", "Use the
  browser?"); any other shows its name and its arguments as JSON.
- Pictures that tools return show in the conversation (W4), screenshots of the browser among
  them.
- The live line by the composer shows work in progress (W12): to-dos, jobs, agents, files.

### 2.2 In omp (docs and source read at 19.5.1, 12 December 2026; not run)

- **Where it lives.** Computer use is Eval's `computer` prelude (`tools/computer.ts`,
  `docs/computer-use.md`): a script calls `computer.window(…).click(…)`, and each helper call
  goes to the session as a `computer` tool call. Off unless `computer.enabled`; `/computer`
  turns it on or off for the session without writing config.
- **Approval.** Each call is `read` (window listing, screenshots, accessibility reads, clipboard
  reads, `computer.run` declared `read_only`) or `exec` (input, `raise`, `setValue`, `press`,
  `click`, clipboard writes, everything else). `tools.approvalMode: write` runs reads and asks
  for the rest; `tools.approval.computer: allow | prompt | deny` overrides that for every call.
- **Taking the foreground.** Input goes to a window in the background where it can, without
  moving the pointer or bringing the app forward. `computer.takeover` decides what happens when
  it can't: `fallback` (default) does that one call in front and hands focus back, `refuse`
  never takes over, `foreground` and `always` are omp's to decide. A physical Esc stops
  takeover input. `computer.control.acquire({ reason })` asks the person for the controls,
  through the host's UI; in RPC that is a confirmation dialog; `tools.approval["computer.control"]`
  can answer it instead.
- **The user stepping in.** On macOS omp watches for the user's keys and clicks in an app it
  works in, stops typing at the user's first key there, and fails a call with `UserIntervened`.
- **Settings:** `computer.enabled` (off), `computer.display` (`active`, `all` or an ID),
  `computer.maxWidth` and `computer.maxHeight` (3840 by 2400), `computer.takeover`.
- **Permissions.** macOS charges Screen Recording and Accessibility to the app that launched
  omp: for ompi's sessions that is ompi, which must be granted both and started again.
  `computer.capabilities()` reports capture, input and accessibility state.
- **Platforms.** macOS, Windows, Linux (X11, Wayland with limits).

## 3. Design

By the rule, each thing on its level:

| What | Level | Where |
|---|---|---|
| A computer call omp wants to make that changes something | Needs the user | The approval card, in words: what, in which app |
| omp asking for the controls (`control.acquire`) | Needs the user | A request card: why, Allow or Deny |
| omp working the desktop now | Live | One line by the composer while a computer call runs or omp holds the controls, with Stop |
| Whether computer use is on for this session | Reference | The session's controls by the composer, as the mode and model are |
| What omp saw | Reference | Its screenshots, in the conversation under the call, folded with the work |
| Permissions and settings | Reference | Settings › Computer use |

Drawn in [mockups/W36-computer-use.svg](mockups/W36-computer-use.svg).

### 3.1 The switch

- The composer's session controls get **Computer use**, a toggle that sends `/computer on` or
  `/computer off` and shows what omp reports. It holds for the session only, as omp's command
  does; Settings has the default for new sessions (`computer.enabled`).
- Turning it on when ompi lacks a permission says which, with the button that opens it (§3.5),
  and leaves it on: inspection still works without input.
- Mentioning it in a prompt (`@computer`) turns it on too, as in omp.

### 3.2 The cards

- A `computer` call that needs approval is titled by what it does, in words: "Click in Notes at
  320, 180", "Type “Format Document” into Code", "Press ⌘⇧P in Code", "Choose File › Export… in
  Preview", "Put text on the clipboard", "Run a script on the desktop". The window's app names
  the target; a script (`computer.run`) shows its code, as Eval's card does.
- Allow, Allow for this session, Deny, as for any tool (W11).
- `control.acquire` shows as a request card: "omp wants to take the keyboard and mouse: <its
  reason>", Allow or Deny, with a line that Esc on the keyboard takes them back.

### 3.3 omp at the controls

- While a computer call that sends input runs, or omp holds the controls, the live line says
  "omp is using the computer · <app>", the app it acts in, with **Stop**, which stops the turn
  (omp's interrupt: it releases held keys and buttons and the controls).
- It goes when the call ends. Reads (screenshots, listing windows) don't bring it: nothing of the
  user's moves.

### 3.4 Screenshots

omp's screenshots are pictures the tool returns: they show under the call and fold with the
work, as the browser's do (W4). A screenshot taken behind the lock screen says so, from omp's
note.

### 3.5 Settings › Computer use

- **Computer use in new sessions** (`computer.enabled`, off).
- **Taking over** (`computer.takeover`): "When it must, briefly" (`fallback`), "Never"
  (`refuse`), with omp's own words for `foreground` and `always` under More.
- **Screen** (`computer.display`): the active one, all of them, or one by name.
- **Permissions (macOS):** Screen Recording and Accessibility, each with whether ompi has it and
  **Open System Settings**; a line that ompi must be quit and opened again after granting. On
  Windows and Linux the section says what the platform needs instead.
- They are omp's own keys, so its terminal and ompi agree.

## 4. Decisions (agreed 12 December 2026, as proposed)

| # | Question | Agreed |
|---|---|---|
| W36.D1 | Where the switch lives | In the session's controls by the composer, for this session (omp's `/computer`), with the default for new sessions in Settings. The other way: only the setting, for every session |
| W36.D2 | Asking under Full access | Computer use follows the access level, as omp's other tools do: Full access asks nothing, the others ask before input and run reads. The other way: computer calls always ask, even under Full access (`tools.approval.computer: prompt` in the run overlay, which also asks before each screenshot: omp has one key for every call) |
| W36.D3 | What a card says | The call in words with its app (§3.2), the arguments under Details. The other way: also the latest screenshot of that window on the card, so the user sees where the click lands |
| W36.D4 | omp at the controls | The live line with Stop, only while an input call runs or the controls are held (§3.3). The other way: also a mark in the window's title bar and the menu bar while computer use is on at all |
| W36.D5 | Taking over by default | omp's default, `fallback`: when a window takes no background input, omp brings it forward for that one call and gives focus back. The other way: `refuse` for ompi's sessions, so omp never moves the pointer or takes the keyboard unless the user changes it |
| W36.D6 | Permissions | ompi checks Screen Recording and Accessibility itself (the system calls that say whether the app has them) and opens the pane; it never asks the system to show its own prompt unasked. The other way: ask omp (`computer.capabilities()`), which needs computer use on in a running session |

The permissions hold only if macOS knows ompi from one build to the next: the released app is
only linker-signed, so macOS asks again for what the user already allowed (the user, 12
December, with D6: "I always get popups to allow the application access my files, even though I
have allowed it multiple times before"). W37 fixes that first; W36's Screen Recording and
Accessibility depend on it.

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W36.0 | The probe, on macOS with Claude Haiku through the bridge's harness (`test/omp-rpc.ts`), computer use on: (a) what a computer call looks like in the frames: its approval request, its arguments, its status events, its pictures; (b) `control.acquire` over RPC: the dialog's method and words; (c) `/computer on` and `off` over RPC and what omp answers; (d) whether omp started by the dev app can capture and send input with ompi granted the permissions, and with them missing what it reports; (e) Esc and `UserIntervened` as seen in the frames | §6 says what holds; the plan changes where it doesn't |
| W36.1 | Settings › Computer use: omp's keys, the permission checks and panes | Tests for the permission states' words; in the dev app, a permission missing and granted |
| W36.2 | The switch in the session's controls; `@computer` | In the harness: on and off, and omp's answer |
| W36.3 | The cards in words, the control request | Tests for what each call becomes in words; in the dev app, an approval for a click |
| W36.4 | The live line with Stop | In the dev app: a turn that types into TextEdit, watched and stopped |
| W36.5 | README, the backlog | The full checks; a walk in the built app |

**Not in W36:** a picture of the desktop live in ompi; recording omp's desktop session; computer
use for subagents (omp gives them none of the user's desktop); Wayland's portal prompts.

## 6. Findings

W36.0 run on 12 December 2026 with omp 19.5.1 and Claude Haiku 5.5, through the bridge in RPC mode
(a throwaway script on `test/omp-rpc.ts`'s pattern), `tools.approvalMode: write`. Read only on
the desktop: every input call was denied.

- **`/computer on` and `off`** answer as `command_output`: "Computer use enabled for this
  session." and "…disabled…". The bridge's `hello` reads the session's `computer.enabled`
  (`config/registry` `lookup`), override included, for the switch at start.
- **Reads don't ask** under `write`: `windows()`, `window(…)`, `focusedWindow()`, a screenshot.
  The screenshot came back as an image in the eval result, as the browser's do.
- **A call that changes something asks** with a `select` titled `Allow tool: computer`, then
  `Arguments:` and the call as JSON, `{ "chain": [{ "method": "window", "args": ["24209"] },
  { "method": "click", "args": [640, 401] }], "action": "call" }`; options `Approve` and `Deny`
  only. A window is named by id; its app is in what omp listed or printed earlier
  (`{'id': '80', …, 'app': 'Alcove'}`, `<computer.Window id='24209' app='Tern'>`), which is where
  the card reads it.
- **`control.acquire`** asks twice: first as a computer call, then with a `confirm` titled
  "Allow foreground computer control?" whose message is the reason and omp's line about the host
  interrupt. Declined, the script got `{ active: false, reason: "denied" }`.
- **Status events.** Each computer call adds `{ op: "computer", detail:
  "desktop.window(\"24209\").screenshot({…})" }` to the eval cell's `statusEvents` while it runs,
  or `error` when refused: the live line reads the newest one.
- **Not built:** `@computer` in a prompt. omp switches computer use on from the
  `help://eval/computer` its terminal's mention inserts; in ompi `@` lists files, and the switch
  does the same job.

Seen in the harness: the switch turns computer use on and off, its answer doesn't show as text,
Settings › Computer use and its search words. Not yet seen: the cards and the live line with a
real input call, the permission rows and System Settings' panes in the app (the harness has no
permissions to read), Stop during input.
