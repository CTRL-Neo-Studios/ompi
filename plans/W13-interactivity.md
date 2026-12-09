# W13 — Interactivity — plan

Written 7 December 2026. Status: done (W13.1–W13.5, §6). Direction: interface first, commands second
(`AGENTS.md`), and its rule "What earns space": what the model does and makes shows in the
conversation first.

## 1. What people did when trying ompi

Nine observations from the user, 7 December 2026, each with what the code does today.

| # | Observation | Today | Cause |
|---|---|---|---|
| O1 | They scroll back and click an answered questions card, expecting it to show something | `AskCard.vue` is plain text: each question over its answer. Only a context menu ("Copy answers") | Nothing is clickable |
| O2 | They squint at a picture and click it for a larger one | `OmpImage.vue` and the Markdown image are a bare `<img>` | No preview anywhere |
| O3 | omp opens several browser tabs; ompi shows one viewport | `side/BrowserPanel.vue` shows the newest screenshot and lists tabs as text (`browser.tabs` in the bridge) | One screenshot for the session, not one per tab |
| O4, O7 | omp makes artifacts unprompted; they are wanted only when asked for | The bridge's `ARTIFACTS` message tells omp to make an artifact for any "page, document, drawing, chart, table of data, standalone program" | ompi's own instruction |
| O5 | They open a project's "…" menu to delete it; there is no such option | `AppSidebar.vue` `workspaceActions`: New session, Reveal in Finder, and "Remove from sidebar" only for a folder the user added | A project found in omp's session store has no way out of the list |
| O6 | Drawings arrive as SVG code, or as artifacts | `OmpMarkdown.vue` renders a ` ```svg ` block as code | omp's system prompt tells the model the block "renders inline as an image" (`prompts/system/system-prompt.md`, `renderSvg`); ompi never did |
| O8 | Artifacts in the side panel load slowly, the panel doesn't respond meanwhile, and switching tabs loads again | `ContextPanel.vue` shows each tab with `v-if`, so every switch mounts `ArtifactsPanel` again, which calls `artifact_history`; that replays the whole session file (`artifacts.rs` `history` → `replay`). It runs again each time a turn settles | A full replay per mount and per turn. Why the panel stops responding isn't measured yet |
| O9 | People who know omp miss its "prose": the model's work shown plainly in the conversation | Thinking and tool output fold by default (`settings.transcript`); to-dos, jobs and agents live in the side panel | See §2 |

## 2. omp's prose

omp has no panels, so everything is in the conversation, and its system prompt promises the
model a set of inline visuals (`prompts/system/system-prompt.md`, each behind an omp setting):

| Promise to the model | omp setting | ompi today |
|---|---|---|
| A ` ```svg ` block renders as an image, coloured by the reader's theme (`currentColor`, `--fg`, `--muted`, `--border`, `--surface`, `--accent`, `--success`, `--warning`, `--error`, `--c1`…`--c6`) | `tui.renderSvg` | Code |
| A ` ```mermaid ` block renders as a diagram | `tui.renderMermaid` | Code |
| A table of numbers is charted underneath | `tui.autoGraph` | Table only |
| `<img src>` and `<iframe src>` on their own line render inline | `tui.renderEmbeds` | Not checked |
| A reply may open with an emoji as a reaction | `reactions` | Not checked |

The model writes for these, so where ompi doesn't render one the reply reads as broken. That,
and artifacts taking what should be inline (O4), is the part of "prose" that is known. The rest
needs a side-by-side look (W13.0).

## 3. Design

| For | Change |
|---|---|
| O6 | A ` ```svg ` block renders as a picture in the reply, with "Show code" and Copy on it. Shown through an `<img>` (no scripts, no network), with the theme's colours written into the drawing so omp's variable names work in light and dark |
| O4, O7 | The artifacts message is rewritten: make an artifact only when the user asks for one (a file, page or document to keep or open); otherwise answer in the conversation, drawings as ` ```svg `. The Settings switch stays and its wording follows |
| O2 | One preview for every picture: click (or Space on a focused one) opens it fitted to the window; Escape closes. Pasted, tool, model and Markdown images, inline drawings, browser screenshots |
| O1 | An answered card opens on click: the questions as asked, every option, the one picked marked, typed answers and notes. Read-only |
| O5 | Every project's menu gets "Hide from sidebar" (sessions kept; undo in Settings › Projects) and "Delete its sessions…" (count shown, confirmed, not undoable) |
| O8 | The artifact list belongs to the session and loads once; it refreshes only after a turn that wrote an artifact. The host keeps its replay per session file and reads only what was appended. Views stay mounted (W12.1). Measured first |
| O3 | The Browser view lists omp's tabs; each has its own latest screenshot and address; picking one shows it. Depends on W13.0 |
| O9 | The remaining items from W13.0's list, each placed by the rule in `AGENTS.md` |

## 4. Decisions (defaults taken; say to change)

| # | Question | Default |
|---|---|---|
| W13.D1 | Pinia or Pinia Colada for O8? | Neither. The reload comes from unmounting the tab and replaying the file; keeping the list on the session object and the replay in the host fixes both without a store or a new dependency |
| W13.D2 | How is an SVG shown safely? | As an `<img>` from the block's text, never as page elements: model output is untrusted |
| W13.D3 | Turning something already in the reply into an artifact | "Keep as artifact" on an inline drawing or code block, later; W13 only stops the unprompted ones |
| W13.D4 | Mermaid, table charts, embeds | After SVG, in W13.5; a drawing library would be a new dependency and is asked about then |
| W13.D5 | What "delete a project" means | Hide (default action) and delete its sessions (separate, confirmed). The folder on disk is never touched |
| W13.D6 | Sessions that already carry the old artifacts message | They keep it; the new wording reaches new sessions |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W13.0 | Probes: (a) the same session in omp's terminal and in ompi, listing what the terminal shows that ompi doesn't; (b) which of §2's promises reach the model in RPC mode and whether ompi can turn off those it can't keep; (c) whether a screenshot per browser tab can be had; (d) time the artifact list on a large session and find what blocks the panel | Findings in §6 |
| W13.1 | Inline drawings (O6) and artifacts on request (O4, O7) | Unit tests for the SVG-to-image step (variables, a script in the input); e2e: "draw me a diagram" gives a picture in the reply and no artifact; "make that an artifact" makes one |
| W13.2 | Picture preview (O2), the answered card (O1), the project menu (O5) | e2e for each |
| W13.3 | Artifact loading (O8) | The W13.0 timing again; e2e: switching views doesn't reload |
| W13.4 | Browser tabs (O3) | e2e with two tabs |
| W13.5 | The rest of omp's prose (O9) | Per item |

W13.3 and W13.4 change the side panel, so they come after W12.1.

## 6. Findings

W13.0 hasn't run; W13.1 was taken first. What it found:

- **omp doesn't tell the model about drawings in RPC mode.** Its visuals (`renderSvg`,
  `renderMermaid`, `renderEmbeds`, `autoGraph`) reach the system prompt only when
  `tuiTranscript` is on (`sdk.ts`), which is the terminal UI alone. So the bridge now adds its
  own "Drawings" section to every system prompt, the same rules as omp's.
- **The artifacts message** now asks for an artifact only on request, and names the inline
  forms (an `svg` block, a table, a code block, prose) for everything else. The setting reads
  "Artifacts on request". Sessions that already had the old hidden message keep it (W13.D6); the
  system prompt carries the new wording to them too.
- **Rendering:** a comark plugin marks each ```svg fence after highlighting and the security
  pass; `OmpPre` shows it as an `<img>` of a `data:` URL, with the theme's colours written in
  (`useSvgPalette`, read again when `<html>` changes) and "Show code" / "Show drawing".
