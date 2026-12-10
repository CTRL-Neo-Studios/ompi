# W21 — Plugins — plan

Written 9 December 2026. Status: done, 9 December 2026 (§6); the decisions (§4) are the
proposed defaults, which the user agreed to.
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space". The
user put it on the roadmap on 9 December 2026: an interface for omp's plugins, which omp has
from pi. Backlog: `sidenotes/missing-features.md` §7.10, the "Plugins" row. W22 (a plugin
marketplace) and W24 (Creator Mode) come after it and build on it.

## 1. What it is for

A plugin is a package that adds to omp: extensions, tools, hooks, slash commands, skills, rules,
MCP servers. The user has two installed today (`@dietrichgebert/ponytail` 4.9.0 and
`pi-opencode-session-import` 0.1.0). omp manages them with `omp plugin` in a terminal and
`/plugins` in its own TUI. In ompi, `/plugins` and `/reload-plugins` go to omp as typed and come
back as text, and nothing in the app says which plugins there are, whether they are on, or what
they can be set to.

The Loaded view (W5) already lists what a session loaded, plugins' skills and extensions among
them, under the plugin's name. It answers "what is in this session"; W21 answers "what have I
installed, and how is each set".

## 2. What omp gives a host

Probed on 9 December 2026 with omp 19.4.9, on a throwaway plugin linked into an isolated config
folder (`PI_CONFIG_DIR=.omp-e2e`, so `~/.omp-e2e/plugins`; the user's own plugins weren't touched).
Every call took 44–67 ms.

| What | How | Found |
|---|---|---|
| Installed plugins | `omp plugin list --json` | `{ npm: [...], marketplace: [...] }`; each npm one: `name`, `version`, `path`, `manifest` (its `extensions`, `skills`, `features`, `settings`), `enabledFeatures` (`null` is the defaults), `enabled`. No description: the package's own `description` isn't in the manifest |
| On and off | `omp plugin enable` / `disable <name> --json` | `{"disabled":"w21-probe"}`. Marketplace plugins take `name@marketplace` and a scope |
| Features | `omp plugin features <name> --json`, `--set a,b` | `{ plugin, enabledFeatures, availableFeatures }`. With `--set`, a "✓ Updated features" line comes before the JSON on stdout |
| Settings | `omp plugin config list <name> --json`; `config set <name> <key> <value>`; `config delete` | `{ settings, schema }`; a schema entry has `type` (`string`, `number`, `boolean`, `enum`), `description`, `default`, `min`/`max`/`step`, `values`, `secret`, `env`. `set` answers in text, not JSON; a value outside an enum exits 1 with "Must be one of: low, high" |
| Health | `omp plugin doctor --json` (`--fix` to repair) | A list of `{ name, status: ok \| warning \| error, message }`; a plugin's message is "v0.1.0 - <its description>" |
| Upgrade | `omp plugin upgrade <name>` | Text. A linked plugin: "linked from a local path; there is nothing to upgrade", exit 1 |
| Remove | `omp plugin uninstall <name>` | Not probed (needs an installed one) |
| Install | `omp plugin install <npm or git spec>` | Not probed; runs `bun install` inside omp, takes seconds, can roll back |
| Marketplaces | `omp plugin marketplace list` | Text only, even with `--json`: "No marketplaces configured". W22's |
| What reaches open sessions | `/reload-plugins` over RPC reloads skills, slash commands, task agents and MCP servers; extension hooks and tools change only when omp restarts (omp's own words) | **To probe** (W21.0): whether a switch reaches an open session through `/reload-plugins` |

ompi already runs omp's CLI with no session and reads its JSON (`omp_json` in
`src-tauri/src/commands.rs`, used for `omp models`, `omp usage`, `omp stats`). Plugins are the
user's (`~/.omp/plugins`), not a session's, so none of this needs an omp process running.

## 3. Design

| What | Level | Where |
|---|---|---|
| The installed plugins, each with its switch, version and what it adds | Reference | Settings › Plugins |
| A plugin's features and settings | Reference, asked for | The plugin's row, opened |
| An action running (upgrade, remove, a check) | Live | On the row it is about, while it runs |
| An action that failed; a check that found a problem | Needs the user | On the row, in omp's words, until dismissed or fixed |
| Open sessions still running a plugin's old extensions or tools | Needs the user | One line at the top of Settings › Plugins, with Restart them; nothing in the conversation |

