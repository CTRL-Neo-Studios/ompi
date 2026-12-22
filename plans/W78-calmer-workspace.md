# W78 — A calmer workspace

Written 22 December 2026. Status: agreed as proposed, not built. Follows [What earns space](W12-focus.md), [the shell](W58-shell.md), [work rows](W32-work-rows.md) and [the workspace proposals](workspace-refinements.md). After [W77](W77-composer-drafts-and-tray.md).

**One control for one job, and what is on top looks on top.** Nothing new to learn; less to look at.

## 1. What is there today

- **Two buttons fold the details panel**, one in the header, one in the panel, about 280 px apart. A third way, the lit icon on the strip, folds it too.
- **Session › Context always shows three actions and two explanations**: Save handoff, Reconnect to provider, Clear context… in red. They are rare, and louder than the meter above them.
- **“Hide tool calls” is three plain lines**, which reads as a menu or text alignment. It turns into a wrench when they are hidden.
- **Layers are half done.** On 22 December the panel got a shadow, Deeper dark's panel a lighter shade, and menus, dialogs, tooltips and toasts one lighter step at night (`--layer` in `main.css`). A menu opened inside a dialog has the dialog's shade, and the browser window over the conversation has the panel's.
- **A finished turn is told in two places already**: “Worked for 32s · 8 steps” (`WorkFold`) and “3 files changed +42 −87 Review” (`TurnChanges`). Neither says whether anything was checked.

## 2. W78.1 — One fold button

- Docked: the header's button only. The panel's own goes.
- Floating (narrow windows) or at full width: the panel's stays, because the header is covered then and it is the only visible way back.
- The strip's icons and the shortcut are unchanged. Escape in the panel still folds it.

## 3. W78.2 — A quieter Session view

- The Context heading gets a `…` menu: Save handoff, Reconnect to provider, and, after a rule, Clear context…. Each explanation is its item's description.
- A disabled item says why in its description (“Wait for the current work to finish”), as the lines under the buttons do today.
- The result of a handoff (its path, Open, Reveal) and any failure still show in the panel. A result isn't hidden in a menu.
- *Stop and take messages back* stays visible while it applies: it is live, not reference.

## 4. W78.3 — A clearer tool-calls button

- One wrench icon in both states, pressed when tool calls show, with a tooltip that says what a click does. Not a new icon per state.
- It leaves the header under 34rem of width; the palette and the conversation's right-click menu carry it at every width.

## 5. W78.4 — Finish the layers

| Layer | Night | Day |
|---|---|---|
| Ground: tabs, sidebars | Palette's ground | Palette's ground |
| Panel | Palette's panel, tight shadow | White, soft shadow |
| Composer, requests | Panel's shade, their own edge | The same |
| Floating: menus, dialogs, find, browser window | One step lighter | White, a wider shadow |
| Floating on floating: a menu in a dialog | Two steps lighter | White, the same shadow |

- Shadows come from three variables, not from each component. Technical keeps its glass and no shadows.
- Text on every layer: muted text at 4.5:1 or better in all built-in palettes, as a test. Timestamps and shortcuts (`dimmed`) sit under that now, at 3.3–4.0:1 on the floating layer, from 3.7–4.4 on the panel. Raise `dimmed` on floating layers to at least what it had on the panel.

## 6. W78.5 — What a finished turn did

- Add **checks** to the changed-files line, so one line answers “what changed, and was it checked?”: `3 files changed +42 −87 · bun test passed · Review`. Time and steps stay on the fold above; not repeated.
- **Only what was recorded.** A check is a command omp ran whose words are a test, lint, type check or build, named as it was run, with its exit code. No reading of the model's prose, no “all good”.
- The last run of each command counts. A failure shows first, in the error colour. If files changed after the check, say `bun test passed before the last edit`.
- Two names at most, then `+2`. A click opens that command in the conversation.
- A turn that ran no check says nothing. Saying “not checked” on every small edit would be noise.

## 7. Decisions

| ID | Proposed | The other way |
|---|---|---|
| W78.D1 | The header's fold button stays, the panel's goes when docked | Keep the panel's; the header's goes |
| W78.D2 | Clear context… moves into the menu | Keep it visible in red |
| W78.D3 | Checks are named by their command | “Tests passed” |
| W78.D4 | No mention of a turn without checks | “Not checked” in muted text |

## 8. Order and checks

| Phase | Done when |
|---|---|
| W78.0 | Probe: how recorded commands end, over real sessions: chained commands, pipes, background jobs, a check run by a subagent. Decide which can't be told and are left out |
| W78.1–3 | Every action reachable by mouse, keyboard and right-click, docked, floating and at full width. No action lost: list them before and after |
| W78.4 | Pictures of a menu, a dialog, a menu in a dialog, find and a toast, in four layouts, day and night, plus Catppuccin and an imported palette |
| W78.5 | Pass, fail, fail then pass, pass then edit, two checks, none. A wrong “passed” is a release blocker |
| W78.6 | 780×560, reduced motion, native window. Tab switch and scrolling no slower than W75. README, roadmap |

**Order:** 78.1–78.3 are small and independent. 78.5 is the largest and the only one that can say something untrue, so it goes last.

## 9. Left out

Hover previews for files, commits and pull requests, a “while you were away” marker, and focus mode. They add things; this pass takes things away.
