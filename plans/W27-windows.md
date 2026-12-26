# W27 — A Windows compatibility pass — plan

Written 10 December 2026. Status: done, 11 December 2026, as the user called it (§6.5–6.8): W27.1
on macOS and CI, W27.2–W27.4 on the user's Windows PC, checked on macOS after (§6.8). The walk of
§6.7's last paragraph wasn't made; it is in the backlog (§11). Decisions agreed as proposed,
10 December 2026 (§4); D4 kept, as §6.3 says.
Direction: interface first, commands second (`AGENTS.md`).
The user's words: "Windows Compatibility pass".

## 1. What it is for

ompi was written and run on macOS only. The release workflow has built a Windows installer since
it was added (0.1.0-alpha.2, 10 December 2026: `build (windows-x86_64)` succeeded and was
published), so a Windows user can install ompi today. Nobody has run it there.

When W27 is done, ompi on Windows 10 and 11 does what it does on macOS: it finds omp, sessions
start and work, paths read right, the window and the keys are Windows' own, and the tests that
keep it so run on Windows in CI. macOS does not change.

## 2. What there is

Everything in this section is read from code on macOS on 10 December 2026. None of it has been
seen on Windows; §2.9 lists what reading can't answer.

### 2.1 What already holds

- It compiles and bundles for Windows (the release run above). `main.rs` hides the console in
  release builds.
- The config and the Rust host already carry the Windows forms of the app's addresses:
  `http://ipc.localhost`, `http://asset.localhost`, `http://artifact.localhost` in the CSP, and
  `page_url` / `page_token` / `is_app_url` in `lib.rs`.
- A session is stopped by closing omp's input, which is the same everywhere. Frames are read with
  either line ending.
- Every shortcut in `app/utils/shortcuts.ts` is declared with `meta`, which Nuxt UI binds to Ctrl
  and shows as Ctrl off macOS.
- Fonts are bundled (Geist); nothing names a macOS font.
- Tauri's path resolver returns plain `C:\…` paths (it strips `\\?\`), so the bridge's path reaches
  omp in the usual form.
- omp supports Windows itself: `irm https://omp.sh/install.ps1 | iex` installs
  `%LOCALAPPDATA%\omp\omp.exe` and adds it to the user's PATH.

### 2.2 What stops it before a session starts

