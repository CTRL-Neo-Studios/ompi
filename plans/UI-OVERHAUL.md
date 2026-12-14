# ompi — UI overhaul plan

Written 5 December 2026. Status: plan only; no app code has changed. `plans/FUNCTIONAL.md` runs first: it makes the functions this plan calls exist and work.

The design this plan implements is the static mockup at `plans/mockups/ui-direction.html`. Serve the repo root and open it (`?preset=minimal|default|technical`). Where this document and the mockup disagree, the mockup wins for how something looks and this document wins for scope and order. Reference images are in `references/`.

## 1. What we are building

ompi today is a tab strip over a session pane, with a sidebar and a context panel, built from stock Nuxt UI dashboard parts. The overhaul replaces the shell and every session surface with the mockup's design:

- **One panel on top, everything else on the ground.** The session is the only raised surface. Both sidebars sit directly on the window background and can be hidden; with both hidden the window becomes one borderless sheet.
- **A composer "island"** that also carries anything blocking the model: approvals, questions and plan review appear as a card fused to the top of the composer, not as transcript messages.
- **Harness features as UI, not typed commands**: rewind, the session tree, the browser omp is driving, usage.
- **Appearance presets** the user can switch: Minimal, Default and Technical, plus a light/dark theme and an accent colour.

## 2. Rules the design follows

These came out of the mockup rounds and apply to every component below.

1. **Topology first.** Layout and priority are settled before decoration. Presets change material (tokens, optional graphics), never layout.
2. **One-idea rule.** A graphic is added only where it communicates faster than text: status, progress, trend, direction. No decorative bullets, rulers or ambient art.
3. **Invisible motion.** Animate on state change only, 150–250 ms, ease-out, no overshoot, no linear. Charts draw once on entry; hover may pick out one value. Always honour `prefers-reduced-motion`.
4. **Two textures.** Geist for anything read as prose or labels; Geist Mono only for data (paths, numbers, timestamps).
5. **Readable greys.** Three tiers of text. Secondary text (tool rows, file names, labels) must meet 4.5:1 against its background; the muted tier is for timestamps and shortcuts only.
6. **The field is a subsurface signal.** The dithered wave field never sits behind text as wallpaper. In Default it appears in four places only (§5).

The one standing exception to rule 3 is the field's slow drift at idle, which the user chose deliberately.

## 3. Target layout

```
┌──────────────┬─────────────────────────────────────┬──────────────┐
│ left sidebar │  panel                              │ right sidebar│
│ (on ground)  │  ┌ header: ☰  project / title ⌄  $ ┐│ (on ground)  │
│              │  │ transcript (scrolls under the   ││ Overview     │
│ New session  │  │ header's glass fade)            ││ Artifacts    │
│ Search       │  │                                 ││ Tree         │
│ ▸ project    │  │ ┌ request card (when blocked) ┐ ││ Browser      │
│   sessions   │  │ ├ composer ───────────────────┤ ││              │
│ Usage        │  │ │ mode ⌄  model ⌄    access ↑ │ ││              │
│ Settings     │  └─┴─────────────────────────────┴─┘│              │
└──────────────┴─────────────────────────────────────┴──────────────┘
```

- Left sidebar 248 px, right 272 px. ⌘B and ⌘\ toggle them, as today. The right one hides below 1000 px of window width and the left below 720 px.
- The transcript and island share a 720 px column.

## 4. Appearance system

### Presets

| Preset | What it is |
|---|---|
| **Default** | Starting preset. Clean, with micrographics only where they carry status: dot-matrix spinner and caret, tick-row thinking slider, context dot grid, and the field (§5). |
| **Minimal** | The bare skeleton. Plain ring spinner, gradient thinking slider, a bar for context. No field. |
| **Technical** | Parked. The mockup holds a first direction (seamless dark canvas, glass only on active elements, log-style turn headers, cut-corner request card). It is not scheduled; see §9. |

### Implementation

- `data-preset` and the theme class on `<html>`. Preset differences live in CSS custom properties and a small number of preset-scoped rules.
- Map the mockup's tokens onto Nuxt UI's variables in `app/assets/css/main.css` rather than introducing a parallel set:

  | Mockup token | Nuxt UI variable |
  |---|---|
  | `--ground` | body background |
  | `--panel` | `--ui-bg` |
  | `--text`, `--text-2`, `--text-3` | `--ui-text-highlighted`, `--ui-text-muted`, `--ui-text-dimmed` |
  | `--line` | `--ui-border` |
  | `--hover`, `--active` | `--ui-bg-elevated`, `--ui-bg-accented` |
  | `--signal` (accent) | `--ui-primary` |

