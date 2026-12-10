# W5 — What a project loads — plan

Written 7 December 2026. Status: done, W5.0–W5.3 (§6–§9). Direction: interface first,
commands second (`AGENTS.md`). Backlog: `sidenotes/missing-features.md` §7.10, "What is loaded",
"the largest gap in this area".

## 1. What it is for

omp reads a lot before a session's first word: context files, skills, rules, MCP servers,
extensions, commands, hooks. In its terminal, `/extensions` lists them with where each came from
and whether it is on, and switches them off. In ompi the command answers "only works in the omp
terminal UI", so there is no way to see why a session behaves as it does, or to turn a skill off.

## 2. What omp gives a host

| Need | Where it comes from | Tried? |
|---|---|---|
| The list | Not in RPC. omp's own `/extensions` builds it with `loadAllExtensions(cwd, disabledIds, extensionRoots)` (`modes/components/extensions/state-manager.ts`). An extension can import that module and call it | **Yes** (omp 19.4.8, a throwaway extension in this repo): 98 items in 39 ms, 42 kB without each item's `raw` |
| An item | `{ id: 'skill:ponytail', kind, name, displayName, description?, trigger?, path, source: { provider, providerName, level: 'user' \| 'project' \| 'native' }, state: 'active' \| 'disabled' \| 'shadowed', disabledReason?, shadowedBy? }` (`extensibility/inventory/types.ts`) | Yes |
| Kinds | `context-file`, `skill`, `rule`, `mcp`, `extension-module`, `slash-command`, `prompt`, `instruction`, `hook`, `tool` | This repo gave skills (66 and 1 shadowed), rules (26), extensions (2), MCP servers (2), a context file (1) |
| What is switched off | The `disabledExtensions` setting, a list of item IDs, global (omp's `config.yml`) | **Yes** (§6): written by `omp config set` or by the bridge, it applies to open sessions at once |
| Sources as a whole | `getAllProvidersInfo()` (`discovery`): each source with its name, what it can supply and whether it is on | Yes |
| MCP servers' live state | The session's MCP manager; omp joins it to the rows when it draws them | Not tried |

The import is of omp's internals, like the bridge's context breakdown: `hello` must report
whether it worked, and ompi hides the view when it didn't.

## 3. Design

- **Where:** a fifth tab in the session's side panel, "Loaded", beside Overview, Artifacts, Tree
  and Browser. The list depends on the session's folder and comes from its omp process, so it
  belongs to the session, not to Settings.
- **The bridge** gains `inventory`: the list without `raw`, descriptions cut to 300 characters,
  and `capabilities.inventory`.
- **The list:** grouped by kind in this order: Context files, Skills, Rules, MCP servers,
  Extensions, Commands and prompts, Hooks, Tools. A group shows its count and folds; empty groups
  don't show. A row: name, where it comes from ("this project", "your omp folder", a plugin's
  name), and its state. A shadowed row says another copy of the same name won, and that the
  session still offers this one under a prefixed name (§6). A filter box searches names and
  descriptions.
- **A row opens** its description and path, with "Show in Finder".
- **Switches** (W5.2): a row can be turned off and on. Shadowed rows have no switch. The view
  says the change is for every project and applies at once, open sessions included. ompi writes it
  with its existing `omp_config_set` (`omp config set disabledExtensions -- <JSON list>`), as
  Settings › omp settings does, then reloads the list.
- **`/extensions`** typed in the composer opens the tab instead of the "terminal only" notice; the
  palette gets "Show what this project loads".
- **Loaded when the tab opens**, and again when the session restarts. Nothing polls.

## 4. Decisions (defaults taken; say to change)

