# W78 — A calmer workspace

Written 22 December 2026. Status: built, see [Results and limits](#results-and-limits). Follows [What earns space](W12-focus.md), [the shell](W58-shell.md), [work rows](W32-work-rows.md) and [the workspace proposals](workspace-refinements.md). After [W77](W77-composer-drafts-and-tray.md).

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

### Probe results (W78.0, 22 December)

Counted over the 666 session files on this computer: 65,660 shell calls, 20,718 of them with a test, lint, type check or build in them. Only counts were kept.

- **The call's own result can't be used.** Only about 2% of those calls are one plain command. The rest are piped or chained (`bun test | tail -5; bunx eslint .`), where the exit code belongs to whatever came last. In six calls a passing type check sat in a call that “failed” because a later `grep -c` found nothing.
- **omp's trace can.** A call's details hold a `trace`: every command of the script with its own exit status (`st`), its words and how often it ran, inside pipes, subshells, loops and functions too. `argv` is there only where quoting or expansion changed the words; otherwise they are read from the script by position. 18,933 of the 20,718 have it. Of about 20,800 checks in them, 97% have a status; the rest were still running or never ran.
- **What can't be told, so isn't said:** a check in a call still running, timed out or sent to the background (its report comes later as text, without a trace), and one a subagent ran, which is in the agent's own file. Without a trace, only a single plain command counts, by the call's exit code.
- **A narrower run must not speak for a wider one.** `bun test one.test.ts` passing after `bun test` failed is common while fixing. A later run takes an earlier one's place only when it covers it.

### Results and limits

**One fold button.** Docked, only the header's shows. Floating over the conversation or at full width the panel shows its own, since the header is covered. The strip, shortcut and Escape are unchanged.

**Session view.** Save handoff, Reconnect to provider and Clear context… are in the `…` menu on the Context heading, each with what it does or why it can't now. The menu stays when the section is folded. A saved handoff, a failure and **Stop and take messages back** still show in the panel.

**Tool calls.** One wrench, bright while they show and dim while hidden. It leaves the header under 34rem; the palette and a right-click on a message or the space around it have it at every width.

**Layers.** `paletteVars` makes the floating layer, the one over it and the text on them, so the test reads the colours the app uses. A menu in a dialog is 7% towards the text colour, not 8%: at 8% Frappé's muted text fell to 4.48:1. Faint text on floating layers is at least what it is on the panel. Two shadow variables, not three: the panel's and what floats (`--float-shadow`, through Tailwind's `shadow-lg`). The composer keeps its own edge, used once.

**Checks** (`utils/omp/checks.ts`) are on the changed-files line. Tried on every session here: 2,171 turns that changed files would show at least one, and of 1,443 `bun test` runs that printed their own count, all 1,443 agree with what the line says.

Changed from the plan:

- **Red only while it stands.** A failure files changed after is shown first, but muted: it may be mended.
- **Documents don't count as an edit after.** Half of all lines said “before the last edit” because of a plan or README written at the end. `.md`, `.txt` and `.rst` no longer do that.
- **Review stays beside the files**, before the checks, so the files and Review are one button as before.
- A click on a check while tool calls are hidden shows them again, to open the command.

Limits:

- A script is judged by its name and exit code. `bun run test` that always exits 0 reads as passed; a missing script reads as failed.
- Edits in the same call as a check count as before it.
- A turn that ran checks but changed no files has no line, so it says nothing.
- omp's trace has no published format. If its version changes, only plain single commands count.

**Checked** in a browser against omp 19.8 with a scripted model: fail then pass, pass then edit, a standing failure, `+3`, a check opened from its fold and with tool calls hidden, the menu's actions, four layouts by day and night, 640, 780 and 1365 px, reduced motion. **Native:** tab switch 46 and 47 ms p95, as before. The first scrolling runs read a little slower than W77 (28–39 ms), so the two builds ran in turn: 27–33 ms with this work, 29–31 ms without. No difference to see. **Not checked:** Catppuccin and an imported palette on screen (contrast is tested for the built-in ones), the browser window's new shade with a live page, a toast in every layout, Windows.

## 9. Left out

Hover previews for files, commits and pull requests, a “while you were away” marker, and focus mode. They add things; this pass takes things away.
