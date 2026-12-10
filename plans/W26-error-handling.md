# W26 — An error-handling pass — plan

Written 9 December 2026. Status: done, 9 December 2026 (§6). Decisions agreed as proposed.
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space",
which puts failures on the first level: "Needs the user: approvals, questions, failures. In the
conversation, at once."
The roadmap's words: "List the ways ompi's work can fail partway […]. For each one, decide what
the user sees, at the level 'What earns space' gives it, and test it by making a fake host fail
at that point. The W24 freeze came from one of these."

## 1. What it is for

ompi is built as if each step works. When one doesn't, three things can happen today: the
failure is shown, it is dropped, or the app is left in a state nobody planned. W26 makes the
second and third rare and findable:

1. Every failure ends somewhere on purpose: shown where the rule says, or written to a log.
2. After any failure a session is usable or says why not, with a way out.
3. Nothing loops or hangs without the app noticing.

## 2. What there is

Read in the code on 9 December 2026 (two read-only passes, the load-bearing claims checked
again by hand). Nothing here was run; W26.0 runs it.

### 2.1 What is handled

| Failure | What the user sees |
|---|---|
| omp ends, by itself or mid-request | Waiting requests fail at once ("session process exited before replying"). The conversation shows "omp stopped", its exit status, the last 20 lines of its stderr, and Restart |
| omp doesn't start (not found, too old, crash, not ready in 60 s) | The same alert with the reason; "no model" gets its own wording |
| omp doesn't answer a request | An error after 60 s (30 s for the bridge, 10 minutes for compaction) |
| A plugin fails to load | A notice in the conversation (W24) |
| A broken chunk from omp | A notice, "Transport error: …" |
| A view's load fails | An inline alert in about 16 views |
| An action fails | A toast, at about 75 places |

### 2.2 The nets that aren't there

- **Nothing catches an uncaught error.** No handler for errors thrown in a component or a
  watcher, none for rejected promises nobody awaits, no error page. They go to the web view's
  console, which a built app doesn't show.
- **A built app writes no log.** The log plugin is added in debug builds only
  (`src-tauri/src/lib.rs`). Everything the Rust side "logs" in a release goes nowhere: a
  watcher that failed to start, transport errors with no session attached, omp not found at
  launch.
- **Nothing notices a frozen page.** The W24 freeze was found by force-quitting.
- **A crashed web view is only printed** to the terminal (`on_web_content_process_terminate`).
- **No panic hook** on the Rust side. If the task reading omp's output panics, its process is
  never marked as ended and every request waits out its 60 s.

### 2.3 Errors that are dropped

| Kind | Count | Examples |
|---|---|---|
| Caught and dropped, rightly | 41 | A title request; a fallback that follows; cleanup while closing |
| Caught and dropped, hiding something the user would want to know | 14 | Stop on a summary fails silently; a failed plugin reload counts as done; Settings load fails and defaults show; a link that doesn't open, in 5 of the 9 places links are opened |
| Caught and dropped, leaving state wrong | 3 | Custom modes fail to load, then the next save writes the empty list over them; "titling" stays set when the title request fails; a failed rollback after a failed plan approval |
| Never caught (`void` on a promise that can reject) | 17 | The two loads the app starts with (below); 7 saves of tabs and projects |

The roadmap's count of 39 was one pattern; these are all of them.

- **The two startup loads have no catch** (`useTabs.ts`, `useWorkspaces.ts`). If the store
  itself fails, no tab is ever shown, nothing is saved for the rest of the run, and the sidebar
  says it is loading for good. A broken or unreadable `tabs.json` doesn't do this: the store
  starts empty instead, and the file is saved over (§6.2).
- **Frames are dropped silently in four places**: a line from omp that isn't JSON, one that
  isn't UTF-8, a frame of a known kind that doesn't fit its schema, and a session file entry
  that doesn't. Unknown kinds are meant to be ignored; a known kind that stopped fitting is
  omp having changed, and shows as "nothing happens".

### 2.4 Failures shown badly

- **A toast for something that stays broken.** A failed state refresh, a frame that couldn't be
  applied and history that couldn't be loaded each show one toast that goes away, while the
  conversation stays stale. A failed history load is labelled "too large to load in full".