- **Accent.** The user picks from Nuxt UI's colour names (the mockup offers ompi orange, amber, emerald, sky, violet, rose). It is applied at runtime through `useAppConfig().ui.colors.primary` and persisted. This changes what `primary` means in the app: today `--ui-primary` is black/white and drives solid buttons. After the change `primary` is the accent, and solid buttons use `color="neutral"`. See decision D2.
- Dark values for Default: ground `#0d0d0f`, panel `#111113`, panel hairline `#222226`.
- Settings gains an Appearance section: preset, theme, accent.

### Motion

Add `motion-v` for enter/leave and layout transitions that CSS handles poorly (the request card growing out of the composer, question slides, the card deck). Simple hover and colour transitions stay in CSS. One shared easing, `cubic-bezier(.2, .8, .2, 1)`.

## 5. The field (Default only)

A warped value-noise wave field, quantised into 14 bands and coloured from near-black through a burnt version of the accent to the accent itself. It drifts slowly at idle and runs about five times faster, slightly brighter, while a reply streams.

It surfaces in four places and nowhere else:

1. **Inside the composer.** A patch of dots clipped to the composer's outline, under a 24 px backdrop blur, so it reads as a diffused glow. It fades out before the edges; nothing is drawn outside the box.
2. **The composer's rim.** The border is lit dimly by whatever part of the field is beneath each point along it (the "breathing light").
3. **The context meter.** Each filled dot of the 100-dot grid takes the field's colour where it sits; the most recent dots run hottest.
4. ~~**Behind a streaming reply.** A faint radial patch rises behind the message while it streams and fades when it ends.~~ Removed 6 December 2026 at the user's word: it read as the field leaking into the transcript. In Technical the header and the strip under the composer stay dark for the same reason.

Borders stay plain hairlines. There are no dotted seams and nothing on the window's outer edges.

**Since W59** (13 December 2026, `plans/W59-living-composer.md`): with "Living composer" on, the patch in the composer is placed by what the user and omp do, and once the drift stops at rest it breathes as a CSS animation that draws no frames; the drift and the breathing are the standing exception to "motion answers a change of state".

**Rendering.** Canvas 2D is enough: the regions are small (one composer-sized patch, 100 DOM dots, one pulse), drawn at about 24 fps and paused when the window is hidden. Build it as one composable (`useField`) that owns the clock and energy and exposes `sample(x, y)`, with one canvas inside the panel. A shader (`shaders` or `vgpu`, both allowed) is only worth adding if Technical's full-window field comes back. With reduced motion it draws a single still frame.

## 6. Component map

| Today | After |
|---|---|
| `app.vue` (`UDashboardGroup`, raised pane, `TabStrip`) | New shell: three-column grid, ground and panel, borderless state |
| `TabStrip.vue` | Removed (decision D1). Session switching moves to the sidebar and the header's title dropdown |
| `AppSidebar.vue` | Rewritten: flat list on the ground, folders with sessions, running indicator, Usage and Settings at the foot |
| `tabs/SessionTab.vue` | Becomes the panel body: header, transcript, island |
| — | `SessionHeader.vue`: sidebar toggles, project switcher, title with session dropdown and search, cost readout (opens Usage), glass fade |
| `session/MessageItem.vue`, `ToolCard.vue` | Restyled: user bubble, flat tool rows, inline diff, message actions row |
| `session/Composer.vue`, `SessionControls.vue`, `ModelPicker.vue` | Island: composer with mode dropdown, model popover containing the thinking slider, access indicator, send |
| `session/SessionDialogs.vue`, `PlanReview.vue`, tool approvals in the transcript | `RequestSlot.vue` hosting `ApprovalCard`, `QuestionsCard`, `CardDeck`, `PlanReviewCard` |
| `session/ContextPanel.vue` | Right sidebar with four tabs: Overview, Artifacts, Tree, Browser |
| `tabs/SettingsTab.vue` | Settings view in the panel (no longer a tab), with the new Appearance section |
| — | `UsageDialog.vue` |
| `tabs/EmptyTab.vue` | New-session empty state in the panel |
| `UDashboardSearch` palette | Kept as is (⌘K) |