### 3.1 The list

- A section in Settings, "Plugins", between "MCP servers" and "omp settings". A row: the plugin's
  name (a scope like `@dietrichgebert/` dimmed), its version, its description (from its
  `package.json`, which Rust reads at the row's `path`), what it adds as small words (skills,
  extensions, tools, commands…), and a switch.
- Marketplace plugins in the same list, with their marketplace's name; the switch works the
  same way. There are none to test until W22.
- Empty: "No plugins installed. Plugins add skills, tools and commands to omp." (Wording
  settled in W21.1; finding plugins comes with W22.)

### 3.2 A plugin, opened

- **Features**, when it declares any: a checkbox each, with its description, the defaults marked
  until the user changes one.
- **Settings**, when it declares any: a field per key from its schema: text, number (with its
  limits), switch, or a menu for an enum. A secret is a password field; one with an `env`
  fallback says which variable it falls back to. omp's refusal ("Must be one of…") shows under
  the field.
- **Where it lives** (Show in Finder), **Upgrade**, **Remove…** (asks first; says what goes with
  it), and **Check** (`doctor` for this plugin; Fix when it offers one).

### 3.3 When a change applies

omp reloads skills, commands, agents and MCP servers on `/reload-plugins`; extensions and tools
change only when its process restarts. After a change ompi sends `/reload-plugins` to every open
session that is idle (and to a busy one when its turn ends), then, when the plugin has
extensions or tools, shows the one line: "Open sessions keep this plugin's old extensions until
they restart." with **Restart them**, which restarts the idle ones (stop, then start again on the
same session file) and the others as their turns end.

### 3.4 From the composer

`/plugins` typed in the composer opens Settings › Plugins, as `/extensions` opens the Loaded view
(W5). `/reload-plugins` stays a command sent to omp. In the Loaded view, a plugin's name on a
row opens its row in Settings › Plugins.

## 4. Decisions (taken 9 December 2026: the defaults, as proposed)

