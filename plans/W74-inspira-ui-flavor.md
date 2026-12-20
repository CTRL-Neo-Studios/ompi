# W74 — Inspira UI flavor pass

Status: built. Builds on [Focus](W12-focus.md), [entry points](entry-points.md), [Digitization](W64-design-language-aesthetic-v2.md) and [W73](W73-duplicate-session-and-better-queuing.md). [Visual sources and license](../public/inspira-ui.txt).

**Answer here. This is waiting. This is my draft.** Make these three things unmistakable before adding any effects. Give ompi a recognizable horizon at rest, light that responds to the pointer on Home, and a short movement when a selection changes. The conversation itself stays still apart from the existing live reveal.

## W74.1 — Give the question its own end

The request was designed to join directly to the editor. The queue now sits between them. The request scrolls as a whole, including its buttons; the inset queue has another top edge, and the editor still squares off its corners for the request. Fix the composition in `SessionTab`, `RequestSlot`, `QuestionsCard`, `QueuedMessages` and `Composer` together. Start by capturing the two cases in §Checks and the pre-change measurements below.

- **Needs the user:** a self-contained question in the conversation, with a complete border and an 8 px gap before the composer. Do not tuck it behind the queue. A request of any kind must end cleanly if a queue, warning or recovered message comes between it and the editor. Keep request priority, timeouts, shortcuts and command blocking independent of corner styling. Do not redesign approvals or plan review.
- **One question:** lead with “Choose the release destination”. No solitary progress dash, “Question 1” or “1 of 1 answered”. For several questions use one compact progress line, e.g. “Question 2 of 4”, with the existing accessible direct navigation and answered marks. Keep section/context, required guidance and errors.
- **Choices:** one list, not a separate outlined card per answer. Use ~34 px single-line rows with room to grow, a fixed key column, left-aligned labels with descriptions underneath and a reserved selection column. Show actual shortcuts 1–9 only. Leave their space empty for later rows and Other. Tint the selected row and keep its check; show a distinct focus ring. Never move the label on hover, selection or focus. Indicate multiple choice in words.
- **Long lists:** fit roughly five or six short rows before scrolling when space allows. Keep the prompt and a separated action row visible with a single scrollable body between them. Include a visible continuation cue when there are more choices, even with hidden system scrollbars. A long prompt, image, note, Other field or validation message can scroll with the body instead of pushing out the controls. Keep focused fields fully in view. No redundant scroll area on short forms.
- **Actions:** Cancel on the left, Back where applicable and Next or Submit on the right. These controls belong to the question, never the draft. Preserve button Enter, text editing, Escape, multi-step answers, notes, quick rounds and focus return. The request must be immediately operable, without waiting for motion.
- **Height is shared.** Size from the visible space after the header, live line and actual editor, not independent caps for each panel. While answering, show the queue compactly by default. For short windows or a tall draft, let the whole group scroll in normal flow rather than pinning an oversized stack off-screen. Do not put a second scroller inside the question body or let a sticky footer conceal its last row. Opening the queue must not discard an answer or steal focus from a field being typed in.

## W74.2 — Make the queue read as a queue

**Live:** one quiet shelf attached to the composer. Align its edges with the editor, round only the outside corners and use one divider above the draft. Preserve the layered look with a small backing edge only when collapsed with multiple messages. No offset second outline, nested shadows or negative overlap into the answer area. The editor keeps its own focus treatment. No queue means no shelf or reserved gap.

- **One:** `Next   Check the release plan                         Edit   Send now   …`. No disclosure for a single message. The next message, not a warning or count, gets the width.
- **Several, closed:** show a chevron with the count, the next follow-up and its actions. Keep steering distinct; don't imply a steering message is a normal follow-up. When all follow-ups will go together, say so instead of promising separate turns.
- **Several, open:** move the count and chevron to a single “Queued · 3” header. Line up message starts and action ends. Show Next once and use a fixed gutter for subsequent positions, not “Follow-up” on every line. Keep order and group labels truthful for mixed queues. Use plain rows with hairline separators. Long text can wrap in the open list; expose the complete text on demand. Bound the list independently of the draft, with all rows reachable.
- **Same text:** keep both entries. On the later one show a small, operable **Duplicate** label instead of “First match only” and a queue-wide paragraph. Its explanation: “Only the first message with this text in this queue can be changed, even if the pictures differ.” Make that explanation available from the first matching row's menu too, including when collapsed. Keep Copy text; never offer an enabled Edit, Remove or Send now on an ambiguous later match. Re-evaluate when the first leaves. No merging, guessing by image or new queue protocol.
- **Narrow:** keep the message, count and menu visible. Keep Edit direct while it fits; move Send now, then Edit, into the same accessible menu rather than squeezing the message to nothing. Do not rely on hover. Send now still means steering, not answering a pending question or interrupting an active tool. Its description must make that clear.
- **Needs the user:** real delivery failures, uncertain recovery and unsupported Stop behavior retain explicit warnings. Taken back is separate from waiting. Preserve Edit as withdrawal, nonempty draft recovery, pictures, queue changes during a request, Stop and W73’s scroll intent. Do not remount either editor on a queue change.