- **Models get the XML and the names wrong.** gemma4 (the harness's model) wrote a repeated
  attribute, which an `<img>` refuses, and invented `--surface-1` and `--color-foreground`. A
  drawing that fails to load is read again by the HTML parser and written back out as XML; a
  name outside the list takes its own fallback, else the colour its words point at, else the
  text colour. Still failing, it stays code.
- **e2e, gemma4, one try each:** "Draw a diagram: three boxes labelled Plan, Build, Ship…" gave
  an `svg` block, shown as a picture, and no artifact; switching to dark redrew it in dark
  colours. "Make that diagram an artifact I can keep" wrote `local://artifacts/devops-pipeline.svg`
  and showed its card.
- **W13.2, pictures (O2).** Nuxt UI's prose image already zooms (Markdown images used it), so
  session pictures (`OmpImage`: pasted, tool, model) and inline drawings render through it: a
  click, or Enter on the focused picture, shows it fitted to the window; a click or Escape
  closes it. e2e: a pasted logo opened full-window and closed on Escape. Browser screenshots are
  left to W13.4.
- **W13.2, the answered card (O1).** `askSummary` keeps each question's options and picks
  (older `questions` from omp's result, forms from the parsed form; picks of a form found by
  label in the joined answer). An answered card with options opens on a click or Enter: every
  option, the picks with a check. e2e: a five-question card from the harness showed all options
  with the picks marked.
- **W13.2, the project menu (O5).** Every project's "…" (sidebar and Home) has "Hide from
  sidebar" and, with sessions, "Delete its sessions…", confirmed with the count; Settings ›
  Projects lists hidden projects with "Show in sidebar". Hiding keeps a project's sessions and
  settings (`workspaces.json` `hidden`); deleting closes their open views and removes them from
  omp's store, never the folder. e2e: hide, then show from Settings; the delete dialog read
  "Delete all 44 sessions in workspace?" and was cancelled (not run on the harness's sessions).
- **W13.3, artifact loading (O8; W13.0 (d)).** On the user's largest session (107 MB, 5 548
  files in its folder) the host answers fast: list 11 ms (capped at 2 000 entries) and history
  82 ms in a release build. The freeze was the panel: it mounted a context-menu component per
  file, all 2 000, inside a closed `<details>`. Now those rows render only while the list is
  open, at most 200 with "And N more: show the folder in Finder", and rows share one `v-menu`.
  Same session in the harness (debug host): Artifacts showed in 4.3 s with a 3.1 s frozen frame
  before, 1.2 s with a worst frame of 27 ms after. The rest is the debug host's replay; views
  stay mounted (W12.1), so going back doesn't load again.
- **W13.0 (c), a screenshot per browser tab.** omp's tab registry (`listTabs`) gives each tab's
  name, address and title, but taking a screenshot of a tab goes through `runInTab`, which needs
  a tool session an extension doesn't have. Screenshots in the transcript don't say which tab
  they came from. So W13.4 can list the tabs with address and title and keep the one newest
  screenshot, or ask omp for a per-tab capture; a decision for the user.
- **W13.4, browser tabs (option A, chosen by the user; since W20 each tab is a sidebar tab with
  its own screenshot, plans/W20-sidebar-tabs.md).** The Browser view lists every tab omp
  has open, title and address, the last one marked; a tab opens its address in the user's
  browser. The newest screenshot opens full-window, and a line under it says it is the newest of
  any tab and reveals where it was taken. e2e: gemma4 opened tabs "one" and "two"; both listed,
  the screenshot zoomed.
- **W13.5, omp's other visuals.** omp draws mermaid and maths with renderers an extension can't
  import (`@oh-my-pi/pi-tui` and `@oh-my-pi/pi-natives` don't resolve from a bridge; probed), so
  with the user's go-ahead ompi added `beautiful-mermaid` (SVG, loaded on first use) and `temml`
  (LaTeX to MathML, loaded on first use), and draws table charts itself (`OmpChart`). One comark
  plugin, `utils/markdown-visuals.ts`, marks them: ```mermaid fences as `diagram`, maths
  (`$…$`, `$$…$$`, `\(…\)`, `\[…\]`, turned into marked inline code before parsing so `_` and `*`
  survive; prices and code left alone) and tables whose columns hold numbers in one unit
  (`chart`). The bridge's prompt section is now "Visuals": tables for numbers, mermaid for flows,
  svg for the rest, LaTeX for maths, as omp's terminal prompt says. e2e, gemma4, one reply: a
  mermaid flowchart drawn as a diagram, a build-time table with a bar chart under it, and
  `A = \pi r^2` as maths; light and dark. Two fixes on the way: a diagram's SVG keeps its own
  colour variables (themed again it came out black), and the series colours are Tailwind's
  `--color-*` (`--ui-color-*` don't exist). The chart first drew scaled to half its size; it is
  drawn one unit a pixel now, only scaled down in a narrower column.
- **Left out:** `<img>` and `<iframe>` embeds and emoji reactions (omp's `renderEmbeds`,
  `reactions`) aren't promised in RPC mode and weren't added; the side-by-side look at one
  session in omp's terminal wasn't run.
