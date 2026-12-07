# ompi

A desktop app for [omp](https://omp.sh), built with Nuxt 4, Nuxt UI 4 and Tauri 2. It runs your installed `omp` (19.4.0 or later), so it uses your existing logins, config, MCP servers and sessions. Sessions you start here show up in the omp TUI and vice versa.

**Interface first, commands second.** ([AGENTS.md](AGENTS.md))

[plans/PLAN.md](plans/PLAN.md) is the original design and protocol notes from the first implementation pass. It's kept for reference and is no longer kept up to date.

## Requirements

- omp 19.4.0 or later on your login shell's `PATH` (or set `OMPI_OMP_PATH`).
- Bun, and Rust 1.82 or later via rustup.

## Develop

```bash
bun i
bun run tauri:dev
```

If `tauri dev` fails with a Cargo `edition2024` error, an old `cargo` (for example `/usr/local/bin/cargo`) is ahead of rustup's on `PATH`. Run `PATH="$HOME/.cargo/bin:$PATH" bun run tauri:dev`.

Nuxt DevTools are off by default; `NUXT_DEVTOOLS=1 bun run tauri:dev` turns them on.

For performance runs in the app's own webview, see "Reproduce" in [plans/PERFORMANCE.md](plans/PERFORMANCE.md).

## Test

```bash
bun run test        # bun test app + cargo test
bun run typecheck
```

### In a browser, end to end

```bash
bun run e2e
```

This starts a debug-only host (`src-tauri/src/e2e.rs`, built with `--features e2e`) and the Nuxt dev server, then prints a `http://localhost:3000/?e2e=…` URL. Opened in any browser, including a headless one, the app runs against the real Rust host and a real omp: the page's IPC goes over a localhost WebSocket guarded by a random token. Plugins are stood in for in the page (`app/utils/e2e/ipc.ts`): stores live in `localStorage`, and the folder picker returns the e2e workspace (`$TMPDIR/ompi-e2e/workspace`, or `--workspace DIR`). The sidebar only lists sessions in that workspace. Sessions it starts get an extra config overlay that points omp's default, `tiny`, `smol` and `commit` roles at `ollama/gemma4:latest` (pass `--model provider/id` to the `ompi-e2e` binary to change it), so a test run, auto-titles included, calls no cloud model unless one is picked in the page. The native window, drag and drop, and real dialogs are not covered. Release builds contain none of this.

## How it works

- **One omp process per open session tab**, run as `omp --mode rpc-ui` and owned by Rust (`src-tauri/src/host.rs`). Processes survive webview reloads; unanswered approvals are replayed when the tab reattaches. Idle background sessions are stopped after 10 minutes and resume on demand.
- **Access scopes** (Always ask / Write / Full access) are omp `--config` overlay files ompi writes; omp picks up changes live. "Always allow `<tool>` here" writes a per-workspace overlay.
- **The bridge** (`src-tauri/resources/ompi-bridge.ts`) is a small omp extension loaded into each process. It adds what omp's RPC protocol lacks: plan mode, branching inside a session file, assistant-message edits, labels and a context breakdown. It uses omp internals, so `hello` reports which features the installed omp supports and the UI hides the rest.
- **Artifacts** ([plans/ARTIFACTS.md](plans/ARTIFACTS.md)): the bridge asks omp to write pages, documents, images, tables and programs as single files in the session's `local://artifacts/` (Settings › Appearance › Artifacts turns that off). They show as cards in the chat and open on a stage beside it, with every version omp wrote, read back from the session's transcripts by Rust. Pages run in a sandboxed frame on their own `artifact:` scheme with a CSP of their own: no app commands, no storage that lasts, no network unless you allow a host for that artifact. A page shares the app's main thread, so one that loops freezes ompi until it stops.
- **Rendering**: model output is untrusted. Markdown is rendered without raw HTML, and the webview has a CSP and only the Tauri permissions the app uses (no filesystem access; Rust does all file I/O).

## Window

The overlay titlebar and inset macOS traffic lights come from [tauri-plugin-decorum](https://github.com/clearlysid/tauri-plugin-decorum). `titleBarStyle` is set in `src-tauri/tauri.conf.json`, the plugin and the traffic-light inset in `src-tauri/src/lib.rs`, and the `decorum:allow-show-snap-overlay` permission in `src-tauri/capabilities/default.json`.
