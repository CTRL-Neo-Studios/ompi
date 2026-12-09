# W22 — Finding and installing plugins — plan

Written 9 December 2026. Status: done, 9 December 2026 (§6); the decisions (§4) are the
proposed defaults, which the user agreed to.
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space". The
user put it on the roadmap on 9 December 2026 as "a plugin marketplace", to settle "whether pi
has an official marketplace to offer first, else a known list". Builds on W21 (Settings ›
Plugins: what is installed), which left installing to this item (W21.D3). Backlog:
`sidenotes/missing-features.md` §7.10, the "Plugins" row.

## 1. What it is for

Settings › Plugins shows what is installed and nothing about what could be. To add a plugin the
user finds its name somewhere, opens a terminal and runs `omp plugin install`. W22 puts finding
and installing in the same place as the list, with a warning that says what installing means.

**The question the roadmap left open is answered: pi has an official catalog.**
[pi.dev/packages](https://pi.dev/packages) lists every npm package with the keyword
`pi-package`: 5,905 of them on 9 December 2026, with downloads, author and type (extension,
skill, prompt, theme). Both plugins the user has installed are npm packages of this kind
(`@dietrichgebert/ponytail` is on the catalog's first page), and omp runs them: it reads a
package's `pi` manifest where there is no `omp` one, and has a compatibility layer for pi's
extensions (`extensibility/plugins/legacy-pi-compat.ts`).

omp's own "marketplace" is a second, separate thing: a Git repository with a catalog file in
Claude Code's format. omp ships with none configured; its docs name
`anthropics/claude-plugins-official` (315 plugins). So there are two places to find plugins, and
they install differently:

| | pi's catalog | A marketplace |
|---|---|---|
| What it is | npm packages tagged `pi-package` | A Git repository with a catalog (`marketplace.json`), in Claude Code's format |
| Who lists it | pi, at pi.dev/packages | Whoever owns the repository; the user adds each source |
| Installs with | `omp plugin install <package>` | `omp plugin install <name>@<marketplace>` |
| Becomes | An npm plugin, with W21's features and settings | A marketplace plugin, with a switch |
| Made for | pi (and omp) | Claude Code; omp loads what it understands of it |

## 2. What omp and the catalogs give a host

Probed on 9 December 2026 with omp 19.4.9 in an isolated config folder (`PI_CONFIG_DIR=.omp-e2e`;
the user's plugins weren't touched; the folder is deleted). Details in §6.

| What | How | Found |
|---|---|---|
| Searching pi's catalog | npm's public search, `registry.npmjs.org/-/v1/search?text=keywords:pi-package <words>` | Name, version, description, keywords, publisher, date, links (npm, repository, homepage), monthly and weekly downloads. No key needed. Its `total` (15,092) doesn't match pi.dev's count: **to probe** how to ask for the exact keyword |
| What an npm package adds, before installing | `registry.npmjs.org/<package>/latest` | Its `pi` or `omp` manifest: ponytail's says `skills` and `extensions` |
| Installing an npm package | `omp plugin install <package> --json` | The plugin as W21 lists it; 431 ms for a small one. omp imports and starts each extension to check it, and undoes the install if one fails |
| Adding a marketplace | `omp plugin marketplace add <owner/repo \| URL \| path>` | Text. Clones the repository: 4.0 s and 31 MB for Anthropic's. A repository that isn't there fails with git's words |
| The marketplaces added | `omp plugin marketplace list` | Text only, name and source. The registry file `<config>/marketplaces.json` has more: `name`, `sourceType`, `sourceUri`, `catalogPath`, `addedAt`, `updatedAt` |
| A marketplace's plugins | `omp plugin discover [marketplace]` | Text only: name, version, description. The catalog file at `catalogPath` has the rest: `displayName`, `category`, `author`, `homepage`, `version`, `source` (190 kB for 315 plugins) |
| Installing from a marketplace | `omp plugin install <name>@<marketplace>` (`--dry-run --json` to check first) | Text: "✓ Installed commit-commands from claude-plugins-official (1.0.1)". 50–70 ms when the plugin's files are in the marketplace's own repository (55 of 315), 3.7 s and 11 MB for one fetched from another repository (260 of 315) |
| Installed marketplace plugins | `omp plugin list --json` | `marketplace: [{ id, scope, shadowedBy, entries: [{ version, enabled, installPath, … }] }]`; `enabled` is `null` until switched |
| Refreshing catalogs | `omp plugin marketplace update [name]` | Text; 4.4 s |
| What can be upgraded | `omp plugin upgrade --dry-run` | Text: "All marketplace plugins are up to date", or a line per plugin, "from -> to". Only catalog entries with a `version` are compared (14 of 315 in Anthropic's) |
| Removing | `omp plugin uninstall <id> --json`; `omp plugin marketplace remove <name>` | Removing a marketplace leaves its installed plugins installed |
| A warning about trust | Nothing: neither omp's CLI nor its `/marketplace` says anything before installing | ompi's to write |

Two things to design around:

- **`name@marketplace` with a marketplace omp doesn't know is read as an npm package** with a
  version tag (`nope@nowhere` went to npm: "failed to resolve"). ompi sends only ids built from
  a catalog it has just read.
- **Installing already runs the plugin.** omp starts an npm plugin's extensions to check them, so
  the warning comes before the install, not before the switch.

## 3. Design

| What | Level | Where |
|---|---|---|
| Plugins that could be installed | Reference, asked for | Settings › Plugins › Find |
| What installing a plugin means | Needs the user | A dialog before every install, in the way of the click |
| An install, a catalog being fetched | Live | On the row or the source it is about, while it runs |
| An install that failed | Needs the user | On the row, in omp's words, until dismissed |
| Updates found | Reference | A count on Settings › Plugins › Installed, after the user asked for a check |

### 3.1 Two parts of one section

Settings › Plugins gets two parts, **Installed** (W21, as it is) and **Find**. Find has a search
box, a choice of where to look, and results.

### 3.2 pi's catalog

- The first place to look, with no setup. Typing searches npm for `pi-package` packages; with
  nothing typed, the most downloaded.
- A result: name, description, who published it, downloads a month, when it was last published,
  links to its npm page and repository (opened in the user's browser), and **Install**. One that
  is installed says so and opens its row in Installed.
- Not every pi package works in omp. omp checks an extension as it installs and undoes the
  install if the extension fails; the row then shows what omp said.
- **Install by name or address…**: a field for an npm name, a GitHub `owner/repo` or a Git URL,
  for what search doesn't find. The same warning.

### 3.3 Marketplaces

- A list of the sources added, each with when its catalog was fetched, **Refresh** and
  **Remove** (which says that its installed plugins stay).
- **Add a source…**: an `owner/repo`, a URL or a folder. With none added, Anthropic's official
  one is offered by name, one click to add, with a line saying it is made for Claude Code.
- A source's plugins: name, description, category, author, homepage, **Install**. A filter by
  category. A result says where its files come from: this repository, or another one (named).
- What omp doesn't run of a Claude Code plugin is said where ompi can see it (§6: Claude Code's
  `hooks/hooks.json`; **to probe** in a session).
- Installed marketplace plugins, which W21 shows with a switch only, get their description from
  the catalog, **Upgrade** and **Remove…**.

### 3.4 The warning

Before every install, a dialog with:

- **What it is and where it comes from**: the package and its publisher on npm, or the repository
  and commit a marketplace points at.
- **What it adds**, where that can be known beforehand (an npm package's manifest; a
  marketplace plugin whose files are already fetched): skills, commands, extensions, tools,
  hooks, MCP servers.
- **What that means**, in plain words: a plugin's extensions, tools, hooks and MCP servers are
  programs that run on this computer as the user, can read and change files, and see the
  conversations; its skills and commands are instructions omp follows. Nobody at omp or ompi
  has looked at it. Installing runs it once to check it.
- **Install** and **Cancel**, Cancel the default. No "don't ask again".

### 3.5 After an install, and updates

- The plugin shows in Installed; open sessions load it as after any change (W21 §3.3), with the
  restart line when it has extensions or tools.
- **Check for updates** on Installed: refreshes the marketplaces' catalogs and asks npm for each
  npm plugin's newest version, then marks the rows that are behind. Nothing checks by itself.
- `/marketplace` typed in the composer opens Find.

## 4. Decisions (taken 9 December 2026: the defaults, as proposed)

| # | Question | Taken |
|---|---|---|
| W22.D1 | Which place comes first | pi's catalog, built in; marketplaces second, added by the user, with Anthropic's official one offered but not added. The other way: marketplaces only, as omp's own `/marketplace` does, which leaves out where the user's plugins came from |
| W22.D2 | Where it lives | Settings › Plugins, as a second part beside Installed. The other way: a window or dialog of its own |
| W22.D3 | How pi's catalog is searched | ompi asks npm's registry itself, from Rust (`reqwest`, already used); what is typed goes to npm, nothing else does. The other way: no search in ompi, a link to pi.dev/packages and Install by name |
| W22.D4 | The warning | Before every install, with no way to turn it off. The other way: once per source, or once ever |
| W22.D5 | Reading marketplaces | Rust reads omp's registry and catalog files (the layout omp documents) for the lists, since the CLI prints only names and descriptions as text; adding, refreshing, removing and installing go through the CLI. The other way: the bridge importing omp's `MarketplaceManager`, which needs a session and omp's internals |
| W22.D6 | Scope | Installed for the user, everywhere, as W21.D7. The other way: a marketplace plugin for one project, which needs a session's folder |
| W22.D7 | Updates | A Check for updates button; nothing in the background (as W21.D6). omp's own `marketplace.autoUpdate` stays as the user has it |
| W22.D8 | Plugins that don't fit omp | Shown like any other; a failed install shows omp's words, and what omp won't run is said where it can be seen beforehand. The other way: hide what might not work, which can't be known without trying |
| W22.D9 | Trying other people's plugins in W22.0 | Installing a package runs its code on this Mac, even in the isolated folder. The probe installs only packages the user names or agrees to (proposed: the catalog's five most downloaded and one already installed). The other way: no compatibility probe; find out as the user installs |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W22.0 | Probe: (a) npm search: asking for the exact keyword, paging, sorting by downloads, limits; (b) with the user's word (D9), install the agreed packages in the isolated folder: how many install and load in a session, how long, and how omp words a failure; (c) Claude Code plugins in a session: what the Loaded view shows for one with commands, one with an MCP server, one with only `hooks/hooks.json`; (d) `omp plugin upgrade` of a marketplace plugin and `--force`: their output; (e) drawing 315 results: time and long frames | Findings in §6; D8 worded from what was seen |
| W22.1 | Find, pi's catalog: Rust `plugin_search` and `plugin_package` (npm), `plugin_install`; the Find part, results, the warning, Install by name or address | Rust tests for the query and the parsing against saved replies; e2e: search, the warning, cancel installs nothing, install shows in Installed and in an open session's Loaded view; a failing install shows omp's words |
| W22.2 | Marketplaces: Rust reads the registry and catalogs; add, refresh, remove; a source's plugins; install; marketplace rows in Installed with description, Upgrade and Remove | Rust tests for the registry and catalog readers (a saved catalog; a broken one); e2e with a local folder as a source: add, browse, install, upgrade, remove, remove the source |
| W22.3 | Check for updates; `/marketplace` from the composer; README, the backlog's row | Unit tests for "which rows are behind"; e2e: an older version installed shows as behind; docs read against the app |

## 6. Findings

- **pi's catalog (9 December 2026).** pi.dev/packages: "Extensions, skills, prompt templates,
  and themes published to npm", 5,905 packages, installed with `pi install npm:<package>`. npm's
  search answers `keywords:pi-package` with each package's metadata and downloads, with no key.
  `@dietrichgebert/ponytail`'s `latest` on npm has `pi: { skills, extensions }` and no `omp`
  field, and it runs in omp today.
- **Marketplaces, probed.** Adding `anthropics/claude-plugins-official`: 4.0 s, a 31 MB clone,
  315 plugins (122 development, 70 productivity, 38 database, 22 monitoring, 18 security, …);
  sources: 55 inside the repository, 161 a Git URL, 99 a folder of another repository; 14 have a
  `version`, 14 a `displayName`. Installs: `commit-commands` 50 ms (version 1.0.1), `context7`
  70 ms (version "0.0.0": none declared), `ai-plugins` from its own repository 3.7 s and 11 MB
  (version "2de0088", its commit). An install puts the plugin under
  `plugins/cache/plugins/<marketplace>___<plugin>___<version>` and links it into
  `plugins/node_modules`. Installing again fails: "already installed. Use force option to
  reinstall". `--scope project` from outside a project fails: "project-scoped install requires
  running inside a project directory". `omp plugin features` doesn't know a marketplace plugin.
- **What omp loads of a Claude Code plugin.** `discovery/claude-plugins.ts` loads skills,
  rules, slash commands, tools, MCP servers and hooks from `hooks/pre` and `hooks/post`. Claude
  Code keeps its hooks in `hooks/hooks.json` (`security-guidance` has only that), which that
  loader doesn't read. In Anthropic's own 40 plugins: 18 have skills, 13 commands, 10 agents, 8
  hooks, 2 an MCP file. Seen in a session (W22.0 (c)): `commit-commands` and a local test
  plugin's commands showed in the Loaded view as `commit-commands:commit` and `hello-cmds:hello`
  ("A Claude Code plugin"); a plugin with only `hooks/hooks.json` added nothing.
- **No warning anywhere in omp** before an install (searched its CLI and `/marketplace`).
- **W22.0 (a), npm's search.** `text=keywords:pi-package <words>` returns only packages with
  the keyword, by relevance and use; `size` up to 250 a page, `from` to page. Its `total` stays
  15,092 whatever the words, so ompi pages by "a full page came back".
- **W22.0 (b), pi's most used packages in omp (with the user's word).** Installed in the
  isolated folder: `billion-context` (3.2 s), `modern-web-guidance` (0.6 s) and
  `@dietrichgebert/ponytail` 5.3.3 (0.3 s) installed and loaded; `pi-mcp-adapter`,
  `pi-web-access` and `pi-subagents` were refused and undone: each imports
  `@earendil-works/pi-tui`, "which omp no longer provides: its component API was replaced by the
  reactive @oh-my-pi/pi-tui". All three, and none of the others, list that package among their
  dependencies on npm, so the warning says so before an install (`usesPiTui`). In the e2e run,
  `@reddb-io/red-skills-internal` installed but its skills didn't show in a session; its
  manifest names them with a glob (`./skills/maintainer/*/SKILL.md`), which omp seems not to
  expand [inference].
- **W22.0 (d), upgrades.** `omp plugin upgrade --dry-run` prints "[dry-run] Would upgrade
  `id` (user): 1.0.0 -> 1.1.0" per plugin, or "All marketplace plugins are up to date". A
  catalog's new `version` wasn't enough for a local test plugin: omp compared what the plugin's
  own `plugin.json` said, and saw the change only when that said 1.2.0 too. `upgrade <id>` and
  `install --force` answer in text.
- **W22.0 (e), long catalogs.** Find shows 60 rows at a time with "Show more"; Anthropic's 315
  weren't drawn at once, so not timed.
- **W22.1–W22.3, built.** Rust `market.rs`: npm search and package (with `reqwest`, as the MCP
  test does), install through omp's CLI, the marketplaces read from omp's `marketplaces.json`
  (found beside the plugins folder `omp plugin doctor` names) and their catalogs, with what a
  plugin kept inside its marketplace adds read from its folder; add, fetch again, remove,
  upgrade; and `updates` (catalogs fetched again, then omp's dry run, and npm's newest for each
  npm plugin that isn't a link). Unit tests: search rows, a package's parts and the pi-tui
  mark, npm names, upgrade lines, a catalog on disk. omp's failures now keep their reason (the
  lines after the first), which an install puts there. Settings › Plugins has Installed and
  Find; the warning is `PluginInstallDialog.vue`; `/marketplace` opens Find. e2e in the harness,
  in the isolated folder: Check for updates (1.1 s) marked ponytail 4.9.0 → 5.3.3 and a
  marketplace plugin 1.1.0 → 1.2.0, and Upgrade brought both up; search; the warning for
  `pi-mcp-adapter` named its publisher and size and said omp would refuse it, Cancel installed
  nothing, Install showed omp's whole refusal on the row; a skills package installed from the
  warning; Anthropic's marketplace added from its one-click offer (4.1 s), 315 plugins with a
  category filter (38 in database); `security-guidance`'s warning said its hooks won't run;
  `commit-commands` installed and its commands reached a session's Loaded view; Fetch again;
  removing a marketplace kept its plugins; a marketplace plugin removed from Installed;
  `/marketplace` opened Find. Not seen after its last fix: the warning's sentence about a
  marketplace plugin, and "Nothing omp loads." for one that adds nothing omp reads.

**Not in W22:** publishing a plugin or a marketplace; ratings and reviews; installing for one
project (D6); checking for updates in the background (D7); writing plugins (W24).
