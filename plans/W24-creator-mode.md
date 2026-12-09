# W24 — Creator Mode — plan

Written 9 December 2026. Status: done 9 December 2026; the decisions as proposed (§4), the
user's word given.
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space". The
roadmap's words: "Creator Mode, after DeepSeek Harness's: the user has omp make plugins for
their own harness, as pi means them to; and since they are made from ompi, with the matching
interface in ompi." Three things were to be researched: DeepSeek Harness's mode, pi's plugin
model, and how a plugin could bring interface into ompi. §2 is that research.

## 1. What it is for

pi's own advice is: "Ask Pi to build what you want, or install a package that does it your
way." ompi has the second half (W21, W22). The first half works today only by hand: the user
asks omp for an extension, omp writes a file somewhere, the user links it from a terminal,
restarts the session, and what they get is a slash command or a tool. Nothing of it shows in
ompi except a generic tool card.

Creator Mode is the first half, in the interface: the user says what they want their harness to
do, omp writes it as an ordinary omp plugin, ompi offers it to be turned on, loads it into the
conversation it was made in, and shows what it adds. A plugin made this way can also bring a
view of its own into ompi.

## 2. What there is to build on

### 2.1 DeepSeek Harness's Creator Mode

Read on 9 December 2026 from its repository's design note, its inspection tool's README, its
published demo prompts and one outside guide. DeepSeek Harness was not installed or run.

