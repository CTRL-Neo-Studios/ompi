# A little more life in the tabs

Status: first pass implemented. Builds on [the shell](W58-shell.md), [notifications](W60-top-row-and-notifications.md) and [the centered capsules](W62-shell-and-composer.md). Part of the [workspace proposal](workspace-refinements.md).

## What should be easier

Find the right conversation among similar titles, see which one needs an answer, and glance at another session without leaving a draft. Keep the 44 px row, fixed controls at both ends, centered capsules and room to drag the window. Don't add a second row.

## First pass

With a tab focused, use ←/→ or Home/End to preview other tabs without leaving the current conversation. Enter or Space opens the focused tab.

**Selection.** Keep one filled capsule. Give it a faint, stationary pool of the accent, like the composer's soft light. Move the fill between visible tabs on a switch, not the titles themselves. For a long jump, scroll the destination into view and fade the fill in there. Changing a title or closing a tab shouldn't send a highlight sailing across the window.

**One status mark per session.** Reserve its space so work starting or ending doesn't shift the label. Use the same meanings in the sidebar and the tab preview. In order of priority:

| State | Mark | What it means |
|---|---|---|
| Needs you | Steady amber question mark | Open the conversation at the pending request. Never cover this with a running indicator. |
| Working | Tiny waveform | Animate only while the session is working and the tab is visible. |
| Finished elsewhere | Quiet unread dot | Use the sidebar's existing unread state. Clear it on visit; no permanent success badge. |
| At rest | None | The title gets the space. |

**Preview.** Replace the current project/title tooltip, don't stack another surface on it. After a short hover or keyboard focus, show the project, full title and at most two lines of the pending question or latest message. Prefer the question. Leave out the excerpt if unavailable; never wake a parked session, render a transcript or capture a screenshot. Escape dismisses; moving between tabs cancels the previous preview. One preview at a time.

## If more distinction is needed

- Use the project's chosen icon or muted color in the preview and, when several projects are open, beside the tab title. Don't give an idle project the same dot as an unread reply. Keep No project neutral.
- When space gets tight, allow the selected title more room and compress the others to a readable minimum before scrolling. Don't change widths on hover. Keep the close target stable and reachable by keyboard.

## What earns space

Requests stay **in the conversation**; the mark only points back to them. Working is **live**. The preview and project details are **reference**. The unread dot is a temporary way back to an unseen reply, not a second notification feed.

## Check before shipping

Try one tab, many tabs, duplicate titles across projects, a background session working and waiting at once, long titles and a parked session. Check keyboard switching, middle-click close, focus, window dragging and the first and last tab at overflow. Keep text labels for assistive technology. Reduced motion uses a static mark and instant selection. No idle animation loop or per-tab canvas.
