# W27 on Windows: a brief for the agent on the user's PC

Written 10 December 2026, for an agent working in this repository on the user's Windows PC,
beside another agent on macOS. Read `AGENTS.md`, then `plans/W27-windows.md` (the plan; §2 is
what reading the code found, §6 what was seen). This file says what the user saw, what is known
about it, and what is yours to do.

## What the user saw on Windows

1. Every project's name in the sidebar is its whole path (`C:\path\to\project`) instead of the
   folder's name.
2. Many sessions titled "Untitled" appear under projects that already had sessions. Opening one
   says ompi's extension didn't load into omp ("ompi's extension didn't load into omp, so ompi
   can't work with this session", "A plugin didn't load … ompi-bridge.ts … cannot find
   module"), and the session then disappears from the sidebar. The log has "session process
   exited before replying", "session process is gone", "Agents won't show live". Every session
   opened gives the same plugin error.

## What is known

- **Issue 1 is W27.2's**, and the macOS agent does it: `useWorkspaces.ts:138` names a project
  `path.split('/')…`, which on a `\` path is the whole path. Don't fix it here (see
  "Who edits what").
- **The bridge loads on Windows when the file is there.** CI's Windows job started omp with
  `-e D:\a\ompi\ompi\src-tauri\resources\ompi-bridge.ts` and the bridge answered with every
  capability; so did the host test `a_real_omp_starts_a_session_with_the_bridge`. Its imports
  are `node:*` and dynamic `@oh-my-pi/*` ones, which resolve inside omp.
- **The first `ompi-windows-debug` build shipped `ompi.exe` alone.** A debug build loads the
  bridge from `resources\ompi-bridge.ts` beside the exe (`commands.rs` `bridge_path`), which
  that download lacked. If the user ran that build, omp was handed a file that doesn't exist,
  which fits "cannot find module". Builds from commit "ci: Ship the bridge beside the Windows
  debug build" on include it. An installed alpha.2 should have it under its install folder;
  whether it does is not known.
- "Untitled" is the sidebar's word for a session with no title (`AppSidebar.vue`, `r.label ??
  'Untitled'`). Why sessions that had titles show none, and why a row goes after a failed open,
  is not known.

## What is yours

In this order. Write what you find in `plans/W27-windows.md` §6.5, as findings: what was run,
what was seen, the exact text.

1. **Which build, and the bridge's path.** Ask the user which build showed issue 2 (the
   installed alpha.2, or the downloaded debug exe). With a session open, read omp's command line:
   `Get-CimInstance Win32_Process -Filter "Name='omp.exe'" | Select CommandLine`. Check that the
   `-e` file exists. Then the whole error text from the session's message and from
   `%LOCALAPPDATA%\dev.ctrlneo.ompi.app\logs\ompi.log`.
2. **If the file exists and still doesn't load**, reproduce without ompi:
   `omp --mode rpc-ui -e <that path>` in a project folder, and send `/extensions` or watch
   stderr; compare with the same path copied to a folder without spaces. Fix the cause where it
   lives (the host's arguments in `host.rs` / `commands.rs`, or the bridge), with a test where
   one can run on Windows.
3. **The Untitled sessions.** List `%USERPROFILE%\.omp\agent\sessions\` (or the folder
   `omp config path` names, plus `\sessions`): its folder names, and the first two lines of a
   few `.jsonl` files that showed as Untitled. Compare with what ompi lists (`sessions.rs`
   `list`, `meta`; grouping in `app/utils/sessions.ts`). Say why they have no title, whether
   they are sessions the user made or files ompi made (a failed open starts a new session), and
   why one goes away when opened. Fix what is in `src-tauri/src/sessions.rs` / `watch.rs`; what
   is in the page's path code, describe for the macOS agent.
4. **Path spellings** for W27.2: from a real turn, how paths arrive in tool calls (`read`,
   `edit`), in `@` results, in the git panel, in a dropped file's path, and in Settings › Memory.
   A table of examples is enough.

## Who edits what

Both agents push to `w27`. Pull with `git pull --rebase` before you start and before each push;
keep commits small, one subject each.

| | Files |
|---|---|
| Yours | `src-tauri/src/**` except `omp.rs`'s finding of omp (done in W27.1, §6.6), `src-tauri/resources/ompi-bridge.ts`, `test/**`, `plans/W27-windows.md` §6.5 |
| The macOS agent's (W27.2) | `app/**` path handling: the 19 files of the plan's §2.3, and the new `app/utils/paths.ts` |
| Ask first | `tauri.conf.json`, `capabilities/`, `.github/workflows/`, anything in `app/` outside paths |

## Running it on Windows

- Needs Git, bun (the version in `package.json`), Rust with the MSVC toolchain and Visual
  Studio's C++ build tools, and omp (`irm https://omp.sh/install.ps1 | iex`) with a model.
- `bun install`, then `bun run tauri dev`. To keep its data apart from the installed alpha.2,
  write `{"identifier":"dev.ompi.w27"}` to `$env:TEMP\w27.json` and add
  `--config $env:TEMP\w27.json`; its log is then
  `%LOCALAPPDATA%\dev.ompi.w27\logs\ompi.log`.
- Checks after a change: `bun run typecheck`, `bunx eslint .`, `bun test ./app ./test`,
  `cd src-tauri; cargo test`, and with omp set up
  `$env:OMPI_REAL_OMP=1; cargo test a_real_omp`.

Failing on Windows before you start, known (plan §6.1); don't chase them, W27.4 does:
`test/fake-omp.test.ts` (5), the 15 `host_tests` that start the fake omp by its `#!` line,
`omp::tests::input_reaches_stdin_and_ends`, `omp::tests::sources_are_named_by_where_omp_lives`,
`made::tests::a_made_plugin_is_read_and_removed_only_inside_the_root`,
`sessions::tests::a_worktree_session_names_its_checkout_and_branch_and_a_moved_file_is_found`.

## The house rules that matter here

- The smallest change that fixes the cause; no new dependencies; known limits marked with a
  `ponytail:` comment.
- TypeScript: two-space indent, no semicolons, single quotes. Rust: as the file around it.
- What the user sees follows `AGENTS.md`'s "What earns space": a failure shows in the
  conversation, a click's answer is a toast, the rest goes to the log.
- Plans are plain declarative prose: what is, what was seen, what was decided.
