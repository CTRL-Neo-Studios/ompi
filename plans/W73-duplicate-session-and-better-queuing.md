# W73 — Duplicate session & better queuing — plan

Status: built. Extends [W29 conversations](W29-conversations.md), [W42 composer](W42-composer.md) and [W72 queue and session control](W72-queue-and-session-control.md). Changes W72’s default **only for ordinary messages from the main composer**.

## 1. What it should feel like

- **Duplicate session** opens a second, independent conversation beside the original. I can try another approach without moving the first tab or losing my place.
- While omp answers, I keep typing and pressing Send. I see what’s next without opening a menu. I can take one message back, or tell omp to use it now.
- I answer a question and keep reading where I was. If I was following the reply, I’m still following it.
- The arriving words themselves show where the answer is forming. No spinner racing ahead of invisible words.

| Level | Where |
|---|---|
| Needs the user | Keep questions, failed sends, uncertain withdrawals and recovered drafts in the affected conversation. Explain a blocked or failed duplicate at the action. |
| Live | A compact queue attached to the composer only while input waits. The reveal belongs to live text. No new work line or permanent badge. |
| Reference | Duplicate on the session’s own menu; the rest of the queue behind its next message. Keep the conversation in front. |

## 2. Duplicate session

Put **Duplicate session** on the sidebar row’s actions and right-click menu, the open session’s menu and the command palette. Use the same action for a closed, saved session. Target the exact file and ID represented by that row or open tab, not the newest file with a matching title. Keep **Fork from here** on a message or outline entry for branching at a particular point. Keep `/fork` and the current in-place fork behavior distinct; don’t make a second label for the same action.

1. From an idle saved session, one click creates and selects a neighboring tab, **Copy of ‹title›** (or **Copy of Untitled session**). Give it a separate sidebar row, not a hidden version of the source. Don’t open a closed source just to duplicate it. If I switch away before creation finishes, don’t steal focus back.
2. Copy the saved session through omp, including conversation history, recorded branches, reset boundaries and referenced session artifacts. Preserve the working context at the selected saved position, model and project. The copy has a new file and ID. Rename it locally, without asking a model. Verify the actual result on reopen. This is a copy of the conversation, **not** a copy of the working directory: edits from either tab affect the same project files.
3. Leave the original process, title, tab, reading position, draft, taken-back items and unsaved edits alone. The new tab gets no unsent input, queues, pending approvals, scheduled sends, active loops, running jobs or one-off permissions. Apply the normal project access policy. No prompt, prediction, recap, tool replay or automatic continuation on creation. Check inherited goals before enabling a path that might start work.
4. Disable with a specific reason if there is no persisted conversation, the source is changing or busy, input/work is pending, or W72 cannot establish ownership. Don’t stop the source, lose edits or guess the newest session. Allow our own idle writer after checking its actual identity; refuse external/unknown writers and unresolved interrupted tool batches. Don’t silently repair an incomplete history. One in-flight action per source, no automatic retry.

### Implementation and probe

