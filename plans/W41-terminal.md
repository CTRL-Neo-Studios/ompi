# W41 — A terminal in ompi — plan

Written 12 December 2026. Status: built 12 December on macOS (W41.0–W41.4); W41.5, Windows, waits for the user's PC. Decisions agreed, D4 changed to a sidebar view.
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space".
Asked for by the user on 12 December: "I find myself switching to a terminal app rather than
staying in omp, because I needed to run some terminal commands."

## 1. What it is for

Running a command of your own without leaving ompi: `git status`, `bun test`, a dev server, an
`ssh`, a `git rebase -i` that opens an editor. Today the user switches to a terminal app, in the
right folder, and back. When W41 is done, a terminal opens in the session's folder from ompi,
keeps running while the user works, and what it printed can go to omp.

## 2. What there is

### 2.1 In ompi

- Nothing to type a command into. `!ls` in the composer goes to the model as text.
- Command output shows only as omp's own shell calls (`ToolCard.vue`, ANSI colours by
  `utils/ansi.ts` and `OmpPre.vue`): read-only, not interactive.
- No terminal emulator among the dependencies (CodeMirror is the editor; no `xterm`), and no PTY
  in the Rust side (`tokio::process` only).
- The backlog has the related row "Commands that need typing" (`sidenotes/missing-features.md`
  §7): omp's interactive commands open a Console in the terminal UI; ompi has nothing.

### 2.2 In omp (source read at 19.5.1, 12 December 2026; not run)

- **`!cmd` and `!!cmd`** in its composer run a shell command; RPC has the same as
  `{ type: "bash", command, excludeFromContext? }`: the output goes into the conversation, and
  into the model's context unless excluded. Not interactive (no input, no full-screen programs).
- **A PTY** in its natives: `PtySession` (`start`, `write`, `resize`, `kill`, output chunks),
  which ompi's bridge could drive, as it already drives the natives' file search. The PTY lives
  in the session's omp process and ends with it.
- No terminal emulator: omp renders into the terminal it runs in.

## 3. Design

By the rule, each thing on its level:

| What | Level | Where |
|---|---|---|
| The terminal itself | Reference | Hidden until asked for: a Terminal view in the sidebar (W41.D4), opened with ⌃\` (the usual key), the view menu, the palette or a button by the composer |
| A command still running with the view closed (a dev server) | Live | One quiet line by the composer: "Terminal · bun run dev", opening the view |
| A command waiting for input with the view closed | Needs the user | The live line turns to "Terminal waits for input" |

Drawn in [mockups/W41-terminal.svg](mockups/W41-terminal.svg) (drawn as a panel under the
conversation before D4; the view holds the same, in the sidebar).

### 3.1 The Terminal view

- A view of the sidebar, beside Session, Agents, Git…, the sidebar's width kept as the user
  drags it (wider terminals need it wider). ⌃\` opens the sidebar on it, and again closes it;
  keys typed in it go to the terminal, Esc included.
- It opens in the session's folder (its worktree when it works in one) with the user's login
  shell (`$SHELL -l`; PowerShell on Windows), with ompi's palette as its colours and the code
  font.
- Several terminals as tabs in the view's head: "+", close, rename by double click.
- A terminal belongs to its session: switching sessions shows the other session's terminals;
  closing the session's tab ends its terminals after asking if one still runs a command.

### 3.2 Between the terminal and omp

- **Send to omp:** selected text, or the last command with its output, goes into the composer
  as a quoted block (right-click and a button in the view's head), for the user to add to.
- **`!cmd` in the composer** runs the command through omp's `bash` (output in the
  conversation, and in the model's context); `!!cmd` keeps it out of the context. The same as in
  omp's terminal, for a one-off command without opening the view.
- omp doesn't read the terminal on its own.

## 4. Decisions (agreed with the user, 12 December)

| # | Question | Agreed |
|---|---|---|
| W41.D1 | What to build | Both: a real terminal (interactive: prompts, editors, `ssh`, dev servers) and `!cmd` in the composer. The other ways: `!cmd` only (small, no new dependency, not interactive); the terminal only |
| W41.D2 | The terminal emulator | `xterm.js` (`@xterm/xterm`, with its fit add-on): the one VS Code and most web terminals use. A **new dependency**, against the rule of none so far, because writing a terminal emulator is not small. The other way: none, and `!cmd` only |
| W41.D3 | Where the PTY runs | In ompi's Rust side with `portable-pty` (from WezTerm; also a new dependency): the terminal lives as long as ompi, not omp's process, and works before a session starts. The other way: omp's `PtySession` through the bridge (no new crate), ending whenever the session's omp restarts |
| W41.D4 | Where it shows | **Changed by the user:** a view in the sidebar (§3.1). Proposed was a panel under the conversation; the other way, a main tab of its own |
| W41.D5 | Terminals and sessions | Each session has its own terminals, in its folder; they keep running when the user switches sessions, and end when ompi quits (none restored). The other way: terminals per project, shared by its sessions |
| W41.D6 | Terminal to omp | Send to omp (selection, or the last command and its output) into the composer; omp never reads it on its own. The other way: nothing crosses |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W41.0 | Probe: `portable-pty` in Tauri on macOS (login shell, resize, the shell's exit, a child left running when ompi quits); `xterm.js` in the web view (input, IME, copy and paste, ⌃C, a full-screen program) | §6 says what holds |
| W41.1 | `!cmd` and `!!cmd` in the composer through RPC `bash` | Tests for the routing; seen in the harness |
| W41.2 | The PTY in Rust: open, write, resize, close, output as events | Rust tests; a shell started and ended |
| W41.3 | The Terminal view: xterm.js, tabs, ⌃\`, palette, per session | Seen in the harness and the dev app |
| W41.4 | The live line (running, waiting for input), Send to omp, closing with a command still running | The full checks; a walk in the built app |
| W41.5 | Windows (ConPTY, PowerShell) | On the user's PC |

**Not in W41:** split panes; restoring terminals after ompi restarts; a terminal on another
machine (SSH hosts beyond typing `ssh`); omp reading or typing into the user's terminal.

## 6. Findings

Probed and built 12 December (Rust tests and the harness, on macOS).

- **portable-pty 0.9** opens a login shell (`new_default_prog` runs `$SHELL` with argv0 `-zsh`),
  takes writes and resizes, and ends its reads with EIO once the shell exits. Its
  `process_group_leader()` gives the foreground process: the shell's own pid while it waits,
  the command's while one runs; `ps -o comm=` names it. A Rust test runs `echo`, sees `sleep` in
  front, and the shell's exit code.
- **Tauri channels** carry the bytes as `InvokeResponseBody::Raw`, an `ArrayBuffer` in the page;
  xterm.js decodes UTF-8 itself. The harness carries them as base64 (`e2e.rs`, `e2e/ipc.ts`).
- **xterm.js 6** with the fit add-on draws the shell in the sidebar, with the palette's text
  colour over the view's own background. An xterm keeps its element when the view hides, so a
  terminal survives switching views and sessions.
- **Waiting for input** is a guess: a command in front whose output stopped with the cursor
  after text on its line ("Continue? [y/N] ") for 1.5 s. The last byte isn't enough: zsh sends
  escapes after a newline. A shell builtin that reads (`read`) runs in the shell itself, so
  nothing shows as running or waiting for it.
- **omp's `bash`** (RPC) answers with the output and saves a `bashExecution` message
  (`command`, `output`, `exitCode`, `excludeFromContext`); omp strips the colours. ompi shows it as
  a row and reloads the entries after it; Esc sends `abort_bash`.
- **Seen in the harness:** ⌃\` opens and closes the view; `echo`, `pwd`, `ls` in the session's
  folder; "Terminal · sleep" and "Terminal waits for input" on the live line with the view
  closed, and a click opening it; Send to omp with the last command; `!cmd` with exit 3 and
  `!!cmd` as rows; closing the session with `sleep 60` running asks first, Cancel keeps it.
- **Not yet:** the native app (the terminal's look, IME, copy and paste with the system
  clipboard), Windows (W41.5: ConPTY, PowerShell, no foreground process to ask).