`useTabs` currently keeps one pane mounted per open tab so scroll and drafts survive switching. Keep that mechanism under a new name (recently visited sessions stay mounted, with a cap); only the strip goes away.

## 7. Feature specifications

### Header

- `project / Title`. The project crumb is a dropdown that switches projects (with "Open a folder"). The title is plain text at rest; on hover it becomes `[Title | ⌄]`, where clicking the title renames and the chevron opens a searchable list of that project's other sessions.
- The token and cost readout on the right opens Usage.
- The transcript scrolls under the header and dissolves into a blurred gradient; no hard edge.

### Transcript

- User turns are right-aligned bubbles; assistant text is unboxed.
- Tool calls are single rows (`Read path`, `Edited path +2 −1`, `Ran command`), with the diff inline under an edit. `Opened … in the browser` switches the right sidebar to Browser.
- Under each message, on hover or focus: Copy, Edit and resend (user turns), Rewind to here, Show in tree, and the time.
- **Rewind** dims the turns after the chosen one, inserts a "Rewind point" marker and asks for confirmation in the request slot before anything changes. The abandoned turns stay reachable in the tree.
- Streaming: words fade in over 160 ms; a caret marks where text is landing and disappears at the end.

### Island

- **Request slot.** A blocking request grows out of the top of the composer (rounded top, flat bottom, fused). The composer stays usable beneath it. Enter and Esc map to the primary and dismiss actions.
- **Approval card.** Title, one-line reason, the command or path, then `Allow once`, `Always allow here`, `Deny`. Used for commands and for access outside the workspace (`Allow this folder`, `Switch to full access`, `Deny`).
- **Questions card.**
  - One question at a time, with clickable pips to jump to any question, Back / Next, and an "N of M answered" tally.
  - Nothing is sent until Submit.
  - Supports single choice, pick-any and free text.
  - A chosen option can carry a note ("Add a note").
  - Keys: digits choose, ←/→ move, Enter advances.
- **Card deck.** A quick round of statements, one card each: No / Skip / Yes by button, arrow keys or dragging the card; Undo takes back the last answer.
- **Mode** is a dropdown left of the model (Plan, Build, plus user-defined modes such as Writing or Discuss, and "New mode").
- **Model** opens a searchable popover; the thinking slider lives inside it, as in omp.
- **Access** is always visible on the right of the composer row and shows what omp may do without asking. Three levels: Ask first, Edits allowed (default), Full access (shown in the warning colour). The mockup's "Workspace only" label is dropped; see §8.

### Right sidebar

- **Overview**: context (percentage, the dot grid, breakdown rows that highlight their share on hover) and changed files.
- **Artifacts**: pages, tables and files omp made in the session. Placeholder list until omp artifacts exist.
- **Tree**: turns only, one connector per level, the current path solid and other branches hollow; search; `Switch here`, `Summarize and switch`, `Label`.
- **Browser**: a live view of the headless browser tab omp is driving, with the URL, `Open in a window` and `Take over`.

### Usage

A dialog opened from the sidebar or the header readout. Overview: four stats (tightest quota, past year, last 30 days with a sparkline, busiest day), quota bars labelled by percent used, and a year of activity as a heatmap. A second tab breaks the last 30 days down by model. Hovering a sparkline bar or a day reads out that one value.

## 8. What depends on omp and the bridge

This is now settled in `plans/FUNCTIONAL.md`, which checked each feature against omp 19.4.4's source. Its function catalogue (§6 there) is what this plan may call. Four findings change what the mockup shows:

| Mockup | What omp allows | What the UI does instead |
|---|---|---|
| "Workspace only" access | omp has no sandbox or path allowlist; shell commands cannot be confined. | Three honest access levels, plus the outside-workspace card for file tools only. The default is named for what it does, not "Workspace only". |
| A note attached to a chosen option | omp drops notes over RPC. | The note field stays; notes are sent as a follow-up message right after the answers. |
| Rewind | Conversation only; omp has no file restore. | The confirmation card says files are not restored. |
| Live browser preview | Not observable over RPC with omp's default engine. | URL, tab list and the last screenshot, plus "Open in a window". A live view depends on a separate spike. |

Questions, the card deck, the tree, labels, usage and the model picker all exist in omp and are buildable as designed.

## 9. Order of work

Each phase leaves the app working and can be merged on its own. Every phase ends with `bun run typecheck`, lint, the existing tests, and a pass in the running app in both themes.

