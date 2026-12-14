# ompi

A desktop app for [omp](https://omp.sh), built with Nuxt 4, Nuxt UI 4 and Tauri 2. It runs your installed `omp` (19.4.0 or later), so it uses your existing logins, config, MCP servers and sessions. Sessions you start here show up in the omp TUI and vice versa.

**Interface first, commands second.** ([AGENTS.md](AGENTS.md))

[plans/PLAN.md](plans/PLAN.md) is the original design and protocol notes from the first implementation pass. It's kept for reference and is no longer kept up to date.

## Requirements

- omp 19.4.0 or later on your login shell's `PATH` (or set `OMPI_OMP_PATH`). On Windows, omp's installer (`irm https://omp.sh/install.ps1 | iex` in PowerShell) puts it on `PATH`; ompi also looks in the installer's folder, bun's and npm's.
- Bun, and Rust 1.82 or later via rustup. On Windows, Rust's MSVC toolchain with Visual Studio's C++ build tools, and Git.

On Windows 10 and 11 the installer isn't code-signed: SmartScreen warns before it runs ("More info", then "Run anyway").

## Install (Alpha Channel)

- [Windows](https://ctrl-neo.dev/apps/download/ompi/windows-x86_64?channel=alpha)
- [MacOS](https://ctrl-neo.dev/apps/download/ompi/darwin-aarch64?channel=alpha)
- [Linux](https://ctrl-neo.dev/apps/download/ompi/linux-x86_64?channel=alpha)

## Develop

```bash
bun i
bun run tauri:dev
```

If `tauri dev` fails with a Cargo `edition2024` error, an old `cargo` (for example `/usr/local/bin/cargo`) is ahead of rustup's on `PATH`. Run `PATH="$HOME/.cargo/bin:$PATH" bun run tauri:dev`.

Nuxt DevTools are off by default; `NUXT_DEVTOOLS=1 bun run tauri:dev` turns them on.

For performance runs in the app's own webview, see "Reproduce" in [plans/PERFORMANCE.md](plans/PERFORMANCE.md). The perf harness and `bun run test:record` run on macOS only; on Windows the tests, the e2e host and `tauri dev` do.

## Test

```bash
bun run test        # bun test app + cargo test
bun run typecheck
```

### In a browser, end to end

```bash
bun run e2e
```

This starts a debug-only host (`src-tauri/src/e2e.rs`, built with `--features e2e`) and the Nuxt dev server, then prints a `http://localhost:3000/?e2e=…` URL. Opened in any browser, including a headless one, the app runs against the real Rust host and a real omp: the page's IPC goes over a localhost WebSocket guarded by a random token. Plugins are stood in for in the page (`app/utils/e2e/ipc.ts`): stores live in `localStorage`, and the folder picker returns the e2e workspace (`$TMPDIR/ompi-e2e/workspace`, or `--workspace DIR`). The sidebar only lists sessions in that workspace, and conversations without a project (their folders under the e2e data folder, emptied at each start). Plugins made in Creator Mode live in that data folder too, while omp's link to them stays in `~/.omp-e2e/plugins`: remove that folder between runs. Sessions it starts get an extra config overlay that points omp's default, `tiny`, `smol` and `commit` roles at `ollama/gemma4:latest` (pass `--model provider/id` to the `ompi-e2e` binary to change it), so a test run, auto-titles included, calls no cloud model unless one is picked in the page. The native window, drag and drop, and real dialogs are not covered. Release builds contain none of this.

## Release

ompi updates itself from `https://www.ctrl-neo.dev/apps` ([tauri-updater-backend](https://github.com/CTRL-Neo-Studios/tauri-updater-backend)): it checks at launch and offers what it finds, and Settings › About has "Check for updates". Debug builds (`tauri dev`, the perf harness) don't check.

To ship a version, raise `version` in `src-tauri/tauri.conf.json` and push that to `main`. Only a push that changes that file starts `.github/workflows/release.yml`; Actions › Release › Run workflow starts it by hand. It builds Windows, macOS and Linux, signs the update bundles and publishes them; the site refuses a version it already has. A plain version (`0.2.0`) goes to the `stable` channel, and a prerelease goes to the channel it names (`0.2.0-beta.1` to `beta`). Settings › About › Update channel picks the channel ompi follows; by default, the one of the version installed. ompi asks for it with the site's `x-neo-channel` header.

Update bundles are signed with `~/.tauri/ompi.key`. CI has it and its password as the `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` secrets, and the public half is `plugins.updater.pubkey` in `tauri.conf.json`. Keep the key and password backed up: without them, installed apps can't be updated again. A local `bun run tauri:build` needs both in the environment under those names, or `--config '{"bundle":{"createUpdaterArtifacts":false}}'` to skip the update bundles.

The macOS app is signed with `~/.tauri/ompi-codesign.p12`, a self-signed certificate ("ompi Code Signing", until 2036) whose password is `~/.tauri/ompi-codesign.p12.password`. macOS keeps what someone allows ompi (their Documents folder, and later screen recording and accessibility) only while each build is signed with the same certificate; a self-signed one is enough for that, though Gatekeeper still asks at first open. CI has it as the `MACOS_CERTIFICATE` (base64), `MACOS_CERTIFICATE_PASSWORD` and `MACOS_SIGNING_IDENTITY` secrets; without them, or in a local build, `tauri.conf.json` signs ad hoc, and macOS asks again after each update. Keep the certificate and its password backed up: a new one makes every installed ompi ask again once.

## How it works

- **One omp process per open session tab**, run as `omp --mode rpc-ui` and owned by Rust (`src-tauri/src/host.rs`). Processes survive webview reloads; unanswered approvals are replayed when the tab reattaches. Idle background sessions are stopped after 10 minutes and resume on demand.
- **Access scopes** (Always ask / Write / Full access) are omp `--config` overlay files ompi writes; omp picks up changes live. "Always allow `<tool>` here" writes a per-workspace overlay.
- **The bridge** (`src-tauri/resources/ompi-bridge.ts`) is a small omp extension loaded into each process. It adds what omp's RPC protocol lacks: plan mode, branching inside a session file, assistant-message edits, labels and a context breakdown. It uses omp internals, so `hello` reports which features the installed omp supports and the UI hides the rest.
- **Artifacts** ([plans/ARTIFACTS.md](plans/ARTIFACTS.md), [plans/W14-artifacts.md](plans/W14-artifacts.md), [plans/W19-artifact-fold.md](plans/W19-artifact-fold.md), [plans/W20-sidebar-tabs.md](plans/W20-sidebar-tabs.md)): on request, the bridge asks omp to write pages, documents, images, tables and programs as single files in the session's `local://artifacts/` (Settings › Appearance › Artifacts turns that off). In the chat a change to one is a row that folds with the rest of the work, and a reply ends with one tile per artifact it made or changed. They open on a stage beside the chat, each in a sidebar tab of its own (up to eight, with pull requests; omp's browser tabs get sidebar tabs too), with every version omp or the user wrote: omp's read back from the session's transcripts, the user's kept in the session folder's `.ompi/`, both by Rust. Each kind has its own tool there: a document a Markdown editor with comments, which omp answers through the bridge's `artifact_comments` tool; a table a grid that saves the file in its own form; a page its sizes, console and Point at…; an image zoom and PNG export; code an editor. What the user edits is saved as a version and told to omp before its next turn. Pages run in a sandboxed frame on their own `artifact:` scheme with a CSP of their own: no app commands, no storage that lasts, no network unless you allow a host for that artifact. A page runs only while its tab is shown, and shares the app's main thread, so one that loops freezes ompi until it stops.
- **Appearance** ([plans/W31-palettes.md](plans/W31-palettes.md)): a layout (Minimal, Default, Technical) says what is drawn and a palette the colours, one by day and one by night. Catppuccin's four flavours are built in; palettes of one's own are made, exported and imported in Settings › Appearance and kept in `palettes.json`.
- **Terminal** ([plans/W41-terminal.md](plans/W41-terminal.md)): the sidebar's Terminal view (⌃\`) runs the user's login shell in the session's folder on a pseudo-terminal owned by Rust (`src-tauri/src/terminal.rs`, `portable-pty`), drawn by xterm.js; each session keeps its own terminals until its tab closes. What runs in one the user can't see is on the live line; Send to omp puts the selection, or the last command and its output, in the composer. `!cmd` in the composer runs a command through omp's `bash` (`!!cmd` keeps it out of the model's context).
- **Composer** ([plans/W42-composer.md](plans/W42-composer.md)): `@` lists files and omp's other kinds (models, chats, git, pull requests, MCP resources, SSH hosts, secrets) and writes omp's own text for each, which the sent message shows as chips; long pastes fold to tokens, Ctrl+R searches omp's prompt history, `?question` asks on the side in a card, Send later goes through omp's scheduler (omp is kept running while a message waits), and ⌘F finds in the conversation.
- **Modes** ([plans/W43-modes.md](plans/W43-modes.md)): the Mode menu starts a goal (omp works towards it on its own, ompi's overlay letting it go on over RPC) or a loop (ompi resends the prompt after each turn, as omp's terminal does); either shows on the live line with its controls. The Advisor's switch and Prewalk's are in the composer's row and the model popover; advisor notes are cards in the conversation; Plan review takes notes on selected text, edits, and the model to carry the plan out.
- **Watching the work** ([plans/W44-watching.md](plans/W44-watching.md)): each tool's row reads what omp sent in its details (a shell call's exit code, a code cell's code and output, web search sources, an edit's problems, a CI run, a pull request); services and language servers show in Session, reached through the agent's own `read`, `write`, `bash` and `lsp` tools, as omp has no RPC for them and an extension can't import its packages. Settings › Appearance › Tool calls › Hidden, or the header's switch for one session, leaves only what omp writes.
- **Git tabs** ([plans/W33-git-window.md](plans/W33-git-window.md), [plans/W47-pull-requests.md](plans/W47-pull-requests.md), [plans/W49-more-in-tabs.md](plans/W49-more-in-tabs.md)): a pull request, a commit, a file's change and an issue each open in a sidebar tab of its own, sharing the artifacts' tabs and their cap of eight, through git, `gh` and the session's one repository handle (`sessionRepo`), so a tab works with the Git view never opened; the Git view's lists stay lists. A request's and an issue's fields are edited there, and their conversations take comments. Those changing actions are written from `gh`'s help and have not been run against GitHub.
- **Sessions** ([plans/W50-sessions.md](plans/W50-sessions.md)): the sidebar reads omp's session files itself (`src-tauri/src/sessions.rs`), with how each ended and omp's pins (`session-pins.json`, which ompi writes as omp does). Typing in the palette searches what was said in every session from a text cache kept in Rust (`search.rs`). A closed session's export, share and move start an omp on it in the background and close it again, as two omps on one file would make a copy. Settings › Storage shows and runs `omp gc`.
- **The shell** ([plans/W58-shell.md](plans/W58-shell.md)): the open sessions, Home and Settings are tabs across the window's top, quiet and fading at the ends, with a dot for a session that waits on the user or works; a tab stays until closed, the eight most recently shown kept in the page. The right panel's views and its open tabs are a strip of icons at the window's edge: a click shows one, a click on the lit one folds the panel, which leaves the strip; hovering a tab's icon names it, with its X.
- **Projects** ([plans/W56-projects.md](plans/W56-projects.md)): a project is its folder and the folders added to it with Folders…, each with free-word tags; its name, folders, tags and dropped folders live in its settings (`useWorkspaces.ts`). Sessions start with the folders that exist (`--add-dir`), and the bridge's `project.set` gives a running one the rest, takes out dropped ones, and puts the folders' words in omp's prompt and, on a change, in a hidden message ompi draws as rows. `@` searches every folder, the Git view can show another folder's repository (`git.folder`), and a terminal opens in any of them.
- **The top row and notifications** ([plans/W60-top-row-and-notifications.md](plans/W60-top-row-and-notifications.md)): Home, Search and New session sit at the tabs' left, the bell and Settings at their right (`TopTabs.vue`). `notificationFor` (`utils/notify.ts`) decides what is said about another session and where: a toast while ompi is in front, a system notification while it isn't, never both. `useNotifier.ts` keeps every line for the bell's list while ompi runs.
- **The branches** ([plans/W57-branch-dropdown.md](plans/W57-branch-dropdown.md)): the branch's name in the Git view's head and at the header's right opens one list (`GitBranches.vue`). Its field finds branches and actions together (`branchRows` in `utils/omp/repo.ts`), and the keys move through it. Recent comes from git's reflog; folded groups and each repository's favourites are kept in local storage. Every step runs git through the bridge, as the Git view does.
- **The living composer** ([plans/W59-living-composer.md](plans/W59-living-composer.md)): in Default, the field's patch in the composer is placed by rules (`utils/composer-life.ts`) from what the composer tells it (`useComposerLife.ts`: the caret's and the selection's place, measured when they move, keys, how the session's last run ended) and eased each frame in `useField.ts`. At rest it breathes as a CSS opacity animation, so no frame is drawn; reduced motion keeps it still. The dancing lights ([plans/W61-dancing-lights.md](plans/W61-dancing-lights.md), [plans/W62-shell-and-composer.md](plans/W62-shell-and-composer.md)) are a spectrum whose rules sit in the same file, drawn in a worker (`workers/lights.worker.ts`) on a strip above the composer's glass (`.lights-row`) handed over as an OffscreenCanvas; `useLightsRow.ts` tells the worker what changes, omp's chunks and tool starts coming from two plain counts on the session (`heard`).
- **Reports from omp**: the bridge gives omp an `ompi_report` tool. When something omp expects from its terminal doesn't work in ompi (a browser op, a command, a missing feature), or it has a suggestion, it files one; the row says "Reported to ompi" with its title. Each report is a JSON line in `reports.jsonl` in ompi's data folder (on macOS `~/Library/Application Support/dev.ctrlneo.ompi/`), with the time, the session and ompi's version, to read beside `ompi.log`. What ompi's browser refuses omp is recorded there by ompi too (`"source": "ompi"`), whether or not the model reports it.
- **Rendering**: model output is untrusted. Markdown is rendered without raw HTML, and the webview has a CSP and only the Tauri permissions the app uses (no filesystem access; Rust does all file I/O).
- **When something fails** ([plans/W26-error-handling.md](plans/W26-error-handling.md)): what leaves a conversation stopped or out of date says so in it, with Restart or Try again; what answers a click is a toast; what nobody needs to see goes to ompi's log. The log is `ompi.log` in the app's log folder (on macOS `~/Library/Logs/dev.ctrlneo.ompi/`, on Windows `%LOCALAPPDATA%\dev.ctrlneo.ompi\logs\`), at most 2 MB and kept on the computer; Settings › About › Log shows it, and Copy details puts its last lines on the clipboard with ompi's version, for a report. If the window stops responding for 10 s (a page that loops, say), ompi asks whether to reload it; if the web view's process ends, it reloads by itself on macOS, and on Windows asks the same question after 10 s. Sessions keep running across a reload. A store file in the app's data folder that can't be read (`tabs.json`, `workspaces.json`, …) is left as it is for that run, not saved over.

## Window

The overlay titlebar and inset macOS traffic lights come from [tauri-plugin-decorum](https://github.com/clearlysid/tauri-plugin-decorum). `titleBarStyle` is set in `src-tauri/tauri.conf.json`, the plugin and the traffic-light inset in `src-tauri/src/lib.rs`, and the `decorum:allow-show-snap-overlay` permission in `src-tauri/capabilities/default.json`. On Windows decorum draws minimize, maximize and close itself (`withGlobalTauri` is on for its script), in a 32 px strip above the app that drags the window (`app/assets/css/main.css`, `html[data-os="windows"]`); macOS has no strip.
