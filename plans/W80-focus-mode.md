# W80 — Focus mode, and the browser window enlarged in place

Written 22 December 2026. Status: built, see [Results and limits](#6-results-and-limits). Follows [What earns space](W12-focus.md), [the shell](W58-shell.md), [the workspace proposals](workspace-refinements.md) §6 and [omp's browser, live](W34-browser-pip.md).

**One switch that leaves only the conversation.** Saved prompts were planned here too and dropped by the user the same day: of 1,538 prompts sent, 12 texts of 20 characters or more had ever been sent again in another session. ↑ and Ctrl+R bring back what was sent.

## 1. What was there

- ⌘B hid the sessions and ⌘\ the details. The row of tabs (44 px), the header and the strip of icons (40 px) always stayed.
- The conversation was centred at reading width already. **Focus mode wins quiet, not room.**
- On macOS the window's three buttons sit in the tab row, and that row is where the window is dragged.

## 2. Focus mode

- **What goes:** the tabs, the header, the sessions, the strip and the details panel.
- **What stays:** the conversation, the composer, the live line, everything that needs you, and omp's browser window if it was open.
- **In:** a button beside the bell, ⌘⇧B, the palette. **Out:** the same, and a small button that stays at the top right. Escape doesn't leave: it stops the turn, and must mean one thing.
- **The edges:** the pointer resting 0.2 s at the top brings the tabs and header back, at the left the sessions, over the conversation. They go when it leaves, unless a menu opened from them is open. Not while a button is held, so a drag or a selection doesn't trigger them. Keyboard focus in the tabs or header shows them too.
- **⌘B** shows and hides the sessions over the conversation, and doesn't change whether they are shown outside focus.
- **Opening something** shows the details panel floating over the conversation, as in a narrow window.
- **A session elsewhere that finished** is a line in the bell's list without a notice. One that needs you still shows one.
- **Only over a conversation.** Home and Settings look as usual. Quitting ends it.

How: `ui.focus` is a flag over the layout (`useFocusMode.ts`), read by `showLeft`, `floating` and the shell's classes. No saved choice or width is written, so leaving puts everything back.

## 3. The browser window

Asked for on 22 December: enlarging omp's small browser window opened the sidebar, and at full width there it showed a still.

- **Enlarge** makes the window fill the conversation, between the header and the composer. The same button makes it small again. Enlarged, it stays after the turn ends, until it is made small or hidden. **Open in the sidebar** is in its `…` menu.
- **The still at full width was a fault.** A live page gives way to a picture while something reaches over it. An answered request's card stays in the page, only invisible, and at full width the hidden conversation lies behind the page. ompi took that card for something on top: after one approval in a session, full width never went live again. What is `inert` no longer counts.
- **Notices were cut off behind the page.** They were looked for by a marker they don't have.

## 4. “Always allow here” where there is no project

Found while testing. In a conversation without a project there was nowhere to keep that rule: each tool allowed replaced the last, and opening another conversation cleared it. The notice still said it was always allowed.

- **Always allow here** shows only where a project can keep it.
- omp's card has no **Allow for this session** for the browser, and every step in a page asks. ompi adds it, in the session's own overlay (`overlays::run_body`), so it ends with the process, as omp's own session answers do. Plan mode still asks.

## 5. Decisions

| ID | Agreed |
|---|---|
| W80.D2 | No saved prompts |
| W80.D5 | In focus, a session that only finished gives no notice |
| W80.D6 | The edges bring back the tabs and sessions |
| W80.D7 | ⌘⇧B |

## 6. Results and limits

**Checked in a browser**, omp 19.8 with a scripted model: every way in and out; the layout before and after identical for all four combinations of sidebars; both edges, a header menu held open, a drag to the top; an approval; details opened and closed; Home and back; 1365 and 780×560 px; reduced motion; Minimal, Digitization and Technical. The questions asked over nine steps, one press each: once per tool, with and without a project.

**Checked in the real window**, with a page whose clock ticks: live when small, enlarged, enlarged after the turn, in the sidebar, at full width after approvals, and in focus; a picture while the sessions slide over it.

**Changed 26 December.** The tabs, sessions and details slide in and out over 0.24 s on ompi's one easing, instead of appearing; a live page shows its still while something slides over it. The conversation behind the details is no longer dimmed: the tint ended in a line under the top row. The conversation's column is 896 px wide where there is room (it was 768), and the composer keeps its 704. Resting the pointer where the details' strip sits (the right 40 px) brings the strip over the conversation; a view opened from it unrolls from there.

**Limits**

- omp rereads its rules after a short pause. A tool used again within about a second of **Always allow here** can ask once more.
- While a menu, a notice or the sessions reach over a live page it shows a still, as before (W34.D5).
- **Not checked:** the edges with a real mouse in the native window, macOS full screen, Windows. Speed wasn't measured; focus adds one pointer listener that does nothing outside it.