| # | Question | Taken |
|---|---|---|
| W21.D1 | Where plugins live | Settings › Plugins: they are the user's, for every project, and need no session. The other way: a view in the session's sidebar, beside Loaded, which ties them to one session that doesn't own them |
| W21.D2 | How ompi talks to omp | omp's CLI with `--json` from Rust, as for models, usage and stats; after a change, the list read again rather than trusting what the change printed (some answers are text, `features --set` mixes both). The other way: the bridge importing omp's `PluginManager`, which needs a session and couples ompi to omp's internals |
| W21.D3 | Installing | Not in W21: installing goes with finding plugins and with its trust warning, in W22. The other way: an "Install from npm or git…" field now, with the warning written here |
| W21.D4 | Linking a local folder (`omp plugin link`) | Not in W21; it is how someone writes a plugin, so it belongs to W24 (Creator Mode) |
| W21.D5 | Applying a change to open sessions | `/reload-plugins` sent by itself; restarting sessions for extensions and tools only on the user's click (§3.3). The other way: restart idle sessions without asking, which drops nothing but surprises |
| W21.D6 | Upgrades | An Upgrade button per plugin, which says what changed or that it was already the newest; no check for new versions in the background. The other way: look for new versions when Settings opens (npm and git lookups, seconds each) |
| W21.D7 | Project plugins (`<project>/.omp/plugins`) | Not listed: the CLI runs outside any project and sees the user's. The Loaded view already shows what a project's plugins add to a session. The other way: run the CLI in each known project's folder |
| W21.D8 | Secrets in settings | A password field; ompi never shows a stored secret again, only that one is set. The other way: a reveal button |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W21.0 | Probe: (a) whether `/reload-plugins` over RPC makes an open session drop a disabled plugin's skill, and keep its extension until restart; (b) `uninstall` and `upgrade` of an npm plugin in the isolated folder: their output, time and failure modes; (c) `doctor --fix`: what it changes; (d) `config get` of a secret: whether omp prints it | Findings in §6; D5 and D8 confirmed |
| W21.1 | Rust: `plugin_list` (the list with each package's description), `plugin_enable`, `plugin_features`, `plugin_config` (list, set, delete), `plugin_doctor`, `plugin_upgrade`, `plugin_uninstall`, all through omp's CLI. Settings › Plugins: the list, switches, a plugin opened with features and settings, Check, Upgrade, Remove | Rust tests for argument building and output parsing; e2e in the harness with a linked test plugin: switch off and on, a feature, each kind of setting, a refused value, Check |
| W21.2 | Applying changes: `/reload-plugins` to open sessions, the restart line and Restart them; `/plugins` from the composer; the Loaded view's link | e2e: a skill of a disabled plugin leaves an open session's Loaded view; the restart line appears for a plugin with an extension, and Restart them restarts an idle session |
| W21.3 | Docs: README, the backlog's Plugins row, Settings › Shortcuts if a key is added | Docs read against the app |

## 6. Findings

- **The CLI, probed (9 December 2026, omp 19.4.9).** See §2. Everything answered in under 70
  ms but `install` (431 ms) and `upgrade` (151 ms). `list`, `link`, `features`, `config list`,
  `config get`, `enable`, `disable`, `uninstall`, `upgrade` (of an npm plugin) and `doctor` print
  JSON with `--json`; `config set` and `marketplace list` print text; `features --set` prints a
  line of text and then JSON. Failures go to stderr ("✘ Failed to enable nope: Error: …") with
  exit 1. `--` before a value works (`config set p count -- -1`). The plugins folder follows
  `PI_CONFIG_DIR`, not `PI_CODING_AGENT_DIR`, so the test harness's omp loads the user's own
  plugins unless `PI_CONFIG_DIR` is set, as the harness's start line does.
- **W21.0 (b)–(d).** `uninstall` of an npm plugin answers `{"uninstalled": name}`; of a linked
  one it removes the link and leaves the folder. `upgrade` answers `{ upgraded, from, to,
  changed }`; a linked plugin fails with "linked from a local path; there is nothing to
  upgrade". `doctor --fix` takes no `--dry-run`; in the harness it created the missing
  `package.json` its check had warned about. omp keeps a secret setting in the clear in
  `omp-plugins.lock.json` and `config get` prints it, so the host leaves secret values out of
  what it hands the page (D8).
- **W21.0 (a), reaching open sessions.** omp's `/reload-plugins` over RPC prints a line in the
  conversation, so the bridge does what it does without one: `plugins.reload` clears omp's
  plugin caches (`discovery/helpers`) and calls the session's `refreshSkillsAndCommands`
  (bridge version 19, capability `plugins`; the contract test calls it). In the harness, a
  linked plugin's skill left an open session's Loaded view when the plugin was switched off and
  came back when it was switched on.
- **W21.1–W21.2, built.** Rust `plugins.rs` runs `omp plugin` in the agent folder (as
  `ompcfg.rs` runs `omp config`), reads each package's description, and reads the list or the
  settings again after a change; unit tests cover its error text, the names it refuses (a leading
  `-`), the descriptions and the secrets left out. Settings › Plugins (`PluginsSection.vue`, the
  helpers in `utils/omp/plugins.ts`, unit-tested) and `usePluginChanges` (reload every running
  session; the restart line; Restart them). `/plugins` bare opens the section; the Loaded view
  has "Plugin settings" on a plugin's items and reads again after a change. e2e in the harness
  with two linked plugins (skills with features and five kinds of setting; an extension):
  switches both ways; a feature turned on; "count" 99 refused with omp's "Must be <= 9" under
  the field, then 5 stored as a number; a secret stored and shown only as "Stored; type to
  replace"; a boolean stored; Upgrade of a linked plugin showed omp's refusal on its row; Check
  found the folder's missing `package.json` and "Let omp fix these" fixed it; Remove asked, then
  took the extension plugin out and left its folder. Switching the extension plugin raised the
  restart line, and Restart them restarted all three open session processes once (new process
  IDs, steady after). A first try earlier showed the same process IDs afterwards, with no error
  then shown (the button now reports a failure); it didn't happen again and is unexplained. Not
  run: the enum menu (it saves through the same call as the others), marketplace plugins (none
  to install before W22), Show in Finder (not in a browser).

**Not in W21:** finding and installing plugins, and marketplaces (W22); writing a plugin and
linking a local folder (W24); project plugins (D7); a plugin's own interface inside ompi (W24).