| # | Question | Default |
|---|---|---|
| W5.D1 | Where it lives | A "Loaded" tab in the session's side panel. Settings › Projects would need an omp process per project just to list |
| W5.D2 | Switches now, or read-only first | Switches, as W5.2. They are global; a per-project off-list is left out (omp keeps one list) |
| W5.D3 | MCP servers | Listed with their source and state, without a switch here: omp switches them in `mcp.json`, which Settings › MCP servers edits. Live state, reconnect and sign-in are a later item |
| W5.D4 | Reading a context file or skill | "Show in Finder". Showing or editing the file inside ompi is left out |
| W5.D5 | Switching a whole source off (omp's provider switches) | Left out: one item at a time |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W5.0 | Finish the probe: write `disabledExtensions` from the bridge and through `omp config set`; see whether an open session drops the skill or only a new one; what a disabled and a shadowed row look like; a project with its own `.omp/` | Findings in §6 |
| W5.1 | Bridge `inventory` and capability; state; the "Loaded" tab with groups, filter, row details and "Show in Finder" | Contract test for the op; unit test for grouping and source wording; e2e screenshot |
| W5.2 | Switches through `omp_config_set`, with the note that they are global and immediate | e2e: turn a skill off, see it marked off and gone from the open session's `/` menu |
| W5.3 | `/extensions` and the palette action open the tab; `extensions` leaves the TUI-only list | Slash unit test |

## 6. Findings (W5.0, 7 December 2026, omp 19.4.8)

Tried with a throwaway extension in a scratch project, and a scratch omp folder
(`PI_CODING_AGENT_DIR`) so the user's own settings were not touched. The scratch folder had user
skills `alpha` and `shared`; the project had `.omp/skills/shared`, `.omp/skills/beta`, a rule in
`.omp/rules/` and an `AGENTS.md`.

- **Rows:** the project's skills, rule and `AGENTS.md` came back with `level: 'project'`, the
  scratch folder's with `level: 'user'`, and `~/.agents/skills/` from the real home under "Agent
  Dirs (.agent/.agents)". omp does no project trust check: project items always load.
- **Shadowed:** the project's `shared` won; the user's showed as `state: 'shadowed'`,
  `disabledReason: 'shadowed'`, with no `shadowedBy`. **The session still loads it:** the system
  prompt lists both, as `shared` (project) and `agent/shared` (user). "Shadowed" means renamed,
  not left out.
- **Off, from the CLI:** `omp config set disabledExtensions -- '["skill:alpha","skill:beta"]'`
  wrote a YAML list to `config.yml`. Within 2.5 s the open session sent
  `available_commands_update`; its `/` menu and system prompt no longer had `alpha` or `beta`, and
  the rows read `state: 'disabled'`, `disabledReason: 'item-disabled'`.
- **Off, from the bridge:** `cfgDisabledExtensions.set(session.settings, ids)` did the same, and
  also wrote `config.yml`. Either path is global.
- **On again:** setting `[]` from the CLI brought both back to the open session at once. A session
  started with them off had them off.
- **Not tried:** MCP servers, extensions and context files switched off (W5.2 will, in the
  harness); omp's provider switches.

## 7. W5.1 done (7 December 2026)

- **Bridge** (version 8): `hello` reports `inventory`; the `inventory` op calls omp's
  `loadAllExtensions` with the session's off-list and extension lanes and sends each item without
  its `raw` definition, descriptions cut to 300 characters.
- **Wording and grouping:** `utils/omp/inventory.ts`. Sources read "This project", "This project,
  from Claude Code", "Your omp folder", "ponytail plugin" (the package name without its scope),
  "Built into omp", "Your .agents folder", else omp's name for the source.
- **The "Loaded" tab** (`side/LoadedPanel.vue`): filter, read again, groups with counts (Tools,
  Commands and Prompts start folded), active rows first; a row opens its description, why it is
  off or shadowed, its path with `~`, and Show in Finder. It loads when the tab opens and when the
  session restarts.
- **Five tabs in 272 px:** the strip lost its gaps and half its padding, at 12.5 px, to fit with
  about 10 px to spare; narrower, a label shortens with an ellipsis rather than pushing "Loaded"
  off the edge (it did, before).
- **Checked:** unit tests for grouping, filtering, source and state wording; the contract test
  against omp 19.4.8 (8 pass: the op answers, nothing `raw` crosses); in the e2e harness with a
  project skill, rule and `AGENTS.md`, the tab listed them as "This project" beside the plugin's,
  `~/.agents` and omp's built-in rules, and the filter found "british" and "ponytail-gain".
- **Not tried:** Show in Finder in the built app (the harness stands in for it); an item outside
  the home folder, which the opener's scope (`$HOME/**`) will refuse with a toast.

## 8. W5.2 done (7 December 2026)

- **A switch per row** in the Loaded tab writes omp's off-list through the existing
  `omp_config_set` (`omp config set disabledExtensions -- <JSON list>`); the rows then follow the
  list as omp stored it. The bridge's `inventory` (version 9) also returns the list it read.
- **No switch** on a shadowed copy (it shares its ID with the copy that wins), on an item whose
  whole source omp has off, or on an MCP server: omp keeps those in `mcp.json`, which Settings ›
  MCP servers edits; the row says so. W5.D3 now reads that way.
- **Rows sort by name only**, no longer on before off, so a row stays under the pointer when it
  is switched. A note under the filter: "A switch applies to every project, and to open sessions
  at once."
- **Checked:** unit tests for which rows switch, the list arithmetic and the rows following it;
  the contract test (8 pass); in the e2e harness (its own omp folder, so the user's
  `config.yml` was untouched), a project skill switched off left the open session's `/` menu
  and came back when switched on; `AGENTS.md` switched off and on moved Overview's "System
  context" between 1.4k and 1.5k, so context files follow the list too. The harness's off-list
  ended empty.
- **Not tried:** extensions and rules switched off in a session (the rows switch; whether omp
  drops them live wasn't observed).

## 9. W5.3 done (7 December 2026)

- `/extensions` and its alias `/status` are ompi's own commands now (`OMPI_HANDLED`, out of
  `TUI_ONLY`): typed in the composer, they open the Loaded tab instead of the "terminal only"
  notice, and `/extensions` shows in the `/` menu as "Show what this session loads".
- The palette's "This session" group has "Show what this session loads".
- **Checked:** slash unit tests (both route locally, even when omp lists `extensions`; the `/`
  menu order); in the e2e harness, `/ext` offered `/extensions`, sending it opened Loaded with no
  notice, and the palette action opened it from Overview.