[RPC `fork`](https://github.com/can1357/oh-my-pi/blob/v19.8.6/docs/rpc.md#L267) moves the calling process. Calling [the existing fork](../app/composables/useSession.ts) and switching back risks moving the original tab’s state. Instead, probe a **new** `rpc-ui` process launched with `--fork` and the exact absolute path as a separate argument. [Startup](https://github.com/can1357/oh-my-pi/blob/v19.8.6/packages/coding-agent/src/main.ts#L1352-L1365) requests a deliberate fork and interrupted-tail repair; [forkFrom](https://github.com/can1357/oh-my-pi/blob/v19.8.6/packages/coding-agent/src/session/session-manager.ts#L5620-L5717) writes a new file and then copies artifacts. Neither is proof of a consistent snapshot while another process writes.

- First use disposable sessions, including an idle source open here, a closed one, an older selected branch, a cleared conversation, local artifacts and paths with spaces. Check source bytes and live identity before/after, active leaf, `parentSession`, `forkTrigger`, artifact resolution, model and zero model requests. Probe `--session-id` for recognizing an already-created target after failure. Don’t assume a second `--resume` writer, an on-disk JSONL copy or an intercepted extension command is equivalent.
- Reuse [session tools](../app/composables/useSessionTools.ts), [tabs](../app/composables/useTabs.ts), [host startup](../src-tauri/src/commands.rs) and [ownership](../src-tauri/src/ownership.rs). Serialize with sends, source transitions and close. Recheck the selected revision and resulting identities before presenting success. If the runtime can’t preserve the selected version, say so instead of duplicating a different one.
- Treat creation as a one-time operation. Persist/reopen **only the new identity**, never the fork instruction. Check [sidebar grouping](../app/utils/sessions.ts) across restart, including two copies with the same title. Don’t change how automatic rewinds or lease copies group. If the file exists but naming, copying an artifact or opening failed, distinguish that from “nothing created”; identify the partial copy, don’t silently delete it or create another on retry.

## 3. Send means queue while generating

| Gesture | Idle | Main model turn running |
|---|---|---|
| Send button or Enter | Send normally | Queue a follow-up; don’t steer or interrupt |
| Ctrl/⌘+Enter | Send normally | Still queue. Don’t turn an existing safe shortcut into an interrupt. |
| Shift+Enter | New line | New line |
| **Send now** on a queued follow-up | Use the pending message if still available | Promote that one to steering; the current tool may finish first |
| **Stop** or Escape | Existing dismissal rules | W72: stop and take pending input back |

Show a working **Queue message** send button with a draft **beside** Stop during generation. With no draft, Stop stays in reach. Keep **Stop and use queued messages** a clearly separate, labeled choice when applicable; it interrupts and continues with the queue, unlike **Send now**. No ambiguous button that sends and stops on one click. Use “Queue a follow-up…” in the composer. Update shortcut help, tooltips, accessible labels and the guide together.

### The queue above the composer

One stack, visually tucked **behind the top edge** of the composer. The front card is the next follow-up: **Next**, a readable one-line preview, **Edit**, **Send now**, and a menu for Remove and Copy. Show a count and a sliver of the next card when there’s more. The sliver is decoration, not a second hidden hit target. Keep the editor, expand button, focus ring and every queue action clear of each other.

- Expand the count to see **all** waiting messages in delivery order, oldest first within each queue. Show actions on each. Keep a bounded height and internal scrolling; collapse back to the preview. On narrow windows put actions that don’t fit in the row menu. Support keyboard, pointer and right-click without moving focus on every update. Announce changes once, not every streamed token.
- **Edit means undo queue.** Withdraw that item, then restore its text and pictures to the empty composer and place the caret at the end. It is no longer pending. Sending it again puts it at the back. If I’ve started a draft, keep it intact and put the withdrawn item in W72’s **Taken back** with explicit Append/Edit/Discard. Never merge, overwrite or resend automatically.
- **Send now** is W72’s **Steer now** renamed, not Remove followed by a new prompt. It can start work if the turn ends just then. Distinguish already-steering input from follow-ups; no second Send now on it. Don’t imply immediate tool cancellation. Show that identical messages can only be changed first-match-first, even when their pictures differ.
- Use omp’s actual [follow-up mode](https://github.com/can1357/oh-my-pi/blob/v19.8.6/docs/rpc.md#L1348-L1360). Normally messages run one at a time. In `all` mode label them as going together; don’t silently change settings or promise a separate turn per item.

### One queue, one dispatch decision

Use [Composer](../app/components/session/Composer.vue) for both editors and pointer/keyboard submission. Change the ordinary send decision there, **not** every `session.prompt()` call. Keep question responses and form notes, approvals, subagent messages, side questions, shell commands, local commands, scheduled sends, retry and loop controls on their existing paths. Preserve W69 checks, attachment and folded-paste handling, menu/IME precedence and the empty composer’s request shortcuts. Don’t convert a pending command to queued model text.

Reuse [QueuedMessages](../app/components/session/QueuedMessages.vue), [queue rows](../app/utils/omp/queue.ts) and W72’s admission and mutation guards. No second client delivery queue. Make repeated sends easy while the first answer runs. Let me type the next draft during admission; never clear newer text or act on a different destination. If another send is waiting for admission, show that state rather than silently losing a keystroke. A click or keypress submits at most once, even if the turn starts or ends during preparation. Probe the gap before the first `agent_start`, image normalization and the turn-to-turn handoff. Preserve the draft on ambiguous admission; reconcile with live queue and transcript, don’t resubmit.

Keep distinct **waiting**, **delivered** and **taken back** states. Require positive withdrawal/promotion replies. Never resurrect a delivered row from an older state read. Retain older-omp explanations and recovery limits, including dropped images and truncation. Scheduling and taken-back drafts never count toward **Next**.

## 4. Fix the conversation jumping up

Reported: finishing a question regularly jumps far up the conversation; other jumps occur without a deliberate navigation. Treat this as a reading-position bug, not a request to always scroll to the bottom.

| Before the layout changes | After the layout changes |
|---|---|
| Following the live end | Stay with the newest response, through every frame of question collapse, resumed output, settling and late layout. |
| Reading above it | Keep the same visible text at the same viewport offset. New output must not pull me down either. |
| Explicit navigation or manual scroll | My newest gesture wins. Cancel stale pending adjustments. Search, outline jumps and Jump to latest still work. |

**Trace before choosing the fix.** [QuestionsCard](../app/components/session/QuestionsCard.vue) focuses fields on step changes. [RequestSlot](../app/components/session/RequestSlot.vue) holds the card while it closes and can send form notes separately. [Transcript](../app/components/session/Transcript.vue) uses scroll direction to release the end, a DOM anchor while reading, a measured reply spacer, virtualization and a resize observer. Focus scrolling, browser clamping after a height change and an actual scroll up can look alike. These are leads, not a diagnosed cause.

- Extend the existing [scroll probe](../app/utils/perf/probe.ts). Record user input, focus target, dialog key, visible entry/offset, follow state, scroll position and height, viewport, composer height and code-driven jumps across submit, collapse, the next frame of output and settling. No question text or answers in logs. Compare keyboard and mouse on a long conversation.
- Keep a single owner of transcript scrolling. Preserve follow intent **before** layout changes; distinguish actual input from focus, programmatic movement and layout clamps. Use non-scrolling focus for request/composer handoffs and scroll overflowing controls inside their own container. Don’t override a deliberate scroll while a card animates. Inactive tabs never focus or reposition the active transcript.
- When reading, retain a stable entry/block and offset through live-to-saved replacement and remounts; use the nearest surviving neighbor if it disappears. Drop old anchors when returning to the end. Reconcile once per frame, not a chain of timeouts, smooth-scroll retries or unconditional `scrollToEnd()` calls.
- Cover native ask and HTML form, submit with notes, cancel, failed submit, consecutive questions, approvals, thought folding, tool expansion, late images/highlighting, queue changes, composer growth, history paging, window resize and tab switches. Preserve intentional new-prompt positioning; queuing is **not** a new visible turn.

**Pass:** in controlled layouts the followed end stays within 2 CSS px after each layout frame, and a surviving reading anchor drifts at most 2 px after settling, except unavoidable scroll-range clamps. Capture peak displacement too: jumping away and snapping back still fails. Check long and short histories, scrolled-up and following, reduced motion and normal animation. Prove on the actual WKWebView, not just Chromium.

## 5. A comet made of text

Keep the waterfall. Lose the trailing micrographic. In live answers and visible reasoning, newly arriving text starts at zero opacity; a short, soft gradient of increasingly legible words settles into ordinary text behind the writing edge. The newest **visible** words carry a slight emphasis that dies away in place. No dot, bar, particles, flashing glow, or moving object past the last visible word. On a pause the tail resolves to full contrast and rests. A separate waiting indicator can still explain silence before text arrives or while a tool runs.

- Use [OmpMarkdown](../app/components/OmpMarkdown.vue)’s paced release and open block. Remove the streaming caret and its [preset styling](../app/assets/css/main.css), not the shared loaders. Replace the bottom-of-block waterline where it fights the moving edge. Make [ThoughtFold](../app/components/session/ThoughtFold.vue) follow the same rule without a competing animated glyph while text is landing. Respect the existing reasoning visibility controls.
- Show the latest visible reasoning at its natural height while it streams, with no inner scroller, clipping or faded cutoff. Respect manual folding, hidden reasoning and the selected preview length for completed thoughts.
- Prototype on the existing release batches: start with a roughly 160–240 ms tail and the current 400 ms catch-up bound. Let the front travel along a line and through wraps, not across the entire paragraph. Tune with slow input and bursts. No reanimating settled words, extra inline width, reflow on completion, duplicated accessible text or change to selection/copy.
- Keep code, tables and embedded visuals readable and stable. Settle immediately on completion, Stop or reduced motion. No animation on restored history, hidden tabs or idle views. Avoid per-word timers, remeasuring every glyph or reparsing the whole reply; [prior WebKit work](QOL1-PATCH1.md#39-streaming-text-item-8) makes this a performance requirement. Compare frames and input latency before and after on the same prose and reasoning streams.

## 6. Decisions (agreed as proposed)

| ID | Decision |
|---|---|
| W73.D1 | Duplicate the saved conversation in a separate tab, not the project files. Preserve the source; keep point-in-time forks distinct. |
| W73.D2 | Enter and Send queue during generation. Ctrl/⌘+Enter remains safe. Send now explicitly steers one row. |
| W73.D3 | Show the next item in a compact stack above and behind the composer. Edit withdraws it; a busy draft is never overwritten. |
| W73.D4 | Preserve the reader’s intent across layout changes, including question dismissal. No forced bottom jump. |
| W73.D5 | The comet is the text reveal itself, for answers and reasoning. No trailing indicator or new animation library. |

## 7. Build order and acceptance

| Phase | Work | Evidence before calling it built |
|---|---|---|
| W73.1 | Probe and build Duplicate session | Open and closed sources, exact version, artifact and reset boundary, same-title sessions, source draft intact, busy/held/missing/refused paths, double click, partial failure, restart, independent subsequent messages. No extra model request or source mutation. |
| W73.2 | Stabilize scrolling first | Repeatable ask/form regression, end and reading-anchor traces, manual override during collapse, unrelated layout cases in §4. Keep the probe for the stack. |
| W73.3 | Queue by default and show the stack | Queue A/B/C by button and keyboard. Withdraw B, edit and requeue it after C. Promote C; confirm A and edited B stay pending in order. Exercise duplicates with pictures, typing during admission, Stop races, occupied draft, delivery modes, both editors, tab changes and narrow width. Count actual provider turns. |
| W73.4 | Comet reveal | Compare slow, bursty, multiline, reasoning-to-answer, code and stopped output across presets. No trailing glyph, layout jump, hidden work or motion under reduced motion. |
| W73.5 | Integrated walkthrough and guide | Answer a tall question with a queue and an unsent draft, then switch between source and duplicate. Repeat in a production webview. Update help and backlog and retain the performance baseline. |

## 8. Native duplication boundary

omp 19.8.6’s `--fork` retained saved branches, the reset boundary and local artifacts with the source open or closed. The new file inherited the source title until renamed; startup added its own activation. A tree position selected only in memory was **not** copied. Duplicate the saved position only; when the two differ, refuse instead of silently continuing from another turn. An intentional branch at an earlier message is **Fork from here**.

## 9. Reading position and performance baseline

A tall request closing can shorten the page enough for the browser to push a reader to the new end. That used to turn following back on. In the regression case, a reader 225 px above the end moved 883 px when output resumed. The transcript now distinguishes a gesture from a layout adjustment, retaining the reading point even while it’s outside the available scroll range.

Production frontend in WKWebView, 40 turns, default preset. The question cases also cover a short history with CSS motion off. Both stayed at the end when following, with at most 1 px of reading drift and none once settled. Latest visible reasoning has no height limit; its 13 px text uses a 20 px line height and about 6 px between paragraphs.

| Workload | Before W73 | W73 |
|---|---:|---:|
| Prose at 200 deltas/s, frame p95 | 18 ms | 18 ms |
| Thinking at 200 deltas/s, frame p95 | 18 ms | 18 ms |
| Typing during streaming, input p95 | 21.7 ms | 22.0 ms |

Reproduce with `bun test/perf/run.ts --build prod --runs 'duplicate@t40,question-scroll@t40,question-scroll@t2+motion~md,prose-200@t40,thinking@t40,type-during-stream@t40'`. These are single runs, not regression thresholds.

## 10. After W73 — separate proposals

**Flavor pass, then performance.** [Inspira UI](https://inspira-ui.com/docs/en/getting-started) is a collection of Vue components to adopt individually. Its [installation guide](https://inspira-ui.com/docs/en/getting-started/installation) includes a Nuxt UI token mapping. Shortlist effects against real ompi screens, starting with empty states and restrained interaction feedback. Compare with the current presets; keep Nuxt UI controls, keyboard behavior, contrast and reduced motion. Check licenses, dependencies and WebKit cost per candidate before adopting anything. No global theme rewrite or package install in W73.

Capture comparable production measurements **before** adding effects. After the flavor pass, use [the existing workloads](../test/perf/run.ts) plus W73’s question, queue and comet cases to compare startup, input latency, long frames, scrolling, memory, and idle/background work. Simplify or remove effects that lose responsiveness. Neither follow-up is numbered or approved here.
