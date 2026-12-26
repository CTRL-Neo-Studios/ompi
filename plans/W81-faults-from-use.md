# W81 — Faults from your own use

Written 23 December 2026. Status: agreed with the terminal part, and built the same day (§10). Follows [the agents](W39-agent-hub.md), [omp's browser](W34-browser-pip.md), omp's reports (W54 in the [roadmap](../ROADMAP.md)) and [the terminal](W41-terminal.md).

**Fix what ompi's log and omp's own reports say goes wrong.** Three parts that don't depend on each other.

## 1. What was found

Read on 23 December: ompi's log, the seven reports omp filed since 16 December, the saved sessions (only counts were kept), and the code inside omp 19.8.11. Some of it corrects the list this item started from.

| Fault | Cause | Where |
|---|---|---|
| ~~Messages agents send to the main conversation don't show~~ They do (§10); the live copy was refused and logged | ompi expects the wrong fields | ompi |
| omp can't hover in its browser | Moves are sent to something that no longer listens, and WebKit drops them while another app is in front | ompi |
| A command that asks questions gets no terminal | omp turns terminals off for every app that drives it, as ompi does | omp, but ompi can offer its own |
| No page events, no waiting for the network to go quiet, no cropped `page.screenshot` | omp refuses these itself, before asking ompi | omp |

## 2. W81.1 — Messages to the main conversation

omp uses one kind of frame for two things:

- **One agent to another:** `from`, `to`, `body`. This works.
- **An agent to the main conversation:** `from`, `message`, and no `to` or `body`. ompi refuses it: 33 times in the log, 16 to 18 December.

**It is not only live.** ompi reads these messages from agents' files but never from the session's own, so they don't show in a reopened session either. There are 125 of them, in 15 sessions.

The change:

- `frames.ts` accepts both forms and turns the second into the first, addressed to the main conversation.
- The session's own `irc:incoming` entries join the same list, so a reopened session shows what the live one did. The live and saved copy of a message count once.
- They show where agents' messages already do: in the block of the agents that sent them. Nothing new on screen, no notice. Level: reference.

**Wrong, found while building:** the saved copy has shown as a line in the conversation since agents were first tracked. See §10.

## 3. W81.2 — Hover in omp's browser

`tab.hover`, `tab.mouseMove` and `page.mouse.move` answer without an error, and the page notices nothing. Clicks work, so omp believes the hover did too.

Tried in a small WebKit window on macOS 27.0.1:

| Move sent to | Another app in front | The window says it is in front |
|---|---|---|
| The web view, as ompi does | Nothing | Nothing |
| The view's own tracking area | Nothing | `pointermove`, `mousemove`, `pointerenter`, and hover styles |

Whether the page was on screen made no difference. A move during a drag does arrive today.

The change:

- **Send moves to the owner of the view's tracking area.** Found through AppKit's public `trackingAreas`, so no private class is named. If no owner takes them, the web view gets them as now.
- **While ompi isn't in front**, which is when omp often works, WebKit has to take the page for active during the move. W81.0 finds out how: the test did it by having the window claim to be in front, which ompi shouldn't do for longer than one input.
- **If that can't be done cleanly, the move answers with an error that says why.** Silence is the worst outcome: omp goes on as if a menu had opened.

## 4. W81.3 — A terminal for commands that ask

omp sets its own switch against terminals in the mode ompi uses, because it draws that terminal itself. ompi can't turn it on.

**How often this matters:** 120 commands asked for a terminal since October. 118 ran in Tern and got one. The two that ran in ompi both failed: Drizzle, asking whether a column was new or renamed. The “89 times” given on 23 December counted Tern's.

So omp gets a tool of ompi's own, `ask_in_terminal`:

- omp gives a command and a reason. It asks for approval as `bash` does.
- The command opens in a tab of ompi's Terminal, in the session's folder. A row in the conversation says **Waiting for you in the terminal** with a button to it, as omp does wait. Level: needs the user.
- You answer the questions. When the command ends, omp gets its exit code and its last lines. Stop ends the command.
- The tool's description says when to use it: a command that can't run without a person. Everything else stays with `bash`.

It is built from what is there: the Terminal (W41), and the bridge's question that waits for ompi's answer, as `offer_plugin` does. New: `terminal_open` takes a command and says how it ended.

**What you type isn't sent, what the command prints is.** A password prompt normally prints nothing. The row says so.

## 5. What ompi can't fix

omp's browser code for Tern, which ompi answers as, refuses these itself. All have another way, and omp used one each time:

| Refused | Instead |
|---|---|
| `page.on(…)` | `tab.console()`, `tab.requests()` |
| `page.waitForNetworkIdle()` | `tab.waitForResponse()`, or waiting for an element |
| `page.screenshot({ clip })` | `tab.screenshot({ selector })` |

- The report tool's description gets one sentence: what omp refuses “on the Tern backend” is omp's, not ompi's. Four of the seven reports were of this kind.
- They could go to omp's developers as one issue. I'd write it and you'd send it, or tell me to.

## 6. W81.4 — omp 19.8.5 to 19.8.11

The last full comparison was 19.8.4 (W68). The contract tests run against 19.8.11, and the release notes are read for what changes a session under ompi. Already seen and worth a look: models that can't stop thinking no longer offer Off, short live titles in place of thinking summaries, and agents that never think harder than the one that started them. What breaks is fixed here; what is new goes to the backlog.

## 7. Decisions

| ID | Proposed | The other way |
|---|---|---|
| W81.D1 | Messages to the main conversation show in the agents' block | Rows of their own in the conversation, which would repeat what omp then says |
| W81.D2 | A hover that can't reach the page is an error | Events made by script: they arrive, but menus made with styles don't open, and sites can tell |
| W81.D3 | Build the terminal tool, last | Leave it: two failures so far, and you can run such a command in Terminal yourself. As you move from Tern to ompi I expect more |
| W81.D4 | The browser refusals are left to omp | ompi changes omp's code as it runs, which breaks with each omp release |

## 8. Order and checks

| Phase | Done when |
|---|---|
| W81.0 | Probe: a hover in ompi's own window, in front and not, with the page small, in the sidebar and out of sight; what the page then believes about focus, and that the keyboard and your own pointer are left alone |
| W81.1 | Tests with both forms as omp sends them, a message both live and saved, and a reopened session. A real run where an agent writes to the main conversation; nothing new in the log |
| W81.2 | A menu that opens on hover, by event and by style, opened by omp and clicked, with ompi in front and behind. Clicks, drags and typing as before |
| W81.3 | A Drizzle-like prompt answered with the arrow keys; Stop; the tab closed halfway; denied; ompi reloaded while it waits; two at once |
| W81.4 | Contract tests pass on 19.8.11; the backlog names the version |

**Order:** W81.1 is small and certain. W81.2 has the only open question, so its probe comes first. W81.3 is the largest and helps least today, so it is last and can be dropped without touching the rest.

**Risks:** the tracking area is how WebKit works today, and macOS updates may change it again; the check in W81.2 becomes a test that runs on this Mac, so it is noticed. A page that is told it is in front might start things it holds back otherwise, so it is told only for the length of a move.

## 9. Left out

- **`pty` on omp's own `bash`.** Only omp can allow it.
- **Windows.** omp's browser in ompi is macOS only. The terminal tool should work there but needs your PC to check.
- **Context controls**, proposed as W82.

## 10. Results and limits

**Messages.** The plan was wrong. An agent's message to the main conversation already shows as a line where it arrived, live (40 ms after it was sent, in a real run) and in a reopened session. Only the live copy was refused, 33 times in the log. It is now read and left to that line. Showing it in the agents' block too, as planned, would have shown it twice, so that was taken out again.

**The browser.** A real omp hovered, clicked, dragged and typed in ompi's window, in front and behind Finder, with the page small and sliding under a resting pointer. That turned up more than the plan had:

| Fault | Now |
|---|---|
| Hover and moves did nothing | They arrive, also in a page that is small, cropped, out of sight or behind another app. If one can't, omp gets an error |
| WebKit re-reported the user's pointer whenever ompi moved the page, which closed omp's menu | Not while the user's hand is still |
| Letters were lost: “hello” arrived as “he”, “hel” or “hell” in 24 of 24 tries, also before this item | 24 of 24 whole. ompi waits until the page has had every key |
| ⌘A, ⌘C, ⌘X, ⌘V and ⌘Z from omp did nothing on macOS 27, also before this item | They work. A page's own handling of the key wins. A key no page takes could still reach ompi's menu and macOS until [W82](W82-keys-and-context.md) |
| A page could take the keyboard back after omp's click, and an approval card closing took it in the middle of omp's typing | The keyboard goes to whoever asked once omp's keys are in |

- The probe settled the open question: WebKit looks at whether the window is in front only when told to. ompi says so until the page has noticed the move. The page then stays awake until ompi next comes to the front or leaves it, because telling WebKit any sooner ends the hover.
- **How it is done:** ompi answers a few of AppKit's questions for omp by wrapping methods of the window library's own classes and of the object that hears the page's pointer (`tern/mac/pointer.rs`). A macOS update can break this. A hover that stops arriving is then an error omp sees, not silence.
- The first hover in a page behind another app takes about 160 ms, later ones a few.

**The terminal.** `ask_in_terminal` as planned. Seen in the harness with a prompt that refuses to run without a terminal: the arrow keys, an exit code of 4, Stop, the tab closed, omp stopped, denied, two at once, Home in front, and the page loaded again (the command is ended, and omp is told to check what it did). Finished commands' tabs close when the next one opens.

**omp.** 19.8.12 came out during the work, so the contract tests ran on that: 29 pass. Two changes to know:

- Its new default answers a message on the side while omp works. That is for omp's terminal; ompi's steering is unchanged.
- `todo_updated` tells an app of to-dos changed outside the tool. ompi reads those when the step ends, so live is in the backlog.

**Not checked:** your own hand hovering in the small window during omp's work, Drizzle itself, Windows, Intel Macs, and macOS before 27.
