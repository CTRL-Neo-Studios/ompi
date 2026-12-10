# W26 — An error-handling pass — plan

Written 9 December 2026. Status: planned; decisions proposed (§4), nothing built.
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

- **The two startup loads have no catch** (`useTabs.ts`, `useWorkspaces.ts`). If `tabs.json`
  or `workspaces.json` can't be read, no tab is ever shown, nothing is saved for the rest of
  the run, and the sidebar says it is loading for good. No message.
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

**The sweep.** The fake host learns to fail the n-th call, in four ways: refuse at once, never
answer, answer after the process has ended, and end the process. A script plays a session's
life (start, a prompt, a turn with tools, a plan approved, a plugin loaded, a rename, stop,
restart). The sweep runs the script once per call and per way of failing and checks the four
rules each time. What breaks a rule is fixed; the sweep stays as the test. (D6)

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

## 4. Decisions (proposed)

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

None yet.
