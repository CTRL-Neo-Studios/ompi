# A quieter workspace for ompi

Status: first pass of the composer, conversation, both sidebars, [tabs](tab-refinements.md) and [Home, Search and New session](entry-points.md) implemented. Other changes remain proposals. Follow [What earns space](W12-focus.md): the conversation has priority.

## 1. Give each part of the window a job

| Place | Question it answers | Proposed change |
|---|---|---|
| Top tabs | What else have I got open? | Keep the centered capsules. Distinguish active, working and waiting without a second toolbar. |
| Left sidebar | Where does this work belong? | Projects and their conversations. Make the selected project and session easy to trace; keep No project distinct. |
| Conversation | What are we doing, and what did we decide? | Let the writing, decisions and reviewable results carry the most weight. |
| Right edge | What do I want to inspect? | Start new conversations with the details panel folded to its icon rail unless the user has chosen otherwise. Remember intentional choices. |
| Composer | What should happen next? | Prioritize the draft over its controls. Keep the current request and live work next to it. |

Preserve a comfortable reading width even with the sidebars closed. Long prose should not stretch across an ultrawide screen; code, tables and diffs can use more width. Keep the reading position when panels change.

## 2. Project identity without another theme

Let a project have an optional icon and muted accent. Carry them through the sidebar, project switcher, Home and tab preview. A small selection highlight connects the current session to its parent. Consider a hint of the project color in the composer's glow, never in body text or in place of warning and error colors. No project stays neutral. Names remain readable without color.

A project overview belongs behind an explicit action on the project, not between a user and their last conversation. Put its folders, activity, recent conversations and settings there. A project still means [one or more folders](W63-projects-as-records.md), never a folder inferred from history.

In the left sidebar, use **+** to start a session, the project name to fold its conversations, or **… → Project overview** to inspect it. The current conversation and those waiting for an answer stay in the list even outside the latest page. A folded project keeps its status mark. **All projects** opens the full list on Home when some projects are outside the sidebar.

## 3. A conversation that reads well after the work is done

Choose **Review** below a reply to see that turn's recorded edits grouped by file. The counts add up the individual edits, not a comparison against today's working tree. A file with no saved diff is identified as such. **Hide tool calls** hides routine work, not failures, questions or results.

- Use a consistent text scale and spacing for Markdown, tool results and generated content. Give turns more separation than paragraphs within a turn. Use headings and whitespace before reaching for another nested card.
- While working, keep one live line by the composer. Its parts open the relevant detail. Don't add a parallel progress dashboard.
- When work finishes, let the explanation lead. In views that show tool calls, fold routine steps into a single expandable summary, for example “Worked for 32s · 8 steps”. Respect hidden and explicitly expanded tool preferences. Never fold an unanswered question, failure or approval into a success summary.
- Put a review action beside the result it belongs to. For example, “3 files changed · +42 −87 · Review” opens that turn's changes, not an unrelated working tree diff. Only show counts and checks supported by the actual work. Don't repeat the same summary in three places.

## 4. Make the writing surface the largest target

| Always reachable in the row | Show when relevant | Composer options |
|---|---|---|
| Attach, mode, model and reasoning, access, Send or Stop | Active goal or loop, scheduled and queued messages, active Computer use, Advisor status | Send later with a draft, Terminal, Advisor, Prewalk, Computer use and extension status |

When space shrinks, move secondary controls into the menu before truncating every label. Never bury a permission escalation, active restriction or interrupt. Preserve a visible way to discover actions without learning commands. Keep the same editor and attachment experience for an empty session and an ongoing one.

## 5. One way to inspect things

The right rail groups conversation views, context and tools. Choose an icon to inspect something; choose it again to fold the panel. Each conversation keeps its own view. The pin in the panel header sets whether new conversations start with details open. Opening a result doesn't change that preference. If there's too little room to dock, the panel floats over the conversation.

Extend the existing artifact stage and side panel to files, diffs, browser pages and terminals where practical. Reuse the same content and state as it changes size.

| Size | When | Behavior |
|---|---|---|
| Peek | A quick look from a message | Temporary overlay anchored to the source. Don't reflow the transcript. Escape returns to the source. |
| Dock | Keep it beside the conversation | Pin the peek into the resizable right panel. Preserve scroll, selection and edits. |
| Stage | Inspect or edit at full size | Expand the same view. Returning restores the prior split, draft and reading position. |

A terminal or browser must not restart when it changes size. On narrow windows prefer an overlay to squeezing both views. Never silently discard an edit when dismissing a peek.

## 6. Focus and motion

**Focus mode** is one visible action, not a new layout preset. Temporarily hide the tab strip, header and both sidebars. Leave a centered conversation, composer, live line and any requests. Reveal navigation at the edges and by keyboard focus. Provide an obvious exit and restore the previous layout exactly. Never require a hover to answer a request or stop a run.

**Motion** follows changes: the selected capsule glides, the working mark breathes, a new message settles in, completed steps fold together and side panels slide without repeatedly rewrapping their contents. A waiting request uses steady emphasis. Keep ambient drift local to the composer. No extra idle loops, no animated backdrop behind transcript text. Honor reduced motion throughout.

## 7. How to judge a pass

Compare a first session, a long technical answer, several concurrent projects, a pending approval, and a diff beside a draft. Try narrow and wide windows, light and dark palettes, keyboard-only use, reduced motion and the Minimal layout. The test is whether the user can find their work, read the answer, see what needs them and resume writing without losing their place.

The smallest useful experiments are tab feedback and project identity, a less crowded composer row, and transcript spacing. Peek/Dock/Stage is the larger interaction change. These are options, not a change to the [roadmap](../ROADMAP.md).