**Phase 0 — the functional plan.** Phases F0–F4 of `plans/FUNCTIONAL.md` must be done before Phase 3 here. Phases 1 and 2 need only F1–F3 and the session manager from F5.

**Phase 1 — foundations.** Tokens, presets, theme and accent in `main.css` and app config; the Appearance settings; Geist Mono for data. No layout change. The existing UI should look close to the mockup's palette afterwards.

*Done 5 Dec 2026.* The mockup's light and dark tokens are mapped onto Nuxt UI's variables in `main.css` (ground, panel, three text tiers, hairlines, translucent hover/active fills, add/del/warn as success/error/warning); Default's deeper dark values are keyed on `data-preset`. `--ui-radius` is 5 px, so the pane's `rounded-lg` is the mockup's 10 px; the pane is solid with a hairline and no shadow. Buttons default to `color="neutral"` (D2), so the accent (orange by default, as in the mockup) only reaches status and current-item marks. A `num` utility sets figures in Geist Mono with tabular digits outside Minimal and in Geist inside it; the existing `tabular-nums` figures use it. Technical is shown but disabled in Settings while parked, and borrows Default's tokens. The Appearance section itself came with F8. Checked in the e2e harness in Default/dark and Minimal/light; lint, typecheck and 120 TS tests pass. Not done here: `motion-v` waits for Phase 4, where it is first needed.

**Phase 2 — shell.** New three-column layout, sidebars on the ground, hide/show and the borderless state, the header with project and session switchers and the glass fade. Remove the tab strip and move Settings into the panel. Keyboard shortcuts that referred to tabs are re-pointed (decision D1).