- **Raw text.** A reply that doesn't fit its schema shows Zod's JSON list of issues. Rust's
  I/O errors and omp's stderr are shown as they come.
- **The same failure, shown differently.** The "That didn't work" toast helper is written out
  in about 17 files, three of them with other titles. Error text is read from an error in three
  different ways, one of which prints "Error: …". Loading models fails as a toast in two places
  and as an inline alert in two others.
- **Flags that stick**: the sent mark of an account's sign-in answer; "restarting" while a
  plugin change waits for a turn that never ends.

### 2.5 What the tests cover

- `useSession.test.ts`'s fake host can make a command type fail (`fail: ['compact']`). Three
  of its 28 tests use it. It can't end the process mid-request, never answer, or fail the
  n-th call.
- No test asserts that a failure leaves nothing running. The W24 freeze passed every test.

## 3. Design

### 3.1 Where a failure shows

One rule, by what the failure leaves behind:

| The failure | Shows | Level |
|---|---|---|
| Leaves a conversation unusable or out of date (omp ended; frames or history not applied; state not refreshed) | In that conversation, and it stays until it is put right, with the way out beside it: Restart, Try again | Needs the user |
| Is the answer to something the user just did (a click, a shortcut, a send) | A toast by ompi's one helper, in the words "Couldn't <do that>", the reason under it | Needs the user |
| Stops a view from showing what it is for | In the view, where the content would be, with Try again | Needs the user |
| Belongs to nothing on screen (a save of tabs, a watcher, an uncaught error) | The log; and said once if it will keep mattering (D2) | Reference, or Needs the user once |
| Changes nothing the user can see (a title request; a fallback that then worked) | The log only | Reference |

### 3.2 The nets

- **One handler for what nobody caught**: Vue's error hook, rejected promises, and script
  errors. Each goes to the log; a new one is said once (D2).
- **A log file** in every build, kept small, with "Show log" and "Copy details" in
  Settings › About. Nothing is sent anywhere. (D3)
- **A heartbeat.** The page tells the host it is alive every few seconds. If the host hears
  nothing for 10 s while the window is in front, it asks, in a native dialog, whether to reload
  the window. Sessions keep running across a reload; they are reattached as they are today.
  A web view whose process ended is reloaded without asking. (D4)
- **A panic hook** that writes to the log; the tasks that read omp's output and stop idle
  sessions are watched, and a reader that ends for any reason marks its process as ended.

### 3.3 One way to report

- One `report` helper and one `errorText`, replacing the 17 copies and the three variants.
- A reply that doesn't fit its schema reads "omp answered <request> in a form ompi doesn't
  know", with the raw text under Details. Other raw texts keep their text and gain a first line
  in words. (D5)
- A frame of a known kind that doesn't fit: logged, and said once per session: "omp sent
  something ompi couldn't read (<kind>). ompi may need an update." (D8)

### 3.4 Sessions: checked by rules, not by cases

The failures of a session are too many to write one by one: a start alone makes more than a
dozen calls to the host, each able to fail in four ways. Instead, four rules that must hold
after any of them:

1. **Usable or explained.** The session is running and takes the next action, or it is ended
   with a reason and Restart.
2. **Nothing left on.** No mark of work in progress stays set: starting, titling, loading a
   plugin, restarting, sending.
3. **Said once.** The failure reached the user or the caller once: not zero times, not twice.
4. **Quiet afterwards.** Once the failure is handled the session makes no more calls by
   itself. This is the rule the W24 freeze broke.

**The sweep.** The fake host learns to fail the n-th call, in four ways: refuse at once, time
out (every host call has a bound, §6.1), answer and then end the process, and end the process
before answering. A script plays a session's life (start, a prompt and its turn, a rename, a
plugin loaded, stop, restart). The sweep runs the script once per call and per way of failing
and checks the four rules each time. What breaks a rule is fixed; the sweep stays as the test.
(D6) Plan approval and tools in the turn join the script in W26.2.

A few cases are also run for real in the harness (W26.0), since a fake can only fail the way
it was told to.