| What | How it works there | Source |
|---|---|---|
| What it is | A mode picked from the mode menu when a conversation starts. It has the standard tools plus two things: a read-only tool to look up the running app's own interfaces (`cordis_inspect`), and the plugin manager as a tool (`install_bundle`). A shipped skill holds the plugin-writing guide | [design note](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-09-16-creator-persistent-plugin-management.md), [inspection tool](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/extensions/tool-cordis/README.md) |
| How a plugin is made | The agent writes a package as files in the workspace, then installs it through the plugin manager. "A working first version is installed before optional visual refinement" | design note |
| Who installs | The agent. Installing is gated: it needs full access, or the user's approval for that one call, because "profile changes can load code with host permissions and affect other sessions" | design note |
| When it takes effect | A new plugin loads into the running app at once; replacing an installed one needs a restart. The agent "reports saved state separately from activation and verifies the requested capability" | design note |
| Interface | A plugin has a host part and a client part; the client part is code that runs inside the app's own page. The demos add a left-sidebar entry, a right-sidebar reader, a workbench opened from a conversation, and one that restyles the whole app | [demo prompts](https://cdn.deepseek.com/harness/dsh-creator-mode-prompt-collection-en.html) |
| What it costs | Plugins last and reach every conversation. Their host code is not sandboxed; plugin interfaces may break with app updates (developer preview) | [guide](https://offloop.org/learn/deepseek-harness-creator-mode), secondary |

What carries over: a mode in the mode menu; the agent reads the running harness's own
documentation before writing; a working first version first; turning on is a guarded step; the
agent checks the result. What does not: DeepSeek Harness is built so that every part is a
plugin loaded into one process and one page. ompi is a window onto omp processes, one per
session, and its page holds the key to the whole app.

### 2.2 What pi and omp give

Read in omp 19.4.8's docs and source and omp 19.4.9's help on 9 December 2026; W21 and W22
probed the plugin CLI. Nothing new run yet (W24.0).

| Question | What omp does | Where |
|---|---|---|
| What a plugin is | A folder with a `package.json` whose `omp` (or `pi`) key names its extensions, commands, tools, features and settings; skills and the rest sit beside them | `extensibility/plugins/types.ts`, W21 §2 |
| What an extension is | A TypeScript file that exports a function taking `pi`. With it: tools the model can call, slash commands, handlers on session and tool events (which can block a tool call), model providers, questions to the user, and a bus shared by all loaded extensions (`pi.events`) | `docs/extensions.md` |
| Does omp know how to write one? | Its docs ship inside it and the model can read them (`omp://`), for the version that is running | omp's prompt, `prompts/internal-urls/omp.md` |
| Using a local folder as a plugin | `omp plugin link <folder>`: listed, switched, configured and removed like an installed one; removing takes the link away and leaves the folder | W21 §6 |
| Reaching an open session | Skills, commands, agents and MCP servers reload (`/reload-plugins`, ompi's `plugins.reload`). A source omp newly discovers is imported into the live session. A module already loaded is "never unloaded or re-evaluated": an edited extension needs a new process | `docs/extension-loading.md`, W21 §6 |
| When an extension fails | It is reported for that file and the others still load; over RPC an `extension_error` frame names the file, the event and the error. ompi does not read that frame today | `docs/rpc.md`, `modes/rpc/rpc-mode.ts` |
| An extension's interface in a terminal | Renderers for its tools and messages, overlays, widgets, composer hooks, drawn with omp's terminal UI library | `docs/extensions.md` |
| An extension's interface over RPC | Questions (`select`, `confirm`, `input`, `editor`, `form`), notices, status texts and widget lines reach the host. Renderers and overlays do not: "Terminal-only UI features are unsupported" | `docs/rpc.md` |

### 2.3 What ompi has

| What | State |
|---|---|
| Modes | Build and Plan built in; custom modes are instructions joined to omp's prompt, with an optional model. A mode is picked by the composer (`utils/modes.ts`, the bridge's mode route) |
| Plugins | Settings › Plugins lists, switches, configures, upgrades and removes (W21); Find installs after a warning (W22); a change of extensions or tools raises "Restart them" |
| What a plugin shows today | Its commands in the slash menu; its tools as generic cards; its questions as dialogs in the conversation; status texts and widget lines by the composer; its items in the Loaded view |
| Pages | An artifact page runs in a frame that can't reach ompi (`sandbox="allow-scripts"`), served by ompi's own page server with a policy that allows no network unless the user allows a host (`src-tauri/src/pages.rs`). ompi already posts messages into it |
| Sidebar tabs | Artifacts and browser pages open as tabs in the session's sidebar (W20) |
| A folder ompi makes for a conversation | W23's "No project" |

Three consequences:

- **A made plugin should be an ordinary omp plugin**, linked from a folder. Then W21 already
  lists, switches and removes it, it works in omp's terminal too, and it can be shared later
  the way any pi package is.
- **Loading means starting the session's process again.** ompi does that already when a
  session has been idle; the conversation continues from its file.
- **A plugin's interface in ompi can't be omp's terminal one**, which doesn't cross RPC, and
  shouldn't be code inside ompi's page, which would hand a plugin the whole app. What ompi has
  that fits is the page in a frame.

## 3. Design

| What | Level | Where |
|---|---|---|
| Choosing Creator Mode | Reference, asked for | The mode menu by the composer; "Make a plugin…" in Settings › Plugins; the palette |
| omp offers a plugin it made, or a new version of one | Needs the user | A card in the conversation: its name, what it adds, where its files are, and what turning it on means; Turn it on, Not now |
| The plugin loading into this conversation | Live | The line by the composer, while it loads |
| The plugin failed to load, or one of its handlers threw | Needs the user | In the conversation, with the error; in Creator Mode it is also given to omp |
| That a plugin was made here | Reference | Its row in Settings › Plugins: "Made here", Change it…, Show in Finder, Remove… |
| A plugin's view | Reference | A tab in the session's sidebar, opened from the sidebar's view menu, the palette, or the card of the plugin's tool that asks for it |
| Status texts and widget lines of any plugin | Live | Where they show today |

### 3.1 The mode

Creator is a third built-in mode, beside Build and Plan. Choosing it:

- joins a short instruction to omp's prompt: what a plugin is here, where to write it, to read
  omp's own extension docs (`omp://`) and ompi's guide before writing, to make the smallest
  thing that works first, and to offer it rather than install it;
- gives the session the folder made plugins live in, so omp may write there under the
  session's own access;
- turns on one tool, `offer_plugin`, which ompi's bridge provides.

ompi's guide is one file shipped with the app: the layout of a plugin folder, a smallest
working example, and what a view may do (§3.4). It is the counterpart of DeepSeek's shipped
skill; omp's own docs are the counterpart of its inspection tool.

"Make a plugin…" in Settings › Plugins starts a conversation without a project (W23) in
Creator Mode. "Change it…" on a made plugin's row does the same, with that plugin named.

### 3.2 Where a made plugin lives

Each in a folder of its own under ompi's data folder (`…/made-plugins/<name>/`), linked into omp
with `omp plugin link` when it is first turned on. It is then a plugin like any other: W21's
row, switch, features, settings and Remove. Remove… on a made plugin asks whether its folder
goes too.

### 3.3 Offering, turning on, loading, checking

1. omp writes the plugin's files and calls `offer_plugin` with its folder.
2. ompi reads the folder and shows the card: name and description; what it adds (tools,
   commands, skills, views, events it listens to); "Show its files"; and the sentence that
   matters: it is code that runs with the user's rights, in every session, until it is switched
   off or removed. The same words W22 uses before an install.
3. **Turn it on** links it (the first time) and answers omp. **Not now** answers omp that the
   user declined; the folder stays.
4. When the turn ends, ompi starts this session's process again, by itself. Other open sessions
   get W21's "Restart them" line.
5. ompi then tells omp, once, that the plugin is on, or what failed to load. omp tries what it
   made and fixes it. A new version goes through 1–5 again, without the link.

omp does not link, install or switch plugins itself in this mode; the instruction says so. A
session on full access could still run `omp plugin link` in a shell, as it could in any mode.

### 3.4 A view

A plugin may declare views in its `package.json`, under an `ompi` key: an id, a title, an icon
and an HTML file. omp ignores the key; in omp's terminal the plugin works without its views.

A view opens as a tab in the session's sidebar, in a frame like an artifact page's: it can't
reach ompi's page, and it has no network. Through messages, ompi gives it exactly this:

| The page can | How |
|---|---|
| Look like ompi | The theme's colours, and word when they change |
| Keep something between openings | A small saved state per plugin, kept by ompi |
| Ask in the conversation | Puts text into the composer of the session it is open in; the user sends it |
| Talk to its own extension | Calls a name with data and gets an answer; hears what the extension sends. ompi's bridge carries both over `pi.events`, so the plugin's code never deals with ompi's wire |

A view whose plugin has no extension is just a page. A view that calls its extension needs a
session, which is why views live in a session's sidebar. A plugin's tool or command can ask
for its view to be shown; that shows in the conversation first, as an artifact omp writes does.

### 3.5 What a made plugin can bring, in full

| It adds | In ompi |
|---|---|
| Slash commands, skills, agents, rules, MCP servers | As from any plugin (today) |
| Tools omp can call | A tool card (today) |
| Questions and forms to the user | Dialogs in the conversation (today) |
| A status text, widget lines | By the composer (today) |
| Rules on what omp may do (blocking a tool call) | The refusal in the tool's card (today) |
| A view | A sidebar tab (W24) |
| Its own drawing of a tool card or message | Not carried over RPC; the generic card |
| A new look for ompi | No |

## 4. Decisions (taken as proposed, 9 December 2026)

| # | Question | Proposed |
|---|---|---|
| W24.D1 | What Creator Mode is in ompi | A built-in mode: an instruction, a guide, one tool. The other ways: a kind of conversation of its own, startable only from Settings › Plugins; or no mode, only a skill the user invokes |
| W24.D2 | Where made plugins live | A folder each under ompi's data folder, linked into omp. The other ways: a folder the user can see without ompi (`~/ompi-plugins/`); or loose files in omp's `extensions/` folder, which have no switch, no settings and no place for a view |
| W24.D3 | Who turns a plugin on | The user, from the card, every version. The other way: DeepSeek's, where omp installs by itself when the session has full access |
| W24.D4 | Loading into the open conversation | ompi restarts that session's process when the turn ends, without asking: the user just said "Turn it on". The other ways: a "Load it now" button; or new sessions only |
| W24.D5 | After it loads | ompi tells omp once that it is on, or what failed, and omp tries it: one turn the user didn't type. The other way: nothing automatic; the user tries it and says what is wrong |
| W24.D6 | The interface a plugin brings | Pages in a frame. The other ways: a description ompi draws with its own components (looks like ompi, but a format to design and keep, and it can do less than a page); components loaded into ompi's page (anything is possible, nothing is kept apart, and they break when ompi changes) |
| W24.D7 | Where a view shows | A tab in the session's sidebar. The other way: also a place of its own in the window (DeepSeek's left-sidebar entry), which W24 leaves out |
| W24.D8 | What a page may reach | What §3.4 lists and no more: no network, no files, no other plugin, none of ompi's commands. Files and the network go through the plugin's extension, which the user turned on |
| W24.D9 | What a view is made of | One self-contained HTML file, as an artifact page is. The other way: a folder of scripts, styles and pictures beside it, served by ompi's page server |
| W24.D10 | A page asking in the conversation | It fills the composer; the user sends. The other way: the page sends by itself |
| W24.D11 | Load errors outside Creator Mode | Shown in the conversation for any plugin, since ompi drops them today. The other way: only for made plugins |
| W24.D12 | Sharing a made plugin | Not in W24. It is a pi package already; publishing it is the user's own step |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W24.0 | Probe, on a plugin written by hand in the harness: (a) linked while a session is open: what reaches the session without a restart, for a first version and for an edited one; (b) what omp sends when an extension fails on import, in its function, and in a handler; (c) `pi.events` between ompi's bridge and a plugin's extension, both ways, and the size a message may have; (d) `omp://` docs over RPC: which there are and that they match the running omp; (e) a bridge tool that waits for the user's answer: which frame, and what stops waiting; (f) messages both ways with a page in the frame, served by `pages.rs`; (g) a restart at a turn's end followed by one message from ompi: what omp sees; (h) writing in the made-plugins folder under each access level; (i) what the instruction and guide cost in tokens, and whether the harness's model can follow them | Findings in §6; D4, D5 and D9 confirmed or changed |
| W24.1 | The made-plugins folder and linking (Rust). Creator as a built-in mode with its instruction and guide. `offer_plugin`, the card, Turn it on, the restart, the message to omp. `extension_error` shown. Settings › Plugins: "Made here", Make a plugin…, Change it…, Remove… with the folder | Rust tests (the folder, what a card reads from a package, nothing linked from outside the folder); unit tests (the card's contents, the mode); e2e: ask for a tool, turn it on, see omp call it in the same conversation; a plugin that fails to load shows why |
| W24.2 | Views: the `ompi` key read with the plugin list; the sidebar tab; the frame and its messages; the bridge's relay; the guide's section on views | e2e with a fixture plugin: its view opens from the view menu, keeps its state, fills the composer, calls its extension and hears from it; a page that reaches for the network or the parent page gets nothing |
| W24.3 | The guide read against what was built; README, the backlog; Settings › Plugins' help text | Docs read against the app; a plugin made end to end by omp with the user's own model, which the harness's model may not manage |

## 6. Findings

Probed and checked in the test harness on 9 December 2026, omp 19.4.9, model gemma4 (local).

- **W24.0 (a), linking into an open session.** `omp plugin link <folder> --json` answers the
  plugin's record. ompi's `plugins.reload` after the link did not bring the new extension's
  commands into the open process; a new process had them. D4 stands: the session restarts.
- **W24.0 (b), failures.** An extension that throws when it is imported reaches only omp's
  stderr ("Failed to load extension <path>: …"), before the page attaches; the host turns that
  line into an `extension_error` frame (`event: "load"`) and keeps it with the frames an attach
  replays. One that throws in a handler arrives as omp's own `extension_error` frame
  (`extensionPath: "command:<name>"`). Both show as an error in the conversation, for any plugin
  (D11).
- **W24.0 (c), the bus.** `pi.events` is shared by every extension of a process, both ways, and a
  function in the payload (`reply`, `fail`) works: the bridge relays a view's calls without the
  plugin knowing ompi's wire. The contract test covers it with a fixture extension.
- **W24.0 (d), omp's docs.** omp carries 136 docs reachable as `omp://`, among them
  `skills/authoring-extensions.md` and `extensions.md`, which the instruction names.
- **W24.0 (e), waiting for the user.** `ctx.ui.select` inside a tool's `execute` sends a select
  dialog over RPC and waits for the answer; the offer card answers it. Without `approval: 'read'`
  omp's own approval asked first, so the user was asked twice.
- **The offer tool only in the mode.** `pi.setActiveTools` takes `offer_plugin` out at
  `session_start` and back in with Creator Mode; `get_state` shows it come and go (contract test).
- **omp lists a linked plugin by its link** (`<plugins>/node_modules/<name>`), not the folder it
  was linked from; the host follows the link to tell a made plugin (`madeIn`) and to see that a
  new version is already linked.
- **gemma4 made a working plugin** from one sentence: it read the guide and omp's docs, wrote
  `package.json` and `index.ts`, and offered them. Its first `package.json` was wrapped in a
  Markdown fence; the offer tool now refuses a `package.json` that isn't JSON, with what to fix,
  before the user sees a card. After Turn it on the session restarted, "Turned on coin-flip; it
  loaded" showed, and asked to, it called `flip_coin` in the same conversation. Left to itself it
  tried to run the plugin as a shell command instead (the user denied it): a small model's
  limit, not ompi's.
- **Views.** A fixture plugin's view opened from the sidebar's view menu, read its extension
  (`ompi.call` answered 5), kept a counter across closing the tab and across a restart of the
  harness, put text in the composer, and was blocked from the network and from the parent page.
  `/demo-send` opened the view and its message arrived: messages that come before a view listens
  wait for it, in the session and in the page.
- **A plugin that fails to load:** "Turned on bad-demo; it didn't load: …: bad-demo breaks on
  load", and omp set about fixing it. Remove and delete its files took it out of omp and its
  folder away; Change it… opened Creator Mode with the folder in the composer.
- **The page froze when a plugin loaded** (checked afterwards). In the app, the turn-end restart
  locked the page at full CPU in every run. The web process was running promise callbacks back
  to back. The cause was a merge of `get_state` refreshes (`refreshState` in `useSession.ts`),
  older than W24. A refresh that failed at once, because no process was running, cleared its
  in-flight mark before the mark was set. The failed promise then stayed marked for good, and
  every later refresh queued another one on it with no end. The restart reached it through a
  frame left over from the stopped process. Now the mark clears after the refresh settles, and
  frames from a stopped process don't ask for a refresh. A unit test hangs on the old code and
  passes now. In the app, the plugin loaded, omp got "ompi started this session again and it
  loaded", and the page stayed responsive.
- **A theme change reaches an open view:** switching to Dark changed the view's `--fg` from
  `#2b2b29` to `#dededb` (harness and app). **A view in the built app's `artifact://` scheme**
  opened from the palette's "Show Demo" and drew in the theme's colours.

**Not in W24:** a place of its own in the window for a plugin (D7); plugin code inside ompi's
page, and a new look for ompi (D6); omp installing by itself (D3); sharing and publishing
(D12); drawing omp's terminal renderers in ompi; views outside a session (Home, Settings);
project plugins (`<project>/.omp/plugins`, W21.D7); the UI SDK exploration
(`sidenotes/ui-sdk.md`), which a page may still use if it carries it.
