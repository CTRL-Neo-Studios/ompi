# UI polish: catalog and plan

Written 5 Dec 2026, after the first real-app pass over the UI-OVERHAUL work. Nothing here is
fixed yet. Part 1 lists every issue found, with its cause where it is known. Part 2 groups the
fixes into phases. Part 3 lists the decisions that are yours.

How the issues were found: your screenshots and notes, a pass over every view in a browser at
1320, 1024, 900 and 640 px wide in both themes, measurements of the page's scroll containers,
a scan of the 114 sessions in `~/.omp/agent/sessions`, and a read of the code involved.

Status words: **confirmed** means I measured or reproduced it; **read** means I found it in the
code but did not reproduce it; **reported** means it comes from your screenshots only.

## Part 1: catalog

### A. Scrollbars and overflow

| # | Issue | Cause | Status |
|---|---|---|---|
| A1 | Scrollbars are thick, grey and always visible. | macOS is set to "Show scroll bars: Always" (`AppleShowScrollBars = Always`), so the webview draws its classic 15 px bars. The app styles no scrollbars at all. | confirmed |
| A2 | A window-level scrollbar sits at the far right edge, beside the panel or the right sidebar ("weird ambiguous space"). | The document itself scrolls by 24 px. Nuxt DevTools' `<devframes-onboard>` element adds the height, and nothing sets `overflow: hidden` on `html`. It happens in `tauri dev` only, but a release build has the same exposure to any stray element. | confirmed |
| A3 | Scrollbars appear in small nested boxes: tool output (`max-h-[200px]`), diffs, the composer textarea, thought text. Several of these also scroll sideways. | Each is its own `overflow: auto` box; the thought boxes are 59 px wide with 145–212 px of sideways overflow. | confirmed |
| A4 | Mouse wheel over the Settings view did nothing in one test. | Unknown; possibly the document (A2) taking the scroll. Recheck after A2. | confirmed once |

### B. Edges, borders and the header

| # | Issue | Cause | Status |
|---|---|---|---|
| B1 | Content is cut by hard lines instead of fading: the sidebar list under "Search" and above "Usage", the right sidebar under its tabs, the transcript above the composer. | The scroll containers clip with `overflow` and have no edge fade. | reported, read |
| B2 | Hard 1 px borders around the panel, composer, cards, inputs and tool output boxes. | `--ui-border` lines everywhere; Settings uses `UCard`. | confirmed |
| B3 | The header's blur ends in a visible band and blurs the Settings title. | `.glass-bar::before` is one 12 px blur with one mask. A progressive blur (stacked layers with rising blur, as in motion-primitives' `ProgressiveBlur`) fades evenly. It needs no library: eight absolutely positioned layers with `backdrop-filter` and banded masks. | confirmed |
| B4 | The "Scroll to bottom" button is half hidden behind the composer. | It is positioned above the island but sits under it in the stacking order at some heights (seen at 900 × 700). | confirmed |
| B5 | Focus returns to the sidebar's "Usage" row with a heavy 2 px ring after the dialog closes by mouse. | Focus is restored as `:focus-visible`. | confirmed |

### C. Right sidebar