*Done 5 Dec 2026.*
- **Shell** (`app.vue`, `.shell` in `main.css`): the mockup's grid (248 / panel / 272 px, 8 px top and bottom). A hidden sidebar's column shrinks to 8 px while its contents keep their width and fade, and it is `inert`. With both hidden, the panel's edge goes and the window takes the panel's colour. The left sidebar hides below 720 px and the right below 1000 px; the user's own choice is remembered in localStorage.
- **Left sidebar** (`AppSidebar.vue`): rewritten as a flat list on the ground. It has New session and Search, then each project as a folder that can be folded, with its sessions under it. Forks nest under their parent, a ring spinner marks a running session, a dot marks one waiting for an answer, and every other row shows a short age (`2h`). A hover `…` opens the session and project menus. "Open a folder…" ends the list and Settings sits at the foot.
- **Header** (`SessionHeader.vue`): the two sidebar toggles, the project crumb (switches to that project's latest session, or opens a folder), and the title. Clicking the title renames the session; the chevron opens a searchable list of the project's sessions. Tokens in context and the session's cost (`get_session_stats`, refreshed when a turn ends) open the right sidebar's Usage section until Phase 6. The transcript scrolls under the header's blurred fade (`.glass-bar`), and the header is the window's drag region.
- **Right sidebar:** the existing `ContextPanel` moved out of the session pane onto the ground. There is one per visited session, kept mounted. `showSideTab()` opens it on a given section.
- **Tab strip removed (D1).** `useTabs` keeps the views, which now stay mounted: up to `RECENT_VIEWS` (8), most recent first, with Settings and the new-session view each existing once. Older quiet views are dropped. The name still says "tab": renaming it touches every caller for no change in behaviour, so it waits for a quieter moment.
- **Shortcuts:** ⌘T opens the new-session view, ⌘N starts a session in the current project, and ⌘W closes the view and returns to the previous one. ⌘1–9 go to the 1st–9th most recent other view, and Ctrl-Tab goes back one. The palette's Tabs group became Recent.
- **Checked** in the e2e harness at 1280, 900 and 700 px:
  - switching sessions from the title list;
  - ⌘1, ⌘B, ⌘\ and the borderless state;
  - Settings in dark;
  - ⌘W back to the session;
  - ⌘T, then a reload that restored the recent order.
- **Tests:** lint, typecheck and 121 TS tests pass.
- **Not checked:** the window drag regions and the traffic-light clearance, which only the real app shows.
- **Still to do:** Usage at the sidebar's foot comes with Phase 6, and Default's dot-matrix spinner waits on D3.

**Phase 3 — transcript.** Message and tool-row restyle, inline diff, message actions, rewind flow, streaming motion.

*Done 5 Dec 2026.*
- **Messages** (`MessageItem.vue`): user turns are right-aligned bubbles and replies are unboxed. `UChatMessages` keeps scrolling but its own wrappers are `naked`.
- **Actions row:** under each message on hover or focus. It holds copy (a tick confirms), edit and resend, rewind to here, show in tree, a `…` menu (retry, fork from here, label) and the time; replies also show their model. The branch arrows (`1/2`) stay visible whenever a message has siblings. "Continue from here" left the message menu; rewind covers it.
- **Tool rows** (`ToolCard.vue`, wording in `toolCallView`): one row per call, e.g. `Read path`, `Edited notes.md +1 −1`, `Ran command`, with a running/finished verb per tool. An edit's diff sits inline under its row. Other output opens from the row and starts open on a failure. `Opened … in the browser` switches the right sidebar to Browser.
  - Consecutive calls form one block (`TurnParts.vue`, shared by saved messages and the live turn).
  - omp 19's `edit` takes a patch, not a `path`, so the row reads the file from the patch's `[path#hash]` header, falling back to the result's `details.path`.
  - Approvals still show under their row until Phase 4.
- **Rewind** (`rewindPlan` in `transcript.ts`, `session.rewind`): checked against omp 19.4.4's `navigateTree`. A user message as target moves to just before it and hands its text back; any other entry becomes the leaf.
  - **On a user message:** it and everything after it go, and its text returns to the composer.
  - **On a reply:** the conversation ends at that reply.
  - **The preview:** the turns that would go are dimmed under a "Rewind point" marker, and a card above the composer asks first. The card says how many go, that they stay in the tree, and that files aren't changed back. Enter rewinds, Esc cancels. The preview is dropped if the branch moves or a turn starts.
  - The card moves into the request slot in Phase 4.
- **Show in tree:** opens the Tree section and picks out that row for a moment.
- **Streaming:** comark's own stream effects, now a direct dependency (`comark` 0.10.0, already installed under `@comark/vue`). `fade()` fades each word in over 160 ms and leaves code blocks whole; comark's stylesheet turns it off for reduced motion. `caret()` draws a still 2 px bar that goes when the reply ends.
- **Fixed on the way:**
  - Text placed in "the" composer (palette commands, rewind) went into every mounted session's composer. Now only the session in front takes it.
  - The ring spinner is one global `.spin` rule.
- **Checked** in the e2e harness with gemma4, dark and light:
  - a live turn with an edit: 68 fade spans and the caret appeared, and the caret went at the end;
  - the edit row and its diff;
  - a failed `eval` row opening its output;
  - rewind on a user message: three turns left the branch, they show hollow in the tree, and the text was back in the composer;
  - Esc cancelling a preview;
  - show in tree.
- **Tests:** lint, typecheck and 124 TS tests pass (new ones cover `rewindPlan`, tool verbs and edit-patch paths).
- **Not done:** Default's dot-matrix caret waits on D3, like the spinner.

**Phase 4 — island.** Composer, mode dropdown, model popover with thinking slider, access indicator, the request slot and its four cards. Plan review moves into the slot. This is the largest phase; the questions state (answers, notes, navigation) and the deck are pure logic and get unit tests in the style of `app/utils/omp/*.test.ts`.

*Done 5 Dec 2026.*
- **The island** (`SessionTab.vue`): the request slot sits fused to the top of the composer, sticky at the bottom of the transcript.
- **Composer** (`Composer.vue`, `SessionControls.vue`): one bordered box holding queued messages, attachments, the text and a row: attach, mode ⌄, model ⌄, extension status, the access level on the right, and send.
  - Default makes it frosted with a hairline of light on top (the mockup's glass); Minimal keeps it plain.
  - The context bar left the row; the header shows tokens, and Overview gets the meter in Phase 5.
- **Mode:** a dropdown left of the model, ending in "New mode…" (which opens Settings).
- **Model** (`useModelList`, shared with the resume picker): a searchable popover over omp's ranked picker. It holds the thinking slider (`ThinkingSlider.vue`) and Fast. The slider is ticks with an accent head in Default and the gradient bar in Minimal. ⌘M and the palette open it.
- **Access:** renamed to Ask first, Edits allowed and Full access (in the warning colour), always visible on the right.
- **Request slot** (`RequestSlot.vue`): one card at a time, in order: a pending rewind, omp's dialogs as they arrived, then plan review. A count shows when more wait.
  - The card grows out of the composer with a `grid-template-rows` transition and folds back when answered; the warning marker rings once.
  - Approvals use the mockup's warm card; questions, choices, rewind and plan review use the calm one.
  - A new card takes focus unless the user is mid-message. Enter and Esc act on it from inside the card or from an empty composer.
  - Dialog time limits are enforced here, for every dialog.
- **Approval card** (`approvalView`, tested): "Run this command?" and the like, then the command, then Allow once ↵, Allow for this session, Always allow here, Deny esc. The bridge's file guard reads "Reach outside this workspace?" with what allowing adds, and keeps its own options. Tool rows now only say "needs your approval".
- **Questions card** (`QuestionsCard.vue`, logic in `questions.ts`, tested):
  - One question at a time, with pips, Question N and an "N of M answered" tally. Back and Next move through; nothing is sent until Submit.
  - Single choice, pick-any, "Other", text, number and date fields. Text before a question shows as its context.
  - "Add a note" appears on a chosen option; notes go as a follow-up message.
  - Keys: digits choose, ← → move, Enter advances, Esc cancels.
  - omp's older `ask` questions run through the same form model (`askForm`/`askReply`).
- **Card round:** a form's cards come after its questions, one at a time. No, Skip and Yes work by button, arrow key or drag past 80 px, and Undo takes back the last.
- **Plan review:** in the slot as a calm card, with Approve (and the new-session and compact variants), Revise and Save plan.
- **Removed:** `SessionDialogs.vue` and `FormDialog.vue`, which the slot and the questions card replace.
- **Not added: `motion-v`.** The slot's grow and fold is a CSS grid transition, the question slide a keyframe, and the deck plain pointer events as in the mockup. Nothing needed a layout animation library; add it if Phase 5–7 does.
- **Checked** in the e2e harness with gemma4:
  - the composer row;
  - the model popover with both slider styles;
  - the access menu;
  - a bash approval arriving focused and fused, allowed with Enter;
  - a second one denied with Esc from the empty composer;
  - omp's `ask` with two questions, answered by keys with a note (gemma echoed both answers, and the note went as its own message);
  - the rewind card in the slot, cancelled with Esc, in dark and light.
- **Tests:** lint, typecheck and 130 TS tests pass.
- **Not exercised live:** the card round and plan review (gemma won't produce them on request; the round's logic is unit-tested), the file-guard card in its new form, the "N waiting" count, and a dialog time limit.

**Phase 5 — right sidebar.** Overview with the context meter, Tree (ported from `ContextPanel.vue`), Artifacts, Browser (scope depends on its spike).

*Done 5 Dec 2026.*
- **The sidebar** (`ContextPanel.vue`): the mockup's text tabs Overview, Artifacts, Tree and Browser over plain sections (`.side-pane`, `.side-sec` and `.side-note` in `main.css`). `showSideTab(tab, entryId?)` opens a section.
  - Usage has no tab: five didn't fit in 272 px. Overview links to it ("Usage, quotas and history ›") and the header's readout opens it, until the Phase 6 dialog replaces it.
- **Overview** (`OverviewPanel.vue`):
  - **Context:** Minimal shows "N% used" with a bar. Default shows the large figure over a 100-dot grid, one dot per percent, drawn once; hovering a breakdown row picks out that part's dots.
  - **The figures** come from omp's categories (`contextParts`, `contextDots`, tested) and refresh after each turn. They match the header's token count.
  - **The auto-compact buffer** is room kept free, not content, so it is listed as "Kept for compaction" and left out of "used". An earlier draft counted it, which showed 43% for a 13% conversation.
  - **Below:** Changes (the branch's changed files as plain rows), Compact, and the Usage link.
- **Tree** (`TreePanel.vue`, `TurnBranch.vue`, logic in `sidebar.ts`, tested):
  - Turns only: each user message with its step count. A run of single answers stays in one column; where a turn branches, its answers go one level in under one connector line.
  - The current branch is solid, other branches hollow, and the current turn takes the accent. A label shows as a pill.
  - Search lists matches; picking one selects its turn.
  - A hollow turn offers Switch here, Summarize and switch, and Label. A turn on the current branch offers Show in the chat and Label; rewinding stays on the message. Right-click adds Fork from here.
  - "Show in tree" on a message selects the turn it belongs to (`turnOf`).
  - This replaces the old entry graph and its Conversation/All filter.
- **Artifacts:** name over "kind · size · time" rows, opening in place as before, with reload in the note line.
- **Browser** (§8's reduced scope; the live-view spike stays on its own branch): an address bar over the last screenshot, "Driven by omp" with the tab count and tabs, Open in a window / Run headless, the visited pages folded away, and a note.
- **Checked** in the e2e harness on a session with branches, dark and light, Default and Minimal:
  - the grid and hover;
  - the figures against the header;
  - the tree's levels;
  - Switch here to a hollow turn (the path re-drew around it);
  - Show in tree;
  - Artifacts rows;
  - the Browser pane with example.com's screenshot;
  - the Usage link and back.
- **Tests:** lint, typecheck and 134 TS tests pass.
- **Not exercised:** Summarize and switch (it needs the model to write a summary) and labels from the tree.

**Phase 6 — usage.** The dialog, once the data source is known.

*Done 5 Dec 2026.*
- **The data source.** `omp stats --json` covers only 24 hours (FUNCTIONAL F7's gap), but omp keeps every assistant message's time, model, tokens and cost in `stats.db` beside its agent folder (`~/.omp/stats.db`, table `messages`). It brings that database up to date whenever `omp stats` runs.
  - The new `omp_history` command (`src-tauri/src/history.rs`, `rusqlite` with bundled SQLite) runs `omp stats --json` first, then reads the database read-only. It returns totals per local day for a Monday-aligned year, and per model for 30 days.
  - The table is omp's own and undocumented, so a missing database or column is an error shown in the dialog. Rust tests cover the sums and the missing case.
  - The real history (30k messages over 57 days) loads in about 1.5 s.
- **The dialog** (`UsageDialog.vue`, figures in `usage.ts`, tested).
  - **Overview:**
    - **Stats:** the tightest quota, the past year, the last 30 days with a sparkline and the busiest day.
    - **Quotas:** bars labelled by percent used with reset times, warning at 70% and error at 90%.
    - **Activity:** a year as a GitHub-style heatmap (Monday-first weeks ending today, month labels, four levels by quartile of active days), with "N active days · longest streak M days".
  - **By model:** the 30 days per model with a share bar, requests and cost.
  - **Hover readouts:** hovering a sparkline bar or a day reads out that one value. The sparkline bars have full-height hover targets.
  - **Free models:** when nothing cost anything (local models only), requests stand in for spend throughout.
  - **Controls:** Refresh (which re-asks for quotas too) and Close or Esc. "Updated Ns ago" shows when the data was read.
- **Entry points:** Usage at the sidebar's foot, the header's tokens and cost readout, the palette, and Overview's "All usage and quotas".
  - The temporary Usage section left the right sidebar (`UsagePanel.vue` removed).
  - This session's own totals (cost, tokens, cache, messages and tool calls) moved into Overview.
- **Fixed on the way:** modal, slideover and drawer overlays used `bg-elevated/75`, which Phase 1's translucent elevated fill made nearly clear. They now use the mockup's scrim: the ground colour at 55% with a 6 px blur (`app.config.ts`).
- **Checked** in the e2e harness against the real history, dark and light:
  - all four stats;
  - the quota bars;
  - the heatmap and its day readout;
  - the sparkline readout;
  - By model;
  - opening from the sidebar and from the header;
  - closing with Esc.
- **Tests:** lint, typecheck, 138 TS tests and 33 Rust tests pass; clippy is clean.
- **Still worth raising upstream:** a `--range` flag on `omp stats --json`. That would let ompi drop its read of omp's private database.

**Phase 7 — the field.** `useField`, the composer patch and rim, the context meter colouring and the streaming pulse. Last on purpose: it sits on top of finished surfaces and can be tuned without blocking anything.

*Done 5 Dec 2026.*
- **The maths** (`app/utils/field.ts`, tested), ported from the mockup:
  - Hashed value noise, three-octave fbm, domain warping (`wave`) and smoothstep.
  - `advance`: energy eases toward "a reply is streaming" and back down faster; the clock runs about five times faster at full energy.
  - The 14-band palette: near-black (near-white in light) through a burnt accent to the accent and a warmer highlight.
  - `patch`: radial dot patches in field space, so every place samples one continuous field.
- **The loop** (`useField`):
  - One canvas (`.field-under`) under the panel's content, sized to the panel each frame. It draws at about 24 fps (measured 100 frames in about 4 s).
  - It pauses while the document is hidden; checked, since it drew nothing while the browser pane was in the background.
  - With reduced motion the clock stops and a still frame is redrawn twice a second to follow the layout.
  - The accent is read through a probe element and a 1×1 canvas, so Tailwind's oklch colours come back as RGB, and the palette is rebuilt when the accent or theme changes.
  - A drawing error is reported once and the loop carries on.
  - Default only: Minimal hides the canvas, clears the rim and leaves the meter plain.
- **The four places, and nowhere else:**
  1. **Inside the composer:** a patch clipped to its outline (square-topped when fused to the request slot), diffused by the frosted glass.
  2. **The rim:** `--rim` on the new `.island` wrapper, painted as a 1 px masked ring. It takes the field's colour along the top, strongest over a crest.
  3. **The context meter:** each filled dot takes the field's colour where it sits (`meterColour`), the newest hottest, recoloured on a slower beat with a 0.4 s linear transition.
  4. **Behind a streaming reply** (`[data-live-turn]`): rises with the energy and fades after.
- **Tuned:** the mockup's streaming pulse was bright enough to sit behind the reply as wallpaper (§2 rule 6), so it is capped at the burnt middle bands (`PULSE_MAX`) at about half the mockup's gain.
- **Checked** in the e2e harness with gemma4 and the orange accent:
  - the composer glow and rim at rest, dark and light;
  - the meter's colours;
  - energy rising to 1 while a reply streamed and back to rest about a second after it ended;
  - the pulse behind the reply, legible after tuning;
  - Minimal turning all of it off.
- **Tests:** lint, typecheck, 142 TS tests and 33 Rust tests pass.
- **Not exercised:** reduced motion (the browser here can't emulate it), and the cost on a slow machine. If it shows, cut the frame rate or the composer patch's cell count first.
- **Dev only:** `window.__ompiField` exposes the frame count, energy and canvas for inspection.

With this, the plan's seven phases are done. D3 was settled the same day (below); what's left is the parked Technical preset.

**Parked — Technical preset.** Revisit after Phase 7. The mockup's Technical direction is a starting point, not a specification.

## 10. Decisions

The user ruled on 5 December 2026 that open questions follow the mockup:

- **D1. Tab strip: removed.** Sessions are chosen in the sidebar or the title dropdown. Recently visited sessions stay mounted. ⌘T, ⌘W, ⌘1–9 and Ctrl-Tab are re-pointed to new session, close the session view, and recent sessions.
- **D2. Solid buttons stay neutral.** The accent marks status only (spinner, caret, current item, slider head, the field).
- **D4. The Artifacts tab ships from the start**, listing the session's own files.

Still open:

- **D3. Micrographics pack licence: redrawn (ruled 5 Dec 2026). Reversed 6 December 2026:** the pack is now licensed, and ompi uses it (`QOL1-PATCH1.md` P2–P3: copies in `public/micrographics/`, the loader for spinner and caret). The 3×3 ring below and `utils/dots.ts` are gone. The mockup's dot-matrix frames came from the Fox Rockett "Micrographics Vol.1" pack in `new-outside-items/`, untracked and not shipped. ompi draws its own instead.
  - **The glyph** (`app/utils/dots.ts`, tested): a 3×3 grid where a bright head runs clockwise round the eight outer dots with a fading two-dot tail, the centre dim. Eight frames at 110 ms, as in the mockup.
  - **How it renders:** each frame is an SVG mask, and the keyframes (`ompi-dots`, injected once by `plugins/dots.client.ts`) step through them with `steps(1)`. No timers; every spinner shares the one animation.
  - **Where:** in Default, the existing `.spin` (sidebar rows, tool rows) and the streaming caret (`.stream-caret`, 9 px after the last word) take the glyph in the accent, from `main.css`. Minimal keeps the ring and the bar. Reduced motion slows it to a quarter speed rather than stopping it, since it only shows while something runs.
  - **Checked** in the e2e harness: a 48 px and a 12 px copy stepping through frames, then a real reply with the caret and the running session's sidebar row both on `ompi-dots`.


## 11. Out of scope

- The Technical preset beyond what the mockup already holds.
- A provider rail in the model popover.
- Changes to the Rust host, the RPC layer or the bridge. Those are `plans/FUNCTIONAL.md`.
- Windows- and Linux-specific window chrome.