| What | Where | Why |
|---|---|---|
| The window's minimize, maximize and close buttons can't be clicked | `app/assets/css/main.css:415` | On Windows `tauri-plugin-decorum` removes the native title bar and draws its own buttons inside `div[data-tauri-decorum-tb]`. The app sets `pointer-events: none` on that element (on macOS it only lies over the page's top), and the buttons inherit it. Alt+F4 still closes |
| omp is never found | `src-tauri/src/omp.rs:166-183` | The environment comes from a login shell (`$SHELL -l -i -c 'env -0'`, `/bin/zsh` if unset). Windows has neither; the fallback is the process environment |
| | `omp.rs:186`, `:101` | PATH folders are searched for a file named `omp`. On Windows it is `omp.exe`, or `omp.cmd` from npm |
| | `omp.rs:152` | The fallback environment holds the name as Windows spells it, `Path`; the lookup asks for `PATH` |
| | `omp.rs:94`, `:100` | The usual install places are POSIX ones, under `HOME`, which Windows doesn't set |

With no omp, the sidebar says "omp not found on PATH. Install it from https://omp.sh, or set
OMPI_OMP_PATH." and no session can start. Settings › About › "omp to run" lists nothing to pick.

### 2.3 Paths

omp and Tauri hand ompi Windows paths (`C:\Users\x\proj`); git usually writes `C:/…`. ompi's own
code assumes `/` in three layers.

**The page**, in 19 files. By what breaks:

| What | Where |
|---|---|
| A project's name, a session's title and a file chip's label are the whole path | `useWorkspaces.ts:138`, `SessionHeader.vue:179`, `NewSessionStart.vue:16`, `useActions.ts:95`, `MentionChip.vue:11`, `Composer.vue:103,398`, `SessionTab.vue:201`, `inventory.ts:58`, `ToolCard.vue:71,101`, `requests.ts:98` |
| The home folder is never shortened to `~` | `utils/sessions.ts:130` (finds the home folder by `/Users/…` or `/home/…` in omp's data folder), `LoadedPanel.vue:71` |
| "Is this path absolute" is "does it start with `/`", so `C:\…` gets the folder glued in front or loses its button | `MentionChip.vue:13`, `ReviewBlock.vue:35`, `LoadedPanel.vue:212` |
| "Is this file inside that folder" is a prefix test with `/` | `Composer.vue:69,77,114` (files changed here, dropped and attached files), `ChangedFiles.vue:27,36`, `GitPanel.vue:177,194,231`, `ReviewBlock.vue:37`, `mentions.ts:43-122` |
| A conversation without a project isn't told from a project | `useWorkspaces.ts:104` |
| omp's temp folders show as projects | `useWorkspaces.ts:143` (hides `/tmp`, `/var/folders` only) |
| One folder can become two projects | `useWorkspaces.ts:88-98,218`: a project's identity is its path's exact text, and Windows spells one folder many ways (`C:\Proj`, `c:\proj`, `C:/Proj`) |
| Paths built with `/` onto a Windows path | `artifacts.ts:26`, `useSession.ts:525`: Windows opens these; reveal and comparisons see a mixed spelling |

**The Rust host**, three places; the rest uses `Path` and is right:

- `artifacts.rs:282` matches a tool result's path by `/artifacts/<name>`: an artifact's versions made by `edit` are lost.
- `memory.rs:25` expands `~/` with `HOME`: the memory list is empty.
- `omp.rs:118-123` names where an omp came from by `/`-patterns; the label falls back to the folder.

**The bridge** (`src-tauri/resources/ompi-bridge.ts`), three places:

- `:381` expands `~` with `process.env.HOME`: the allowed-folders check resolves home paths wrong.
- `:952` tests "this session works in that worktree" with `/`: the guard against removing the
  session's own worktree doesn't fire.
- `:915-919` splits an `@` query at `/`.

**Permissions:** revealing a file is allowed under `$HOME/**` only
(`src-tauri/capabilities/default.json`). A project on `D:\` can't be revealed. (The same is true
of `/Volumes/…` on macOS today.)

### 2.4 Processes

- Each child process opens a console window for a moment in the built app: nothing sets
  `CREATE_NO_WINDOW`. Five places start one: `host.rs:162`, `omp.rs:167,204`, `commands.rs:368`,
  `ompcfg.rs:348`.
- A forced stop ends omp's own process only. If omp is npm's `omp.cmd`, that process is `cmd.exe`
  and omp itself lives on. (Closing omp's input, the ordinary stop, still reaches it.)
- Settings › MCP › the check of a server starts its command as written: `npx` is `npx.cmd` on
  Windows and isn't found (`ompcfg.rs:348`). It also runs in `HOME` (`:357`).

### 2.5 Files

- Config, MCP and artifact writes go to a temp file and are renamed over the old one
  (`overlays.rs:90`, `ompcfg.rs:218`, `artifacts.rs:332`). On Windows a rename fails while another
  process has the file open. So does deleting a session's file or a no-project folder a process
  still stands in (`sessions.rs` delete, `noproject.rs`).
- `market.rs:291` tells a linked plugin by `is_symlink`. On Windows a link is likely a junction,
  which isn't one.
- Nothing in the repo fixes line endings (no `.gitattributes`). A Windows checkout turns the test
  recordings into CRLF.
- The memory transcript and a heading in it are matched with a bare `\n` (`utils/omp/memory.ts:8`,
  `MemoryPanel.vue:139`); diffs are split on `\n` and keep a `\r` per line of a CRLF file
  (`utils/omp/git.ts:70,99`, `GitDiff.vue:126`).

### 2.6 The window and the keys

- Room is kept for the macOS traffic lights where Windows has none: a 36 px strip at the top of
  the sidebar (`AppSidebar.vue:228`) and 68 px left of the header when the sidebar is closed
  (`SessionHeader.vue:123`, `SessionTab.vue:496`).
- Nothing keeps room where Windows' buttons are. The header's right end (the details button, the
  token count) and the toasts (top right) lie under them.
- Five hints are written with `⌘` as text: `AppSidebar.vue:244,256,269,502`, and the composer's
  placeholder (`Composer.vue:287`).
- Three key handlers look at ⌘ only: `Composer.vue:180,198` (Enter in the file and command lists)
  and `QuestionsCard.vue:138` (⌘↵ in a text answer; Ctrl+Enter adds a line instead).
- Ctrl+W, Ctrl+T, Ctrl+Shift+T and Ctrl+Alt+arrows may be taken by WebView2 or by Windows before
  the page sees them. Not known.
- The page has no idea which system it is on: `@tauri-apps/plugin-os` is installed and permitted
  and never used.
- A crashed web view isn't reloaded: Tauri's hook is macOS-only ("Linux / Windows / Android:
  Unsupported", `tauri-2.13.0/src/app.rs:1997`). The heartbeat (W26.1) notices after 10 s and
  asks to reload, as for a frozen page.

### 2.7 Words

- "Reveal in Finder" / "Show in Finder", twelve times in seven files.
- "bun, Homebrew, npm" (Settings › About), "whichever macOS is using" (Appearance), "on this Mac"
  (Memory).
- The omp-missing message gives no way to install it on Windows.
- README: the log's place and the dev notes are macOS'.

### 2.8 Tests and tools

- CI runs on `macos-latest` only. It is red today for another reason: `Cargo.lock` still says
  ompi 0.1.0-alpha.1, `Cargo.toml` says alpha.2, and `cargo test --locked` refuses.
- `cargo test` doesn't compile on Windows: one symlink call isn't behind `cfg(unix)`
  (`made.rs:228`).
- The host tests start `test/fake-omp.ts` by its `#!` line, which Windows ignores; they pass on
  only `PATH`, `HOME`, `TMPDIR` (`host_tests.rs:54`). Other tests use `/bin/sh` and `/bin/cat`
  (`ompcfg.rs:671`, `omp.rs:249`).
- The e2e host reads `/dev/urandom` for its token (`e2e.rs:172`) and can't start on Windows.
- The perf harness is macOS' throughout (`ps`, signals, `osascript`, the `.app` path).
- This Mac can't check Windows code: `cargo check --target x86_64-pc-windows-msvc` stops at
  `ring`'s C sources, which need Windows' headers. The target itself is installed.

### 2.9 What reading can't answer

| Question | Why it matters |
|---|---|
| Which separator omp sends for a session's folder, a repository's root (`repoRoot`), a session file, `@` hits, paths in tool calls, and `~` in a memory file's path | §2.3's fixes must compare what really arrives |
| Whether omp's bundled binary loads the bridge from `C:\…` given with `-e` | Every session |
| Whether `omp plugin link` works without Developer Mode, and what kind of link it makes | Creator Mode's "Turn it on" (W24) |
| Whether renames and deletes really collide with omp holding a file | §2.5: fix only what is seen |
| Which chords WebView2 and Windows take | §2.6 |
| How the masks, the blur behind the composer and the scrollbars look and cost in WebView2 | Three masks are `-webkit-` only; scrollbars were styled for macOS' overlay ones |
| What the file watcher reports under a `\\?\` root | The session list keeping current |
| Notifications' app name, printing an artifact, drops at 125 % and 150 % scale | Each has a macOS-shaped assumption |
| What the installer shows: it isn't code-signed | The first thing a Windows user sees |

## 3. Design

### 3.1 Paths: kept as they come, read by one set of helpers

A path is never rewritten: omp, git and Windows each get back the spelling they gave. The page
reads paths through one file, `app/utils/paths.ts`, whose functions take `/` and `\` alike:
the last part, the folder, "is absolute" (`/…`, `C:\…`, `C:/…`, `\\server\…`), "inside this
folder" (answering the rest of the path), joining with the separator the base uses, "the same
folder" (separators alike, and letter case too when the path starts with a drive), and `~` for
the home folder, which comes from Tauri's `homeDir()` instead of a guess from omp's data folder.
The 19 files of §2.3 use them. A project's identity is made from the "same folder" form, so one
folder is one project; ids stored on macOS don't change.

These are functions of text, so their tests run on macOS against both spellings. Rust keeps
`Path`; its three places and the bridge's three (`node:path`, `os.homedir()`) are fixed where
they are.

### 3.2 Finding omp

On Windows there is no login shell to ask and no need for one: a program started from Explorer
gets the user's current environment. ompi takes its own, looks names up without regard to case,
and searches PATH for `omp.exe`, then `omp.cmd`. The usual places become
`%LOCALAPPDATA%\omp`, `%USERPROFILE%\.bun\bin` and `%APPDATA%\npm`; the home folder is
`USERPROFILE`. The omp-missing message gives the install line for the system it is on. macOS
keeps the login shell.

### 3.3 Processes

One function makes every child process, and on Windows gives it no console window (the standard
library's `creation_flags`; no new crate). A forced stop on Windows ends the process and what it
started (`taskkill /T /F`). The MCP check resolves its command against PATH the way §3.2 does.

### 3.4 Files

Fixed only where W27.0 sees a failure: a rename or delete that collides is tried again for a
moment before it is reported. `market.rs:291` asks whether the entry leads elsewhere
(`canonicalize`, as `made.rs` does) instead of whether it is a symlink. A `.gitattributes` keeps
the repository's text files LF. The four `\n` readers of §2.5 take `\r\n`.

### 3.5 The window

The page learns its system once at start (`platform()` from the OS plugin) and writes it on
`<html>`; styles key off that. On Windows: decorum's bar takes clicks on its buttons only; no
room on the left; the header and the toasts keep clear of the buttons' width on the right. On
macOS nothing moves.

### 3.6 Keys

The five hints go through `kbds()` and `UKbd`, as every other hint does. The three handlers take
Ctrl or ⌘. Chords stay the same letters with Ctrl; only those W27.0 finds taken are changed, and
then on Windows only.

### 3.7 Words

One helper names the file manager ("Reveal in Finder", "Show in File Explorer"). The other three
texts are reworded so they are true on both ("your system", "this computer").

### 3.8 Tests and CI

A `windows-latest` job beside the macOS one: the TypeScript tests, `cargo test`, the e2e host's
build, and one test that installs omp with its script and starts a real session through the host
as far as the bridge's greeting. That needs no model or login, and covers §3.2, §3.3 and the
bridge loading. The tests of §2.8 are made to run there (the fake omp started through `bun`; the
`/bin/sh` ones kept to unix). The e2e host gets its token another way. The perf harness stays
macOS'.

### 3.9 What shows, and on which level

W27 adds nothing new to see. The omp-missing message is "needs the user" and stays in the
sidebar where it is; everything else is the same thing in Windows' spelling.

## 4. Decisions (agreed 10 December 2026, as proposed: the user's Windows PC; pushes to `w27`)

| # | Question | Proposed |
|---|---|---|
| W27.D1 | Where it is run. I have no Windows; reading and CI can't show a window | CI's Windows runner for everything that can be tested, and a Windows computer or VM of the user's for what must be seen (W27.0 a, and the walk in W27.4): the user installs the build and I say what to look at, or gives me a way in. The other ways: CI only, with the runner starting the app and uploading screenshots (untried; slow; no hands); CrossOver on this Mac, which is Wine and not Windows, and isn't counted |
| W27.D2 | Who pushes for CI. The Windows job is the only compiler for Windows code (§2.8), and it runs on a push | I commit and push W27's work to a branch of its own, so each phase is checked on Windows before it is called done. The other way: the user pushes, and each check waits for that |
| W27.D3 | Which Windows | 10 and 11, x64. Windows on Arm runs the x64 build; no Arm build |
| W27.D4 | The title bar | decorum's buttons over the app's own header, as on macOS: one surface, no bar above it. The other way: Windows' native title bar, which needs no room kept and no CSS, and puts a strip above the app. **Changed by the user on 10 December 2026:** on Windows, a 32 px strip above the app under decorum's buttons (the buttons covered the panel's border and the header's right end); on macOS, no strip, as before |
| W27.D5 | Paths | §3.1: kept as they come, read by helpers. The other way: every path turned to `/` where it enters the page, which is one place less to think about and many doors to find |
| W27.D6 | Which omp | `omp.exe` first, `omp.cmd` accepted. The other way: `.exe` only, and an npm install has to be picked by hand in Settings |
| W27.D7 | A forced stop | `taskkill /T /F`. The other ways: a job object, which also ends the children if ompi itself dies, and needs `windows-sys` as a direct dependency; or as now |
| W27.D8 | A crashed web view | The heartbeat's question after 10 s, as for a frozen page. The other way: WebView2's own `ProcessFailed` event, through a new direct dependency |
| W27.D9 | Shortcuts | The same letters with Ctrl; changed only where Windows or WebView2 takes one. The other way: a Windows set designed apart |
| W27.D10 | Linux | Not in W27. The release builds an AppImage nobody has run either; it gets what comes free (the window buttons' CSS is the same fault there) |
| W27.D11 | Developing on Windows | The tests and the e2e host run there. The perf harness and `test:record` don't; README says so |
| W27.D12 | The installer isn't signed | Not in W27: SmartScreen will warn, and a certificate is bought, not built. Noted in the backlog and in README |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W27.0 | Probe, nothing fixed. (a) On Windows, the published alpha.2: the installer, the window and its buttons, whether omp is found; then with `OMPI_OMP_PATH` set so a session can start: a turn, and the paths as they arrive (the log, and omp's frames), `@` files, the git panel, an artifact and its reveal, Creator Mode's link, a drop, each shortcut, a notification, print, the frozen-page question. (b) CI: the Windows job added as it is, to list what doesn't compile and which tests fail; whether the runner can start the app and send back a screenshot | §6: a table of §2 with "seen" beside "read"; §2.9 answered; the decisions confirmed or changed |
| W27.1 | Starting (§3.2, §3.3, the buttons of §3.5): omp found, sessions start, no console windows, the forced stop, the MCP check | CI's real-omp test passes on Windows; on Windows the build opens, closes by its button and holds a session |
| W27.2 | Paths (§3.1): the helpers and their tests for both spellings (moved here from W27.0, which first had to see what arrives), the 19 files, Rust's three, the bridge's three, a project's identity, what may be revealed | The helpers' tests, both spellings, on macOS; on Windows: names, `~`, `@` files, git, review, artifacts |
| W27.3 | The window, keys and words (§3.5–§3.7) | Screenshots on Windows; the same on macOS before and after, unchanged |
| W27.4 | Files (§3.4) and whatever W27.0 found besides; the tests made to run on Windows; README (installing on Windows, the log's place, developing); the backlog | The Windows job green and required; the full checks on macOS; a walk through W27.0 (a) again on the new build |

Each phase ends with typecheck, eslint, `bun test ./app ./test`, the contract tests, `cargo test`
with clippy when Rust changed, and the Windows job.

**Not in W27:** Linux (D10); an Arm build (D3); signing (D12); an MSI, winget or scoop; the perf
harness on Windows (D11); omp inside WSL with ompi outside it; what omp itself does differently
on Windows, which is omp's.

## 6. Findings

### 6.1 The probe in CI (W27.0 b, 10 December 2026)

A `windows` job beside the macOS one in `.github/workflows/ci.yml` (now `windows.yml`), on `windows-latest`
(Windows Server 2025, a 1024×768 screen), runs on pushes to `w27` and keeps what it sees in the
`windows-probe` artifact; no step fails the run yet. Runs 48481541299 and 48483138623.
`test/windows-probe.ts` drives a real omp with the bridge; `test/windows-probe.ps1` starts the
debug app twice, takes pictures, and clicks where a close button would be. To get there, two
changes that aren't Windows fixes: `Cargo.lock` recorded alpha.2 (CI's `--locked` had refused
it since the bump, which is why CI was red on `main` and `dev`), and `made.rs`'s link test makes a
directory link on Windows so `cargo test` compiles.

| What | Seen |
|---|---|
| Building | The app, `cargo test` and the e2e host all compile. The crash-reload code (`nets::crashed`, `CRASH_AGAIN`, `Pages::last`) is unused there, as §2.6 read |
| TypeScript tests | 374 pass, 5 fail: all of `test/fake-omp.test.ts`, which starts the fake omp by its `#!` line |
| Rust tests | 61 pass, 19 fail. 15 host tests: the fake omp by its `#!` line ("%1 is not a valid Win32 application"). `omp.rs`: `/bin/cat`; a bun install labelled `~\.bun/bin` instead of "bun". `made.rs`: a made plugin's files listed as `skills\flip\SKILL.md`. `sessions.rs`: the test writes a Windows path into JSON unescaped (the test's fault) |
| omp's installer | `%LOCALAPPDATA%\omp\omp.exe`; `omp config path` answers `C:\Users\runneradmin\.omp\agent` |
| omp with no model | Doesn't start: "No default model selected. Use /login, set an API key…" on stderr, exit 1. A made-up key and `--offline` were enough for the probe |
| The bridge given as `-e D:\a\…\ompi-bridge.ts` | Loads; `hello` answers version 20 with every capability |
| Contract tests | 12 pass, 4 fail. Memory's cache folders come with `\` (the test splits at `/`). Commit: the runner has no git identity (not Windows'). Worktrees: the main checkout counts 3 changes where macOS counts 0 [not understood], and paths come long where the test has the short form (§6.2). `/move`: EBUSY removing a folder omp still stands in (§2.5) |
| The app, omp on PATH only (as omp's installer leaves it) | Opens. The sidebar: "omp isn't available. omp not found on PATH…". The log: "login shell environment unavailable (/bin/zsh: The system cannot find the path specified.)", then "omp not found on PATH" |
| The app, `OMPI_OMP_PATH` set | omp is found; no error |
| The window | No title bar and no buttons (§6.3). A click where the close button would be does nothing. Opened larger than the screen, its right end off it. `⌘N`, `⌘K`, `⌘T`, `⌘,` in the sidebar |
| Processes left after ompi is killed | None; no session was started, so this is still open |

### 6.2 How paths arrive

- **Absolute paths are Windows' own and come in the spelling they were reached by.** The
  session's file and folder carried `C:\Users\RUNNER~1\AppData\Local\Temp\…`, the short (8.3)
  form `%TEMP%` has when the user's name is long; git's root and its worktrees came long
  (`C:\Users\runneradmin\…`). One folder, two spellings in one session. The case was the
  folder's own; nothing came with `/`.
- **Paths relative to a folder come with `/`:** `files.find` (`m/docs/guide.md`), git's status
  and diffs.
- In bun, `HOME` is unset and `os.homedir()` answers; `Path` and `PATH` both read.

So D5 holds, and §3.1's helpers take both separators. Their "same folder" can't turn a short
name into a long one by its text; where that matters (a project's identity), Rust names the
folder (`canonicalize`, which answers the long form). In practice short names come from `%TEMP%`.

### 6.3 The window's buttons

On Windows decorum removes the title bar and then draws its buttons with a script that needs
the global Tauri API (`controls.js`: "Tauri API not found. Exiting."). ompi has
`withGlobalTauri: false`, so Windows gets no buttons at all: the window can be closed by Alt+F4
or the taskbar only. §2.2's CSS never comes into play.

D4 holds (buttons over ompi's own header, one surface), and decorum stays its means: W27.1
turns on `withGlobalTauri`, keeps §2.2's `pointer-events` rule to macOS, and checks by a CI
picture that the buttons are drawn and close the window. Turning it on costs little: the main
page already has the raw IPC (`window.__TAURI_INTERNALS__`) whatever the setting, and artifact
and plugin pages, their own origins, have neither today (`test/perf/results/*/artifact-pages`);
W27.1 checks they still have neither with the setting on. If decorum's script still draws nothing
(it waits for `DOMContentLoaded` from a script run at page load, which may come after it), ompi
draws the three buttons itself with `@tauri-apps/api/window`, on Windows only.

### 6.4 What CI showed of the runner

The runner has a desktop: the app starts, and its window can be moved and pictured. Whether a
click reaches the page is still unknown, since there was no button to click. W27.1–W27.3 are
checked by pictures from CI as well as on the user's PC.

### 6.5 The walk on Windows (W27.0 a)

**Step 1: which build, and the bridge's path (10 December 2026, on the user's PC).**

- `Downloads\ompi-windows-debug.zip` holds one file, `ompi.exe` (34,935,296 bytes, 13:08); the
  same `ompi.exe` sits unzipped in `Downloads` with no `resources\` folder beside it. No other
  ompi install was found under `%LOCALAPPDATA%`, `%LOCALAPPDATA%\Programs` or
  `%ProgramFiles%`. The data folder in use is `%APPDATA%\dev.ctrlneo.ompi` (the identifier
  without `.app`), so the build run was the debug exe, not alpha.2.
- No `--mode rpc-ui` omp was running when checked; the running `omp.exe` processes were the
  user's own TUI sessions.
- `%LOCALAPPDATA%\dev.ctrlneo.ompi\logs\ompi.log` has 8 lines, 15:17:02 to 15:19:01, each
  `[page][ERROR] Agents won't show live: session process exited before replying` or `… session
  process is gone`. It doesn't name the bridge.
- Run by hand in an empty folder, `omp --mode rpc-ui -e
  C:\Users\wilso\Downloads\resources\ompi-bridge.ts` (the path `bridge_path` resolves for that
  exe) prints `Failed to load extension ~/Downloads/resources/ompi-bridge.ts: Failed to load
  extension: Cannot find module 'C:\Users\wilso\Downloads\resources\ompi-bridge.ts?mti…`, then
  `ready`: the user's error, word for word.

Issue 2's plugin error is the missing file: that build shipped without the bridge. Nothing in
the host or the bridge is at fault, so step 2 has nothing to fix. A build from "ci: Ship the
bridge beside the Windows debug build" on, unzipped whole, is what the next walk runs.

**Step 3: the Untitled sessions.** Of the 142 files in `%USERPROFILE%\.omp\agent\sessions\`,
80 have no user message: a title record with `"title":""`, the session header, `model_change`
and `thinking_level_change`, nothing more (28 in NeoGameLib, 12 in UT180-MidTermProject, 9 in
UT180-Assignment4). Those that say which omp wrote them say 18.12.3 or 18.14.1, from October and
November, before ompi ran on this PC: omp writes one each time it starts, used or not. Every
file with a user message reaches it within the first 64 lines, so each of those has a name.
ompi listed the empty ones as "Untitled". Opening one appends `session_activation` entries
(two at 15:17:02 and 15:17:06 in one of Assignment4's), so it moves to the top as "now" or
"1h". `sessions::list` and the watcher no longer list a session with neither title nor prompt;
it shows once something is asked in it.
Empty sessions are deleted once untouched for a day, unless Settings › Appearance › Sidebar ›
Delete empty sessions is off (on by default). The age keeps one open and not yet used safe.

**A row that went after a failed open.** omp was run by hand on a copy of an empty session,
with `--resume` and a missing `-e` file: it said `Failed to load extension … Cannot find
module`, still reached `ready`, and left the file in place with one `session_activation`
appended. Nothing deletes it. The entry moved the file's time to now, so the row left its place
in the project's list (under "Show 26 more") for the top, which reads as gone. Empty sessions
aren't listed now, so it can't happen to them.

**Step 4: how paths arrive.** A real omp 19.4.11 with the bridge, in a temporary git repository
with a linked worktree, one turn (read, edit, bash) and the bridge's ops, 10 December 2026:

| Where | Example as it arrived |
|---|---|
| The session's file (`get_state`) | `C:\Users\wilso\AppData\Local\Temp\ompi-contract-sessions-Mc6s4b\2026-12-10T17-26-34-561Z_….jsonl` |
| A tool call's arguments (`read`, `edit`) | As the model wrote them: `src/a.txt`, and `[src/a.txt#B686]` in `edit`'s input |
| A tool result's path (`read`'s `meta.source`, `edit`'s `details.path`) | `C:\Users\wilso\AppData\Local\Temp\ompi-contract-cwd-mx7ztL\src\a.txt` |
| bash's next folder | `[next call: cwd → C:\Users\wilso\AppData\Local\Temp\ompi-contract-cwd-mx7ztL]` |
| `@` (`files.find`) | `src/deep`, `src/deep/b.txt`: relative, `/` |
| The Git view (`git.status`) | `root`: `C:\Users\…\ompi-contract-cwd-mx7ztL`; files `src/deep/b.txt` |
| A diff (`git.diff`) | `a/src/deep/b.txt`; a CRLF file's lines came without `\r` (git's `core.autocrlf` is on here) |
| Worktrees (`git.worktrees`) | The main checkout `C:\Users\…\ompi-contract-cwd-mx7ztL`; a linked one `C:/Users/wilso/AppData/Local/Temp/w27-wt-41504`, git's own spelling |
| Memory (`memory.status`) | Off on this PC; its cache folders came as `C:\Users\wilso\.omp\cache\fastembed` |
| A dropped file | Not seen: it needs the window. Tauri gives a dropped file's path as Windows spells it (`C:\…`) [INFERENCE] |

So the page meets three spellings of one folder: omp's `C:\…`, git's `C:/…` for linked
worktrees, and `/`-relative paths below either. §3.1's helpers read all three.

### 6.6 Starting (W27.1, 10 December 2026)

- **Finding omp** (`omp.rs`): on Windows the environment is the process' own, its names in
  capitals (`Path` is read as `PATH`); PATH is searched for `omp.exe`, then `omp.cmd`; after PATH,
  omp's installer's folder, bun's and npm's, so an omp installed while ompi runs is found by
  "Check again" without a restart. The home folder is `USERPROFILE` when `HOME` is unset. The
  missing-omp text gives the PowerShell install line. macOS: unchanged.
- **Child processes:** all five places start them through `omp::command`, which on Windows
  sets `CREATE_NO_WINDOW`. A forced stop (`omp::kill`, `omp::end_tree`) runs
  `taskkill /T /F` first on Windows, so what omp started ends too.
- **Settings › MCP's check:** a bare command is looked up as `.exe`, then `.cmd`
  (`omp::resolve`: `npx` is `npx.cmd`), and runs in the home folder.
- **The buttons:** `withGlobalTauri: true`; the `pointer-events` rule on decorum's bar gives
  its buttons clicks back (`.decorum-tb-btn`). CI's first picture showed the three buttons
  drawn and the click reaching close, refused: decorum calls `minimize`, `toggleMaximize` and
  `close`, which the capability didn't allow. With `core:window:allow-minimize`,
  `allow-toggle-maximize` and `allow-close` added, the window closes by its button. Hovering
  maximize opens Windows 11's snap layouts. The global API reaches the main page only: Tauri
  adds its scripts, the global one with them, to the main frame (`for_main_frame_only`,
  `tauri-2.13.0/src/manager/webview.rs`), so artifact and plugin pages still have neither.
- **Tests:** `windows_finds_omp_as_exe_or_cmd` (Windows only); `a_real_omp_starts_a_session_with_the_bridge`
  (opt-in, `OMPI_REAL_OMP=1`): omp found as the app finds it, a session started as the app
  starts one, the bridge's `/ompi` command there.

| Check | Result |
|---|---|
| macOS: `cargo test --features e2e`, clippy | 83 pass; clippy only the two warnings from before W26 |
| macOS: the real-omp test | Passes |
| Windows CI, run 48487436869 | The real-omp test passes (omp from PATH, the bridge loaded); the app finds omp from PATH; it closes by its close button, both launches |
| Not yet seen | Console windows and the forced stop in a real session; an npm (`omp.cmd`) install; "Check again" finding a fresh install. They wait for the walk on Windows |

The buttons sit over the header's right end (the details button, the token count) and the
toasts; W27.3 keeps room for them.

### 6.7 Paths, the window, keys, words and files (W27.2–W27.4, 10 December 2026)

Done on the user's Windows PC, as the user asked; the macOS agent's W27.2 share was not started.

- **Paths in the page:** `app/utils/paths.ts` (`baseName`, `parentOf`, `isAbsolute`,
  `sameFolder`, `inside`, `join`, `tilde`), tested with both spellings. The files of §2.3 read
  paths through it. A project's id and grouping use `sameFolder`, which leaves a path without a
  drive letter as it was, so ids stored on macOS hold. The home folder is Tauri's `homeDir()`.
  `%TEMP%` is hidden like `/tmp`.
- **Rust:** an `edit` result's `\artifacts\<name>` is matched; memory expands `~\` with
  `USERPROFILE`; a linked plugin is told by whether its own entry leads elsewhere (a junction
  counts); a `/wt` session's checkout is named with `\`; made-plugin files are listed with `/`;
  omp's source (bun, npm, …) is read from `\` paths; the e2e host's token no longer reads
  `/dev/urandom`; a reader failure is said ahead of omp's stderr.
- **The bridge:** `~` from `os.homedir()`, `~\` too; an `@` query splits at either separator;
  "this session works there" compares folded spellings.
- **The window (D4 as changed):** a 32 px strip on Windows only; no traffic-light room there.
- **Keys:** the sidebar's and the composer's hints go through `kbds()`; the composer's lists
  and the questions card take Ctrl as ⌘ is taken on macOS.
- **Words:** "Show in File Explorer" on Windows (`fileManager`); "your system", "this
  computer", "the installer".
- **Files:** `.gitattributes` keeps text LF; the memory transcript and diffs read `\r\n`
  (`hunkPatch` keeps its `\r`, which `git apply` needs). Renames and deletes are unchanged:
  none was seen to collide (§3.4).
- **Tests:** all pass on Windows; CI's Windows job now fails the run on them.

Not seen in the window, and left for the next walk: the strip and buttons, a dropped file, the
chords WebView2 or Windows take (§2.9), Creator Mode's link without Developer Mode, printing,
notifications' name, drops at 125 % and 150 %, what the installer shows.

### 6.8 macOS after W27.2–W27.4 (10 December 2026)

On macOS at `2a712a8`: typecheck, eslint, `bun test ./app ./test` 385 pass, the contract tests
16 pass, `cargo test --features e2e` 86 pass, clippy only the two warnings from before W26.
In the browser harness (Chromium, a Mac's user agent): the project named `workspace`, the
header's 68 px left of the traffic lights with the sidebar closed, as before. One thing had
moved: the sidebar's chords (New session, Search, Home, Settings) were drawn as `UKbd` boxes
where they had been quiet text in the rows' number column. They are text again, from the same
shortcut table: `⌘N` on macOS, `Ctrl+N` elsewhere, as the composer's placeholder already
writes them.