### 3.5 What is stored

- A store that couldn't be read is never saved over in that run. The app starts on defaults
  and says once which file it couldn't read. (D7)
- The two startup loads get a catch: the app opens with an empty tab and a working sidebar.
- A failed save of tabs, projects or settings goes to the log, and is said once if the next
  one fails too.

### 3.6 The dropped errors

The 14 that hide something and the 3 that leave state wrong are each put right by §3.1's rule;
the 17 uncaught ones get a catch that follows it. The 41 dropped rightly stay as they are.

## 4. Decisions (agreed 9 December 2026, as proposed)

| # | Question | Proposed |
|---|---|---|
| W26.D1 | Where a failure shows | §3.1's rule. The other way: everything as a toast, as most are today |
| W26.D2 | An error nobody caught | Logged, and said once per distinct error in a toast: "Something in ompi went wrong", with Copy details and Reload. The other ways: the log only; or a full-window error page |
| W26.D3 | A log in the built app | A file in ompi's data folder, a few MB at most, with Show log and Copy details in Settings › About. Nothing leaves the computer. The other way: no log, as now |
| W26.D4 | A frozen or crashed page | The host asks before reloading a frozen page, and reloads a crashed one by itself. The other ways: reload a frozen one without asking; or leave both as now |
| W26.D5 | Raw error text | A first line in words, the raw text under Details. The other way: as it comes, as now |
| W26.D6 | How sessions are tested | The sweep of §3.4 and its four rules. The other way: one hand-written test per failure the plan lists |
| W26.D7 | A store that can't be read | Not saved over; defaults for this run; said once with the file's name. The other way: move the file aside as `.broken` and start a new one, so the run can save |
| W26.D8 | omp sending what ompi can't read | Logged, and said once per session for a known kind. The other way: the log only |
| W26.D9 | A turn with no word from omp for minutes | Not in W26: a model thinking and a tool running look the same as a hang, and Stop is there. The other way: a line by the composer after some minutes of silence |
| W26.D10 | Rust's errors | They stay strings, worded where the user reads them. The other way: error codes the page can act on, which nothing needs yet |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W26.0 | Probe, nothing fixed. (a) The fake host's four ways of failing and the sweep, run against today's code: what breaks which rule. (b) In the harness and the debug app: omp killed mid-start, mid-turn and mid-request; a store file made unreadable; the bridge kept from loading, and whether its `/ompi` prompt then reaches the model; the web view's process killed; a page made to freeze; a Rust command made to panic. What the user sees in each. (c) Whether the host can tell a frozen page from a busy one, and reload it with sessions kept | Findings in §6: the sweep's list; a table of the real cases; D2, D4 and D6 confirmed or changed |
| W26.1 | The nets (§3.2): the handler, the log and its place in Settings › About, the heartbeat and the reloads, the panic hook and the watched tasks | Each net shown catching its case from W26.0 (b); Rust tests for the reader ending |
| W26.2 | Sessions (§3.4): what the sweep found, fixed; failures that leave a conversation stale shown in it and kept (§3.1) | The sweep passes; the real cases of W26.0 (b) again |
| W26.3 | Reporting and stores (§3.3, §3.5, §3.6): one helper; worded replies; the startup loads; stores not saved over; the 14, 3 and 17 | Unit tests for the stores and the wording; each of the 34 listed with what it does now |
| W26.4 | README (where the log is), the backlog, this plan's findings | The full checks; a walk through W26.0 (b)'s cases in the built app |

Each phase ends with typecheck, eslint, `bun test ./app ./test`, the contract tests, and
`cargo test` with clippy when Rust changed.

**Not in W26:** retrying by itself; anything sent off the computer (crash reports); telling a
hung omp from a busy one (D9); error codes (D10); what omp does when a model's provider fails,
which is omp's to say and ompi shows.

## 6. Findings

### 6.1 The sweep (W26.0 a)

`bun test app/composables/useSession.test.ts` (run apart with `OMPI_SWEEP=1` until W26.2 turned
it on for good). A session's life makes 40 calls to the host; 160 runs (40 × 4 ways) take about
a second. 47 broke a rule, from three causes:

| Cause | Runs | What the user sees |
|---|---|---|
| A message sent to a session that isn't running | 40 (every failure that ends a start) | The message shows in the conversation as sent, and stays; it is also back in the composer, and a toast says "This session isn't running." `prompt` shows it before `need()` throws, outside the catch that takes it back. Seen in the harness too (§6.2) |
| The sync that closes a turn fails | 1 (`get_entries` timing out at the turn's end) | The session says Working while the sync waits, since frames are applied in order behind it: up to 60 s in the app. What W26.2 found under it: the sync after a failed one was skipped (`syncChain.then(fn, () => undefined)` runs the second function, not `fn`, when the one before failed), and the failure was a toast while the conversation stayed out of date |
| The agents subscription fails at start | 6 (`set_subagent_subscription`, `get_subagents`, refused or timed out, at each of the three starts) | Nothing, and rightly: agents still show, from the task tool's own updates; only their live progress is missing. A fallback, so W26.2 sends it to the log |

No run left the session unusable (rule 1) or still calling the host (rule 4).

Every host call is bounded on the Rust side: a request and a start 60 s, a close about 7 s,
the rest answer at once (stdin writes are queued, never awaited). A call can only go
unanswered for good when the page loses its channel to the host, which the heartbeat (§3.2)
covers. The sweep's "never answers" became "times out".

### 6.2 Real cases (W26.0 b)

Run in the harness (real omp 19.4.9, headless Chromium), 9 December 2026.

| Case | What the user sees | Verdict |
|---|---|---|
| omp killed while starting | "omp stopped", "omp exited before it was ready", Restart | Explained; the signal isn't named |
| omp killed at idle | "omp stopped", "omp exited (signal: 9 (SIGKILL))", Restart | Explained |
| A message sent after either | §6.1's first cause | Broken |
| The bridge kept from loading | No notice. ompi's hello, `/ompi eyJ…`, reaches the model as the user's message, and the model starts a turn reasoning about the base64 (stopped after 15 s). omp sends a slash command it doesn't know on to the model (`agent-session.ts`, about line 10081–10111) | Broken: a turn paid for on a cloud model, and a junk message written into the session |
| `tabs.json` unreadable | Home, no tabs; the file is saved over at once with the empty state. No message | Data lost silently |
| `workspaces.json` unreadable | "No projects yet"; saved over at the next change. No message | Data lost silently |
| A page frozen for 12 s | Sessions keep running (the same omp process) | Fine |
| The page reloaded | Sessions are reattached (the same omp process) | A reload is safe, as D4 needs |

The store plugin (`tauri-plugin-store` 2.5.1, `StoreBuilder::build`) ignores a read or parse
error and starts empty, so `load()` doesn't fail on a broken file; the e2e store does the same.
D7 matters more than the inventory said: today the file is lost, not just unread.

Not run, and why: a kill in the middle of a turn (it would load the 9.6 GB local model again;
the sweep's last two ways cover ompi's side, and Rust answers waiting requests at once); the
web view's process killed, a frozen WKWebView reloaded, and a Rust panic, which need the native
app and are run in W26.1 with the nets they test.

### 6.3 The decisions, after W26.0

- **D6** holds: the sweep found two causes the reading missed, in a second.
- **D4** holds on the page's side: a reload keeps sessions. Whether WKWebView's `reload()` gets
  through to a hung content process is tested natively in W26.1; if it doesn't, the host ends
  that process and the crash path reloads it.
- **D2**: not tested; these runs didn't watch for uncaught errors.
- **W26.2 adds**: a message sent to a stopped session starts it again, as Restart does, and one
  that still can't go leaves the conversation; ompi checks the bridge loaded before it sends
  any `/ompi` prompt, and says so when it didn't.

### 6.4 The nets (W26.1)

Built:

- **The page** (`app/plugins/errors.client.ts`): Vue's error hook, `error` and
  `unhandledrejection`. Each goes to the log (`log_error`); a message not seen before in the
  run is a toast that stays, "Something in ompi went wrong", with Copy details and Reload. The
  page beats every 2 s (`heartbeat`).
- **The log** (`src-tauri/src/nets.rs`, `lib.rs`): the log plugin in every build, to the
  terminal and `ompi.log` in the app's log folder, at most 2 MB. Settings › About › Log has Show
  log and Copy details (ompi's version, the system, the log's last 200 lines;
  `app/utils/details.ts`).
- **The heartbeat**: no beat for 10 s while the window is in front and not minimised, and the
  host asks in a sheet, "ompi's window has stopped responding. Reload it? Your sessions keep
  running.", Reload or Wait. The clock starts again when the window comes to the front, since
  WebKit may slow the timers of a window behind others; Wait asks again after another 10 s.
- **A crashed web view** is reloaded by the host; a second crash within 30 s is asked about
  instead, so a page that keeps crashing doesn't reload in a loop.
- **Panics** go to the log. A reader of omp's output that panics stops omp and marks the
  session ended with "ompi stopped reading omp's output: …" (Rust test
  `a_reader_that_panics_ends_its_session_with_the_reason`). Each pass of the idle reaper runs as
  its own task, so one that panics is logged and the next still runs.

Checked in the native app on 9 December 2026 (`tauri dev` under its own identifier,
`dev.ompi.w26`, with omp on the e2e agent folder), each with a throwaway plugin since deleted:

| Case | What happened |
|---|---|
| A script error and a promise nobody waited on | Two toasts, "Something in ompi went wrong", each with Copy details and Reload; both in `ompi.log` with where they came from |
| A page frozen in an endless loop | 10 s later the log has "the page hasn't answered for 10 s" and the sheet asks, Wait or Reload. Reload brought the page back, in the same web view process: WKWebView's `reload()` gets through a hung page, so no process has to be ended (D4) |
| The web view's process killed | Logged, reloaded by itself at once in a new process |

Not checked natively: Settings › About › Log, and Copy details.

### 6.5 Sessions (W26.2)

- **A message to a stopped session** starts it again first, as Restart does. One that still
  can't go is refused before it shows, so nothing stays in the conversation as sent.
- **The bridge is looked for first.** A start asks omp for its commands, and sends `hello` only
  when `/ompi` is among them. Without it the start fails at once: "ompi's extension didn't load
  into omp, so ompi can't work with this session.", with omp's load error under it.
- **A conversation that couldn't be brought up to date** (a sync, a reload, a state refresh,
  or frames that couldn't be applied) says so in it, above the composer: "This conversation may
  be out of date", the reason, and Try again. It goes when one succeeds. Before, it was a toast
  that went away. A failed sync no longer skips the next one.
- **Fallbacks go to the log** (`logError`, the same command the page's uncaught errors use,
  now `log_error`): the agents subscription, and stopping the turn a plan proposal ends.
- **The sweep is on in the suite**, with a second life: a resumed session in plan mode, a turn
  that proposes a plan, and its approval with compaction. Both lives pass every rule.
  Calls whose failure has a fallback are named in the test (`QUIET`) and only need the log:
  the agents subscription, the file's newest page (omp's full reply follows), and the abort.
  The quiet rule now waits for answers still out (a timeout's) before it counts calls, so a
  late answer isn't taken for a loop.

Checked again in the harness: omp killed, then a message sent restarts it and the command runs;
the bridge kept from loading fails the start in half a second with the load error, and nothing
reaches the model.

Seen there and not part of W26: a slash command the bridge answers (`/forget-approvals`) stays
in the conversation as a message being sent after it has run, in a running session too.

### 6.6 Reporting and stores (W26.3)

- **One way to report**: `useReport()(what)` gives the toast "Couldn't <what>" with the reason
  under it ("That didn't work" when the action has no better name); it replaced the 14 copies.
  The error's text is always `errorText`: 11 inline `instanceof` and 8 bare `String(e)` are gone
  (the perf probe and the Shiki worker keep theirs).
- **Answers that don't fit** (`app/utils/omp/fit.ts`): a request's reply, a bridge reply, a page
  of the session file, the session's stats and the usage dialog read through `fit`, which says
  "omp answered <request> in a form ompi doesn't know. ompi or omp may need an update." and puts
  Zod's issues and the answer in the log. A frame of a kind ompi knows that doesn't fit is
  logged each time and said once per session (D8); entries left out of a file are logged once.
- **Stores** (`app/utils/store.ts`, `store_unreadable` in `nets.rs`): every store opens through
  `openStore`. A file that is there but can't be read is never saved over in that run, and is
  said once ("Couldn't read your open tabs", the file and the error). A failed save goes to the
  log; two in a row are said. Saves no longer throw. Modes that couldn't be read refuse to be
  saved, saying why, instead of writing an empty list over them.
- **The startup loads** of tabs and projects catch what fails: the app opens with the tabs it
  could read or an empty one, and the sidebar lists omp's sessions either way.

What each of the 34 does now:

| Site | Now |
|---|---|
| A picture whose bytes don't load (`OmpImage`) | "Couldn't load this picture" where it would be |
| A link or Show in Finder that doesn't open (`BrowserTabView`, `PluginInstallDialog`, `PluginsFind`, `PluginsSection`) | Toast |
| Stop on a branch summary (`TreePanel`) | Toast |
| The memory status (`MemorySection`) | Log |
| A plugin change a session didn't take (`usePluginChanges`) | Toast with how many of the open sessions |
| The plugins' views list (`usePluginViews`) | Log |
| The settings load (`useSettings`) | Log; an unreadable file is said by the store |
| The no-project folder (`useWorkspaces`) | Log |
| Older pages of a session that don't load (`walkBack`) | Says why in the conversation, with Try again, instead of "too large" |
| Stopping the turn a plan proposal ends; the artifacts setting; a session's mode record | Log |
| Modes that couldn't be read (`useModes`) | Never saved over; a save says why |
| A title request that fails | "titling" clears; log |
| A failed way back after a failed plan approval | Plan mode is shown as it is and the overlay set to match; the error says plan mode is off |
| The two startup loads | Caught; the app opens (above) |
| Six `void persist()` | The tabs' save never rejects; the projects' goes to the log; saves themselves through the store |
| Two `void stop()`, a hidden or ownerless session's stop or close, `setVisible` | Log |
| The theme saved from the palette | Log |
| The notifier's listener and its notifications | Log ("notifications are off" when it can't listen) |
| The download poll in Settings › Memory (three calls) | The size read is inside the try: the poll ends with its error shown in the download line |