## W74.3 — Light on Home and New session

**Reference:** work within the existing [Home and New session hierarchy](entry-points.md). Compare each treatment with the current design at the same size and palette in the real app, not just in a component gallery.

- **Horizon · [Lamp Effect](https://inspira-ui.com/docs/en/components/backgrounds/lamp-effect).** A fine line of accent light over the existing landscape, fading into the surrounding surface like dawn. On Home it sits beside the greeting; on an empty New session it sits above the destination. Use the existing illustration footprint, not a hero section. A single short reveal on first appearance, then still. Give way on drafting or attaching without shifting the composer; don't replay on every clear, focus or tab switch. Omit when space is tight. No second field behind the editor.
- **Project cards · [Card Spotlight](https://inspira-ui.com/docs/en/components/cards/card-spotlight).** As the pointer crosses a card, a small pool of palette light touches the nearest edge beneath its contents. One card at a time, no tilt or movement. The name still opens the project, + starts a session and … opens the menu. Keyboard focus gets a stationary highlight and the normal focus ring; touch needs no hover. Stop tracking on leave, hidden view or menu handoff. No listeners or reactive pointer updates across all projects. Leave Continue rows, requests and search input alone.

## W74.4 — Feedback where the destination changes

- **Reference · [Animated Tabs](https://github.com/unovue/inspira-ui/blob/cc384ec9d240bbbadb6b8e7375d20d3657f071a7/app/components/inspira/ui/animated-tabs/AnimatedTabs.vue).** In Search, move only the active background between All, Sessions, Messages, Projects and Actions. Keep labels fixed, the existing pressed buttons, horizontal overflow and focus. Update the selected state and results immediately; interrupt motion on the next choice. No stacked result transitions, reordering, delayed keystrokes or animation for late history. Not a change to the workspace tab strip.
- **Live · [File Upload](https://github.com/unovue/inspira-ui/blob/cc384ec9d240bbbadb6b8e7375d20d3657f071a7/app/components/inspira/ui/file-upload/FileUpload.vue).** While dragging, outline the existing composer target. On entering it, bring a small paperclip tile forward over a fading grid with the existing “Drop to attach. A folder goes in as its path.” instruction. Settle once and clear on leave, cancel or drop. Keep native Tauri hit testing, folder behavior outside the composer, paste, file picker and attachments. No replacement input or upload service. Never cover a pending question, queue actions or Stop.

## W74.5 — Decide what ships

[Inspira UI](https://inspira-ui.com/docs/en/getting-started) is a source collection. Its [Nuxt UI setup](https://inspira-ui.com/docs/en/getting-started/installation) maps colors to the tokens we already use. Adapt just the visual parts from the [reviewed revision](https://github.com/unovue/inspira-ui/tree/cc384ec9d240bbbadb6b8e7375d20d3657f071a7/app/components/inspira/ui). Record source paths and retain the [MIT notice](https://github.com/unovue/inspira-ui/blob/cc384ec9d240bbbadb6b8e7375d20d3657f071a7/LICENSE) for copied code; check per-component credits. Keep Nuxt UI controls and the active palette. No blanket installation, global token remap, new motion runtime or effects settings.

| Layout | At rest and in use |
|---|---|
| Digitization | Keep the etched landscape. Resolve light through the existing stationary ordered pattern. |
| Clean | Smooth falloff and a continuous line, with no pixel texture. |
| Technical | Straight edges, compact rule and grid cues. No added ambient field. |
| Minimal | Structural improvements and clear static selections only. No decorative light or movement. |

Use short, interruptible transitions (roughly 120–180 ms; up to 320 ms for the horizon). No idle loops, full-window blur, WebGL, particles or global pointer tracking. Reduced motion shows the settled state with no tracking or travel. Decorative layers are ignored by assistive technology and pointer events. Keep focus, labels and selection legible without color or transparency. No new animation in the transcript, thinking, approvals, code, diffs or composer text. Keep W73's comet and existing composer field.

### Checks

1. **Two screenshots to match with before/after views.** At about 440 px usable width, expand `Check the status` twice and `Finish the task`. Check the action columns, duplicate explanation, first-match behavior and outer border. At about 700 px, open a single question with ten or more destinations, select the first, queue `Check the release plan` and type `Leave my unsent draft here`. Show the last choice, return to the first, submit and cancel in separate runs. The footer stays reachable, the queue never covers an answer, and the draft and reading position survive. Repeat with both visible together in a short window.
2. **Interactions.** Try one and many questions, multi-select, disabled choices, descriptions, Other, notes, invalid input, timeout, quick rounds and a waiting approval. Try empty, single, mixed, grouped, duplicate-with-pictures and recovered queues, rapid changes, Edit with a draft, Send now and Stop. Repeat with both editors, long text, zoom and keyboard alone. Verify native file drags across targets and cancellation. Check search at narrow widths and during late results; check first use, returning Home, All projects, project and one-off starts.
3. **Appearance.** Compare all four layouts, day/night, custom accent, monochrome, reduced motion, 1× and Retina. Verify contrast, focus order, screen reader names and no layout jumps. Compare stills at rest and short recordings in motion. Keep only effects that clarify the target or give empty space character without competing with work.
4. **Native cost.** Before W74.1 and after the pass, use the same machine, window, preset, data and production WKWebView. Repeat [W73’s workloads](W73-duplicate-session-and-better-queuing.md#9-reading-position-and-performance-baseline), including long and short question cases. Record matched idle foreground/background, first open, Home card motion, filter changes, drag and tab switching as well. Compare frame and input p95, frames over 33 ms, scroll drift, startup, CPU/GPU and peak memory against the paired baseline. Repeat noisy comparisons. Require no new idle work, no lost focus or settled scroll drift and no repeatable slowdown; simplify or cut the responsible effect now. Save the comparison for the separate [performance pass](PERFORMANCE.md), not a promise to fix visual regressions later.

### Native comparison for the performance pass

Production frontend, debug Rust, macOS WKWebView, Digitization. Repeat with `bun test/perf/run.ts --build prod --label comparison --runs 'open@t40,file-drag@t40,tab-switch@t40,home-3@t0,startup-10@t0'`. Register the projects first: a fresh Home fixture changes the number of restored rows. Run `question-scroll@t2+motion~md` in a fresh process; `+motion` turns CSS motion **off**, not the system preference. The longer stream cases use [W73’s commands](W73-duplicate-session-and-better-queuing.md#9-reading-position-and-performance-baseline). Run `idle-cpu@t40` both normally and with `--background`.

| Measurement | Before | W74 |
|---|---:|---:|
| Warm Home card motion, frame p95 | 19 ms | 19 ms |
| Warm Search filters, frame p95 | 20 ms | 19–21 ms |
| Home workload, frames over 33 ms | 1.5% | 1.4–1.9% |
| Home web CPU / GPU process CPU, average | 24% / 5.5% | 23.3% / 6.2% |
| Home web memory peak | 364 MB | 370 MB |
| Warm startup, first rows / settled | 398 / 441 ms | 339 / 452 ms |
| Open 40 turns, first content / settled | 119 / 1031 ms | 132 / 1037 ms |
| Tab switch / drag feedback, input p95 | 45 / 17 ms | 47 / 17 ms |
| Short question, frame p95 in fresh process | 37 ms | 33 ms |
| Streaming prose / thinking, frame p95 | 19 / 18 ms | 18 / 19 ms |
| Typing while streaming, input p95 | 15.3 ms | 11–17.3 ms |
| Idle web CPU, foreground / background | 1.1% / 0.2% | 1.2% / 0.2% |

Treat these as reference samples, not thresholds. Short-question frame p95 varied up to 44 ms in the combined runs. Across all four layouts the request checks preserved the draft and focus, stayed at the end when following and settled with zero reading drift. The drag probe sends Tauri-shaped events through the app’s drop router, including cancellation and dropping a real file and directory. It does not exercise Finder itself.

A broader performance pass follows separately; it is not numbered or approved here.