| # | Issue | Cause | Status |
|---|---|---|---|
| C1 | The right-sidebar toggle shows on Settings and on the new-session view, which have no details to show. | `SessionHeader` renders the toggle for every view. | confirmed |
| C2 | On those views the right sidebar stays open and shows a placeholder sentence. | `showRight` in `app.vue` ignores the kind of view. | confirmed |
| C3 | The right sidebar is open by default. | `ompi:right-sidebar` defaults to `true`. | read |
| C4 | `⌘\` still toggles the hidden state on views without a sidebar. | Same as C1. | read |

### D. Settings

| # | Issue | Cause | Status |
|---|---|---|---|
| D1 | Everything is on one long page: omp, Appearance, Notifications, Modes, Workspaces, Keyboard. | One column of sections in `SettingsTab.vue`. | confirmed |
| D2 | The "Settings" title sits under the header and is blurred; the header also says "Settings", so it appears twice. | The page's top padding equals the header height exactly. | confirmed |
| D3 | Workspaces are stacked cards, each with two fields. Forty workspaces would be forty cards. The list is also capped at five when none is configured, with no way to reach the rest. | `UCard` per workspace; `slice(0, 5)`. | confirmed |
| D4 | The Keyboard list is stale: it names "New tab", "Close tab", "Reopen closed tab" and "Next tab", but tabs were removed. `⌘1–9` is missing. | A hand-written list in the template. | confirmed |
| D5 | The default-model field is free text (`provider/model`). | A plain input; the model list already exists in `useModelList`. | read |
| D6 | "Technical" is selectable in wording only ("Not ready yet") and borrows Default. | Parked. See Phase 6. | confirmed |

### E. Session list

| # | Issue | Cause | Status |
|---|---|---|---|
| E1 | The sidebar order changes when you switch sessions quickly. | Sessions sort by file modification time. Opening a session makes omp touch its file, and the race in E2 writes new files, so each switch reorders the list. | read |
| E2 | Many sessions with the same name and content under one project. | Of 114 sessions, 44 fall in 10 same-name groups: 18 are *continuations*, 9 are forks, 15 are untitled roots named by their first prompt. A continuation is what omp writes when it resumes a session file that another omp process still holds. `host.rs` `close()` forgets the process before omp has exited, so re-opening the same session during the shutdown grace spawns a second omp, which writes a copy. One session has 14 copies. | confirmed (data), read (race) |
| E3 | Forks and copies of one session show as separate top-level rows with identical labels. | The sidebar nests children but labels each by title, and untitled ones by first prompt, which is the same for every copy. | confirmed |
| E4 | Titles with Nerd Font icons show boxes. | The font stack is Geist plus system fallbacks. The glyphs are in the private-use area. 47 Nerd Fonts are installed on this Mac, but none is named in the stack, and "Symbols Nerd Font" is not installed. | confirmed |
| E5 | Test sessions and an "ompi-e2e" workspace appear in your real app. | My e2e harness runs against your real `~/.omp/agent` store (`e2e.rs:103`), so every test session lands there. | confirmed |
| E6 | The header's session popover and project order also use modification time. | `useWorkspaces.ts:101`, `SessionHeader.vue:46`, `AppSidebar.vue:285`. | read |

### F. Transcript and composer

| # | Issue | Cause | Status |
|---|---|---|---|
| F1 | Large empty gaps between messages: each short message takes about 92 px plus a 36 px gap. | Every message reserves a row for its hover actions (Copy, Rewind, Show in tree, More) even while they are invisible. | confirmed |
| F2 | "Thought" rows show for empty thoughts, and a denied tool shows its message twice ("Tool call denied by user: bash" in the tool row and again as the reply). | Empty thinking blocks are not filtered; the model repeats the denial. | confirmed |
| F3 | The transcript column and the composer do not line up: text starts 6 px inside the composer's edge on both sides. | Different horizontal padding. | confirmed |
| F4 | The status chip from an omp extension ("ponytail: FULL") crowds the control row and is cut at 1024 px. | No width rule for extension status. | confirmed |
| F5 | In light mode the field's glow sits behind the placeholder text. | The patch is centred on the composer. | confirmed |

### G. Other views

| # | Issue | Cause | Status |
|---|---|---|---|
| G1 | The new-session view has no composer; you must pick a workspace first. Recent sessions show no time. | `EmptyTab.vue` design. | confirmed |
| G2 | Usage: "Claude 7 Day (Fable) · anthro…" and "2.6K reques…" are cut. | Fixed tile widths. | confirmed |
| G3 | Model name is cut to "g.. · high" in the composer at 1024 px. | No priority order for what shrinks first. | confirmed |

### Not yet checked

- The request cards (approval, questions, plan review) and a streaming turn were not re-run in
  this pass; they were last checked in Phase 4 and 7.
- The real app window with your own projects (40+ workspaces, long titles). The browser pass
  used a test workspace with 16 sessions.
- Windows and Linux.

## Part 2: plan

Each phase ends with lint, typecheck, `bun test ./app ./test`, and for Rust changes
`cargo test` and `cargo clippy`, then a look in the running app.

### Phase 1: scrollbars, overflow and the right sidebar (A1–A4, C1–C4, B4, B5)

1. `html, body { height: 100%; overflow: hidden; }` so the document can never scroll.
2. One scrollbar style for the app: 8 px wide, no track, a rounded thumb in
   `--ui-border-accented`. The thumb is hidden at rest and shows while the pointer is over the
   container or while it scrolls (a capture-phase scroll listener sets `data-scrolling` for
   800 ms). Use `::-webkit-scrollbar` only; setting `scrollbar-width` makes WebKit ignore it.
3. Nested boxes (A3): wrap long lines instead of scrolling sideways in thoughts and tool
   output; keep one vertical scroll per box.
4. Right sidebar: `showRight` is true only for session views. The toggle and `⌘\` exist only
   there. Your open or closed choice is kept and applies again when you return to a session.
   Remove the placeholder sentence.
5. Default the right sidebar to closed for new installs (D-1 below).
6. Raise "Scroll to bottom" above the island; restore focus without a ring after mouse use.

**Done 5 Dec 2026.** Checked in a browser: the document no longer scrolls, the bars are 10 px with
a 4 px thumb that shows on hover or while scrolling, Settings and the new-session view have no
details sidebar or toggle and the setting survives the trip, and "Scroll to bottom" sits above
the island. Not yet seen in the Tauri window: WebKit sometimes fails to repaint a scrollbar when
its hover state changes, so the show-on-hover part needs a look there. B5 was not a bug: the
ring shows because the dialog was closed with Esc, and closing by mouse leaves none. A4 was not
rechecked.

### Phase 2: soft edges (B1–B3)

1. A `ProgressiveBlur` component: eight stacked layers, blur rising from 0 to about 12 px,
   each with a banded mask. Use it for the header and above the composer. Remove
   `.glass-bar::before`.
2. A `v-fade-edges` directive for scroll containers: a mask gradient at the top and bottom,
   each shown only when content is scrolled past that edge. Apply to the sidebar list, the right
   sidebar panes, Settings and popover lists.
3. Borders: drop the line where a fill or spacing already separates things (cards, tool output,
   sidebar tab bar). Keep one line on the panel and the composer, and make those a vertical
   gradient from `--ui-border-accented` to `--ui-border-muted` so they read as lit edges.

**Done 5 Dec 2026.** Before it, a fix found in the real app: the transcript scrolled sideways
without end. Assistant parts sit in a column aligned to the start, which sizes each part to its
content, so a one-line command or diff line made its part (measured: 26,258 px) wider than the
column. Every part is now capped at the column width, and the transcript can't scroll sideways.

- `ProgressiveBlur.vue`: 8 layers, 1.5 px more blur each, in the header (replacing
  `.glass-bar::before`); 6 layers, 2 px each, in the 36 px above the composer. A tint in the panel
  colour runs with the blur.
- `v-fade-edges` (plugins/fade-edges): a 28 px fade at whichever edge has more to scroll, eased
  with registered custom properties. On the session list and the right sidebar. Settings gets it
  in Phase 3, when its layout changes.
- Borders: the panel and composer edges are a 1 px ring that fades from top to bottom
  (`.soft-edge`). Tool output, inline code and code blocks are set on a fill with no line.
  Dividers with a label fade out at their ends.
- Not measured: the cost of 14 backdrop-filter layers over a scrolling transcript in the Tauri
  window. If scrolling gets heavier, lower the layer counts first.
- Left as they were: the Usage dialog's dividers, the tree guide line, table rules in questions.

### Phase 3: Settings (D1–D5)

1. Two columns inside the panel: a 200 px section list on the left (with a search field),
   one section's content on the right, 640 px wide at most. Sections: General (omp, startup),
   Appearance, Notifications, Modes, Projects, Shortcuts, About.
2. Each setting is a row: label and one-line description on the left, control on the right,
   as in the opencode reference. No page title under the header; the section name is the
   heading, with room above it.
3. Projects: a searchable, sortable list. One row per workspace: name, dimmed path, access
   scope, model, rule count. Clicking a row opens its editor in place. Rows are virtualised
   past about 50. The five-row cap goes.
4. The default model uses the model picker.
5. Shortcuts are generated from the same table `defineShortcuts` uses, so the list cannot go
   stale.

**Done 5 Dec 2026.**

- Sections: Appearance, Notifications, Modes, Projects, Shortcuts, About (`components/settings/`,
  `ModesSettings.vue`). omp's details moved to About; there was no "General" content to keep.
  `AppSettings.vue` is gone. `useUi().settingsSection` picks the section; `/hotkeys` opens
  Shortcuts.
- Layout: section list on the left (a scrolling row of tabs when the panel is narrower than
  42 rem, by container query), one section on the right, 42 rem wide at most, with the edge fade.
- Rows: `SettingRow` (label and description left, control right; `stacked` for wide controls) in
  `.set-card` groups. The preset is three tiles; the theme a segmented control.
- Search: through every setting, project and shortcut by name and keywords; Enter or a click
  opens the section and scrolls to the row, which glows once.
- Projects: one row per project (name, folder, model, rule count, access), search and sort
  (recent or name), a row opens its editor in place: access, model, rules, and "Remove from the
  sidebar" for folders added by hand. Checked with 43 projects. Not virtualized.
- Model choice: `ModelSelect`, a searchable, virtualized list from `omp models --json`, in
  Projects and in the mode editor. A model omp no longer lists is kept and labelled so.
- Shortcuts: `utils/shortcuts.ts` is the one table. App and session chords are bound from it
  (`chordMap` requires a handler for every entry in a group), and Settings, the palette and
  tooltips read their keys from it. Composer keys are listed from it but handled in
  `Composer.vue`. The stale "tab" entries are gone.

### Phase 4: session list (E1–E6)

1. Host: `close()` records the session file as closing until omp has exited; opening that file
   waits for it (bounded by the shutdown grace plus a margin). A Rust test covers reopen
   during shutdown.
2. Index: add `last_activity_ms` (timestamp of the last message, read from the file's tail) and
   `last_prompt`. Sort the sidebar, the header popover and project order by last activity, so
   opening a session never reorders anything.
3. Sidebar: a chain of continuations shows as one row (the newest copy) with a "+N copies"
   disclosure. Forks stay as children under their parent, labelled by their last prompt when
   their name matches the parent's.
4. Nerd Font glyphs: see D-2.
5. e2e isolation: the harness gets its own agent directory, so tests stop writing to your store.
6. Cleanup of what is already there: see D-3.

**Done 5 Dec 2026.** What changed from the plan, and what was learned:

- omp's source confirms the cause of E2: a session whose file is held by another live omp
  ("open-elsewhere") moves to a sibling file with `continuationOf` set and the whole history
  copied. omp's own `--resume` then follows to the copy with the newest turn.
- The host fix had a second hole: a session started in the same run has no file until omp writes
  one, so `close()` now asks omp for it before shutting down. Both cases have Rust tests that fail
  without the fix. In the browser, three close-and-reopen cycles on a fresh session wrote no copy;
  the same test before this second fix wrote one.
- Copies are recognised by `continuationOf`, or by `parentSession` holding an id rather than a
  path: all 16 such sessions in the real store without `continuationOf` hold their parent's full
  history. The row shows the copy with the latest message and a dimmed `+N`; the row's menu lists
  the copies. Flat lists (header menu, palette, new-session view) show each conversation once.
- Last activity and last prompt come from the file's end (64 KiB, growing to 8 MiB while no
  whole message is found). The real store indexes in about 70 ms. 72 of 114 sessions had a file
  time more than a minute later than their last message, which is the reordering E1 describes.
- Nerd Font glyphs: an `ompi-symbols` face limited to the private-use range, pointing at Nerd
  Fonts already installed (`local()`); nothing downloaded. It works on this Mac, which has Hack
  and 0xProto Nerd Fonts. Bundling for other machines is still D-2.
- e2e: the host sets `PI_CODING_AGENT_DIR` to `$TMPDIR/ompi-e2e/agent`, refuses to start if omp
  reports another folder, and refuses to resume a file outside it (a restored browser tab had
  resumed one from the real store). Local models still work there; cloud logins don't.
- Not done: D-3 (deleting existing test data from the real store).

### Phase 5: transcript, composer and small views (F1–F5, G1–G3)

1. Message actions float over the gap instead of reserving a row; target about 16 px between
   parts of a turn and 28 px between turns.
2. Hide empty thoughts.
3. One shared horizontal inset for the transcript and the composer.
4. Control row priority: access and send never shrink; the extension chip truncates first, then
   the model name, each with a tooltip.
5. Move the field's patch off the text line in light mode.
6. New-session view: a composer with a workspace picker in it; times on recent sessions.
7. Usage tiles: let labels wrap to two lines.

**Done 5 Dec 2026.**

- Spacing: messages sit 20 px apart and a new turn (a user message) 28 px from the last. The
  hover actions float in that gap instead of taking a 24 px row; branch arrows still show there
  without hover.
- Empty thinking blocks were already dropped from saved messages; the streaming turn drops them
  now too. The doubled denial text (F2) is the model repeating the tool error; ompi shows what
  was sent and leaves it.
- Inset: transcript text starts 13 px in, where the composer's text does, and user bubbles end
  13 px from the composer's right edge.
- Control row: mode, access and send keep their size; extension chips shrink first (to 28 px,
  full text in a tooltip), then the model name (to 72 px; its tooltip names the model and
  thinking level).
- Light mode: the composer glow sits low and to the right, under the controls, and fainter.
- New-session view: a prompt box with a searchable project picker (latest project by default,
  "Open a folder…" at the end). Enter starts the session in that project with the prompt, in
  the same view. Recent sessions show their project and age, copies folded.
- Usage tiles: labels take up to two lines before truncating.

### Phase 6: the Technical preset (D6)

Not designed yet. It needs its own pass, mockup first, after Phases 1–5 so it inherits correct
chrome. Scope to settle then: denser rows, more data on screen (token counts per turn, tool
timings, the tree always visible), mono throughout, and which micrographics it adds.

**Start from the original.** The Technical direction is the one already in
`plans/mockups/ui-direction.html` (`?preset=technical`): one canvas with no panel box, log-style
`YOU` / `OMP` turn headers with the time, user messages flush left with a rule, mono tool rows,
glass composer and request card with a cut corner, the dot matrix behind the centre column. Build
that. A separate mockup drawn by mistake on 5 Dec 2026 was deleted.

Found while checking: omp's session files already record, per reply, `usage` (tokens in, out,
cache, reasoning; cost), `duration`, `ttft`, `stopReason` and `model`, and each tool result has a
`timestamp`. If Technical later shows more data than the original mockup does, it can come from
there without changes to omp.

**Done 5 Dec 2026**, from the original mockup.

- Tokens: Technical's own (ground #0b0b0d / #f1efec, panel #17171a, the mockup's text greys,
  `--glass`, `--edge`, `--shine`); it no longer borrows Default's.
- One canvas: the session has no box or edge; the sidebars get 16 px of side room; the current
  session is marked by a 2 px accent edge. Square corners everywhere except dots.
- Transcript: a mono `YOU` / `OMP` header with the time on each message; your messages flush left
  with a 2 px rule, no bubble; tool rows in mono; diffs without a fill, indented.
- Glass on the composer and the request card (blur, `--edge` border, top highlight), the card's
  corner cut with a highlight along the cut, `>` in the accent before the prompt.
- Labels (sidebar sections, question headers, the rewind point, palette groups) in mono capitals;
  the context figure at 36 px; Usage's year as a halftone of accent dots in a glass dialog.
- The field (`glowField`, tested): dots over the whole window, lit at the wave's crests, dimmed
  behind the transcript and both sidebars, rippling out from the composer while a reply
  streams. 10 fps at rest, 25 while busy. The dot spinner and caret are shared with Default.
- Settings: Technical is no longer parked.
- Checked against the mockup side by side in dark, and in light. Not checked: the request card
  and questions in Technical (no approval was raised in the test session).

Default and Minimal were compared with the mockup in the same way. They match, apart from the
changes made on purpose in this plan (progressive header blur, soft panel and composer edges,
fills instead of boxes on code, hover actions floating instead of reserving a row). One fix: a
diff now spans the column, as in the mockup, instead of fitting its widest line. omp writes each step of a reply as its own message; the transcript now groups them
(`groupItems`): a reply's steps sit 10 px apart in one block, with one `OMP` header (Technical) at
the top and one row of actions under the last step, shown on hover anywhere in the reply, whose
copy takes the whole reply. A step that streams joins the block of the reply it continues. Steps
before the last lose their own actions (rewind to a mid-reply step stays in the Tree tab).

**Follow-ups, 5 Dec 2026.**

- Technical's field was too strong over the interface, worst in light mode and on Settings. Now
  everything readable is dimmed under it (transcript 94%, sidebars 90–94%, and on views without a
  composer the whole panel 97%), and in light mode the dots are drawn at half strength.
- Settings › About › "omp to run": every omp found (each on the login shell's PATH, then
  `~/.bun/bin`, `~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin`, `~/.npm-global/bin`,
  `~/.cargo/bin`, symlinks counted once), labelled by what installed it, with its version. The
  choice is kept in `<app data>/omp.json`; order of precedence is `OMPI_OMP_PATH`, then the choice,
  then PATH. New sessions use it; open ones keep theirs. Only one omp is installed on the test Mac,
  so switching between two is untested.
- Lists of hoverable rows in Settings (Projects) have room above and below, so a highlight never
  touches the card's edge.

- Folding (Settings › Appearance › Transcript). Tool calls: Folded (the row only), Preview (an
  edit's first 6 lines fading out with "N more lines · Show all"; other output folded unless the
  call failed), Expanded. The row folds and unfolds; Show all and Show less switch a preview.
  Default Preview. Thinking: Folded (default), Preview (its first two lines under "Thought", a
  click opens it), Expanded; it opens while it streams either way. Checked with a 20-line command
  output and a streaming thought; a long diff wasn't seen (the local model can't make an edit
  omp accepts), and it uses the same preview path.

- Models, omp's settings and MCP (5 Dec). Checked in the e2e host against its own agent folder.
  - Model picker: a strip of providers beside the list (All models, then each provider with a
    brand icon from Simple Icons or two letters, name and count in a tooltip). One provider's view
    lists its whole catalog from `get_available_models`; All keeps omp's ranking.
  - Settings › Models: default thinking, a model and thinking level per role (`modelRoles`, written
    whole), and presets (`modelPresets`: apply, delete, save the current roles). Always writes the
    global layer, whatever `modelRoleStorage` says.
  - Settings › MCP servers: the servers in `<agent dir>/mcp.json`: add, edit, rename, remove and
    Test (stdio and HTTP: initialize, then `tools/list`; SSE isn't tested). Other fields and key
    order in the file are kept. Project `.mcp.json` files aren't listed.
  - Settings › omp settings: a Context card (compact automatically, compact at N %, while idle,
    mid-turn) and every key from `omp config list --json`, searched and grouped, edited through
    `omp config set`/`reset`. Enum choices come from omp's "Valid values" error, as its CLI
    doesn't list them.
  - Auto-compaction shows: a toast when it starts and ends, "Compacting…" in the header, a longer
    divider in the transcript, and Overview's "Compacts at" row with a tick on the meter (from the
    room omp keeps for it). Not seen live: no session here reached its threshold.
  - Message actions sit 5 px under the message, messages 28 px apart, each with a tooltip. "Show in
    tree" did nothing under 1000 px (the right sidebar was refused) and lost its request when the
    sidebar was closed. The right sidebar now opens at any width, taking the left one's place
    under 1000 px.
  - A starting session shows a dot-matrix sketch of a conversation with a light sweeping across it
    and the three real steps (omp, the session, tools and commands), not skeleton blocks. The sweep
    stops with reduced motion.

- Transitions (5 Dec). Switching views cross-fades: the new one comes into focus over 200 ms
  (opacity, a 6 px blur, 4 px rise), the old blurs out in 110 ms. Settings sections do the same
  one after the other, and a session's content does it when it replaces the loading view. Off with
  reduced motion. The loading view itself was checked: it sits centred inside the chat panel (the
  misplaced one in a screenshot was an overlay injected while testing, not the app).
- Agents (omp's task tool), drafted in `mockups/ui-direction.html` ("Mock: agents (next step)"):
  - Transcript: one block per task call. A row per agent (status, name, what it is doing or its
    result, time and cost). In Default and Technical each row has a track of its time (solid
    working, dotted waiting) and a message is an arrow from the sender's track to the receiver's.
    Under it the messages as lines, "A → B, C", one line each, a click opens one; hovering a line
    lights its arrow. Minimal has the rows and lines only.
  - Island: while any run, one line ("2 of 3 agents running · WebQC: writing…") that opens them.
  - Overview: an Agents section; a row opens model, context, steps so far, Open and Stop.
  - Open: the agent's own conversation in the panel, "project / session / agent" in the header (the
    session's name leads back), its assignment as the first message, "Message <agent>" composer.
  - The session's sidebar row counts running agents.
  - Built in ompi (the mockup stays the reference). What omp gives, on 19.4.5:
    - `set_subagent_subscription {level: "progress"}` turns on `subagent_lifecycle` (started,
      completed, failed, aborted; an agent starts again when a message reaches it) and
      `subagent_progress` (status, recent tools, output, model, context, cost). `irc_message`
      carries each message between agents. `get_subagents` lists the running ones,
      `get_subagent_messages {subagentId, fromByte}` reads one's conversation, `steer_subagent`
      writes to a running one as its user, `cancel_subagent` stops one.
    - The session file keeps only the task call's first result (agents still `pending`) and the
      `wait` results. Each agent's conversation is its own file, `<session>/<agent>.jsonl`, with
      the messages it received (`custom_message`, `irc:incoming`). A session read back from disk
      shows its agents from those: `session_tail` now also opens an agent's file.
    - Code: `utils/omp/agents.ts` (model, tested), `session/agents/` (`AgentsBlock`, `AgentThread`,
      `AgentGlyph`), `session/side/AgentsList.vue`; the session exposes `agents`, `agentMail`,
      `activeAgents`, `viewAgent`, `steerAgent`, `stopAgent`.
    - Differs from the draft: a track shows the stretches the agent worked (omp doesn't say which
      part was waiting), and a message line is "A → B" (omp sends one frame per receiver).
      Statuses are working, finished, failed, stopped, and "ended with the session" for a saved
      agent nothing says the end of.
    - Not done: an agent's approval or question shown with its name (they arrive like the
      session's own); the live text of an open agent (its conversation shows finished messages,
      with a line for what it is doing now).

## Part 3: decisions that are yours

| # | Decision | My recommendation |
|---|---|---|
| D-1 | Should the right sidebar be closed by default? | Yes. It matches the reference you sent, and the header readout already shows tokens and cost. |
| D-2 | Nerd Font glyphs: bundle "Symbols Nerd Font Mono" (about 2.4 MB, MIT licence, limited to the private-use range), or only name the installed Nerd Fonts in the stack? | Bundle it. Naming installed fonts works on this Mac only. Bundling means I download one file, which needs your go-ahead. |
| D-3 | Delete the test sessions and the "ompi-e2e" workspace my testing left in your store? And merge or delete the 18 continuation copies? | Delete the test data after you see the list. Leave the continuation copies on disk and only group them in the sidebar. |
| D-4 | Settings layout: section list inside the panel, or replacing the app sidebar while Settings is open? | Inside the panel. The session list stays reachable. |
| D-5 | Order of work. | Phase 1, then 4, then 2, 3, 5, 6. Phase 4 stops new duplicate sessions from being written, so it should not wait. |