Also: a sign-in answer that fails can be sent again, with a toast; text typed into an artifact
stays waiting when its write fails. Left as they are: the plugin restart's wait for a turn to
end has no limit (the wait shows as restarting, and Stop ends the turn), and the transcript's
`jumping` mark (low risk, as the inventory said).

Tests: the store (`app/utils/store.test.ts`: an unreadable file is never saved over and is said
once; one failed save is logged, a second said), the unread frame (`session-state.test.ts`), and
the Rust check of a store file (`nets.rs`).

### 6.7 The walk (W26.4)

In the native app (`tauri dev` as `dev.ompi.w26`, omp on the e2e agent folder), 9 December 2026,
with a throwaway plugin since deleted:

| Case | What happened |
|---|---|
| `tabs.json` holding broken JSON | A toast that stays: "Couldn't read your open tabs", "ompi started without them, and leaves the file as it is until it starts again", the path and the parse error; the line in `ompi.log`. The file was byte for byte the same after the app had opened a session tab, which saves the tabs |
| Settings › About | The Log row, with Show log and Copy details |
| Copy details | Its function, run by the plugin: ompi's version, the web view's agent, the error given, and the log's last lines with the log's path, on the clipboard |
| "This conversation may be out of date" | Set by hand on a new session: the alert above the composer with the reason and Try again |

Not repeated here, already run: omp killed while starting and at idle, and the bridge kept from
loading (in the harness, W26.0 and W26.2); a frozen page and a crashed web view (natively,
W26.1); a reader that panics (its Rust test). Not run in the built app: a real sync failing
into the alert, its Try again, and a click on Copy details; they are in the backlog (§10).

README, "How it works", says where failures show and where the log is.
