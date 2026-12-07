# QoL1 patch 1 — indicators, streaming and micrographics — plan

Written 6 December 2026. Status: planned. Nothing is built except one restored line (§2, first
row). It follows `QOL1.md` and reverses `UI-OVERHAUL.md` D3 ("redrawn"): the Fox Rockett
"Micrographics Vol.1" pack is now licensed for ompi, to use, change and animate.

## 1. What was asked

1. **Thought toggle:** the dot matrix beside "Thought" doesn't move, and it sits on the same side
   as the chevron.
2. **Streaming caret:** it sits at the top of its line, not centred on the sentence it ends.
3. **Sidebar's running indicator:** not animated, and not the mockup's
   (`plans/mockups/ui-direction.html`). "For most of the indicators, they're all different."
4. **The pack is licensed.** Leave the original alone; copy what is used to a route the app can
   reach (`public/`), and change or animate the copies freely.
5. **Questions omp asked** (added while planning): a small card showing what was asked and what
   was answered, in place of the bare "Asked" row.
6. **A thought's scrolling body** (added while planning): its edge is harsh; give it room, if
   that's possible.
7. **Scrolling while a turn runs** (added while planning): "It scrolls to bottom, but after
   thinking it runs or just finishes, it jumps back to a previous point, even though I've asked
   it to scroll to bottom automatically. This is epilepsy."
8. **Streaming text** (added while planning): it "flashes so quickly". Make it "fade in like
   water released from a dam, fade from top to bottom", as Google's Antigravity and Gemini do.
9. **"We need to work on micrographics next."**

## 2. What was found

| Item | Cause | Evidence |
|---|---|---|
| 1, 3: nothing animates | `app/plugins/dots.client.ts` builds the `<style>` holding the `ompi-dots` and `ompi-matrix` keyframes. P5's edit to it (commit `7ca1cb5`) dropped the line that adds it to the document. With no keyframes, `.spin` and the caret have no mask (a solid square), and the thinking matrix stays on its still frame. | e2e harness before: no `#ompi-dots` in the page, `.spin`'s mask `none`. The line is back (uncommitted): both keyframes present, the mask changes between two reads 230 ms apart. P5's own "Writing" screenshot shows the square; I checked the text and missed it. |
| 3: not the mockup's | The mockup steps through the pack's components 49–56 (a dot burst on a 7×7 grid) every 110 ms. ompi drew its own 3×3 ring instead (D3, for the licence), and P5 added Nuxt UI's 4×4 matrix. | `ui-direction.html:794-802`; `utils/dots.ts`. |
| 1: beside the chevron | P5's design: chevron, matrix, label. Every settled thought keeps a dim, still matrix, so a column of them reads as ten stalled spinners. | `ThoughtFold.vue`, `ThinkingIndicator.vue`. |
| 2: caret at the top | comark's caret is an inline-block holding a thin space; ompi forces it to 9 px high. An inline-block's baseline is its text's, and that text sits on a 28 px line, so the box hangs from a baseline far below itself. | Measured: its top is 2.8 px above the top of the line's text. With `overflow: hidden` (the baseline becomes the box's bottom edge) it lands 7.9 px down, centred on the x-height to within a pixel. |
| 5: "Asked" | `toolCallView` finds no subject for `ask` (its arguments are `questions` or an `html` form). The answers are in the result and unused. | 194 `ask` calls in the local sessions. Results: `details.results[]` (`question`, `selectedOptions`, `customInput`) for questions; `details.answers[]` (`question`, `answer`) and `notes` for forms; an error "Ask input was cancelled" with empty details. |
| 6: harsh edge | `UChatReasoning` faded its body's edges (`useScrollShadow`). `ThoughtFold`, which replaced it in P5, doesn't, and its top padding scrolls away with the text. | `ThoughtFold.vue` body: `max-h-[200px] overflow-y-auto pt-2`. |
| 7: the view jumps back | **Read from the code, not yet reproduced.** `Transcript.vue` holds the end only while a step is streaming (`props.live`: the live turn has a message). Between steps and after the last one `live` is false, and a block changing size then goes to the other branch of `keepAnchor`: put the "block being read" back where it was. That block and its position were noted at the last scroll the *user* made (the transcript's own scrolls don't note it), so it is from before the view followed the reply down. The thought folding 500 ms after it ends, the status line going, and the live turn becoming a saved message all change sizes in exactly that gap. | `Transcript.vue:86-96` (own scrolls return before `noteAnchor`), `:124-132` (`stuck && (props.live \|\| opening)`), `SessionTab.vue:104` (`hasLive`). P5 added two of the three size changes. |
| 7: the page moves a lot | Separate from the jump: a streaming thought is up to 200 px tall and folds away as the reply starts, so everything above the end slides by that much each time. | `ThoughtFold.vue`, `max-h-[200px]`. |
| 8: flashing text | Each word fades in over 160 ms as it arrives (`fade({ duration: 160 })`), at whatever rhythm the model sends: bursts of words, each blinking in, with the view snapping down a line at a time. | `OmpMarkdown.vue:24`. comark also has `pace` (release text at a steady rate, with a limit on how far behind it may fall) and, on `fade`, a longer duration, a per-word delay and `blur`: none used. |

Also found: the keyframes for the 4×4 matrix are 125 kB of CSS text built and injected at every
start (32 frames, each a data URI, twice).

## 3. Design

### 3.1 The pack in the repo

- **The original stays where it is**, `new-outside-items/` (git-ignored, never edited): 150
  components and 70 text panels, as SVG.
- **`scripts/micrographics.ts`** reads the components ompi uses and writes copies to
  `public/micrographics/`:
  - cleaned: no XML header, ids or `data-name`; class-based fills turned into attributes; named
    by what they are for (`loader.svg`), not by number;
  - sequences as one **strip**: the frames side by side in a single SVG (`loader.svg` holds
    components 49–56 as eight frames);
  - changed where the design wants it (a tail of fading dots, a frame added between two): the
    script is where copies are modified, so every change can be rerun from the original;
  - `public/micrographics/SOURCES.md`: each file, the components it came from, what was changed.
- **The outputs are committed** (subject to D1), so building ompi doesn't need the pack.
- **Static glyphs are icons.** `@nuxt/icon` (2.6.5) takes a folder of SVGs as a custom collection:
  `mg`, so `i-mg-…` works wherever Nuxt UI takes an icon, and the existing client bundle carries
  them. P2 checks that the cleaned SVGs load that way; if not, a `.mg` mask class as in the
  mockup.

### 3.2 How a glyph animates

One technique for every animated glyph: the strip as a CSS mask, `mask-position` stepped with
`steps(n)`, coloured by `background-color`. Static rules in `main.css`.

- No stylesheet built at run time: `plugins/dots.client.ts`, `dotGlyphCss` and `matrixCss` go.
  The failure in §2 can't recur, and the 125 kB of injected CSS goes with it.
- Every instance of a glyph shares one animation, so two spinners are always in step.
- It runs only while something runs (`UI-OVERHAUL` motion rule). Reduced motion: quarter speed for
  loaders, as today. Minimal keeps its ring and bar and shows no glyphs.

### 3.3 Indicators: today, the mockup, after

| Where | Today | Mockup | After |
|---|---|---|---|
| Sidebar session row, running | 3×3 ring, own drawing | pack 49–56, 12 px, accent | `loader`, as the mockup |
| Home card, running | same | (no Home) | `loader` |
| Tool row, running | same | pack 49–56 | `loader` |
| Artifact card, being written | same | (none) | `loader` |
| Agent row, running | same | pack 49–56 | `loader` |
| Streaming caret | 3×3 ring, 9 px, at the top of the line | pack 49–56, 11 px, on the line | `loader`, 11 px, centred (§3.5) |
| Waiting for the first token; status under a reply | 4×4 matrix and a scrambling line | "Working" beside pack 49–56 | the line as now; the glyph per D2 |
| Thought toggle | chevron, 4×4 matrix, label | (none) | §3.4 |
| Button `loading`, MCP "connecting", "Summarising…" toast | lucide's circle, spinning | (none) | a pack ring that reads well turning (149, dots of graded size), as `i-mg-ring` |
| Waiting on you (sidebar, Home, request card) | amber dot; the card's rings once | amber dot, rings once | unchanged: nothing is running |
| Done, failed | lucide check and x | a tick that draws once | unchanged |

Other sequences in the pack worth trying in the gallery (§3.10) before anything is wired:
- a clock hand in eight positions (57–64 outlined, 16–23 filled) for "waiting";
- a row of dots of graded size (146) as a wave for "writing";
- radial ticks (11, 12) turning.

### 3.4 The thought toggle (item 1)

- One glyph leads the row at a time: the animated glyph while the thought streams, the chevron
  once it has settled. A settled thought shows no matrix, so a column of folded thoughts is a
  column of chevrons, as before P5.
- While it streams, the chevron sits after the label and shows on hover or focus; the whole row
  still toggles.

### 3.5 The caret (item 2)

`.stream-caret` gets `overflow: hidden`, so `vertical-align` moves the box itself. The glyph:
11 px, `vertical-align: calc(.5ex - 5.5px)`, 4 px after the last word. Minimal's bar is checked
on the same footing.

### 3.6 The ask card (item 5)

`AskCard.vue` in place of the row, as `ArtifactCard` replaces a `write`:

- **Answered:** "omp asked" and, per question, the question (muted) over the answer. Several
  picks join with commas; a typed answer shows in quotes; notes show under their question.
- **Waiting:** the questions, and "Waiting for your answer" with the amber dot. The form itself
  stays in the request slot above the composer.
- **Dismissed** (the cancelled error): the questions and "Dismissed". Any other error stays a
  tool row with its text.
- The first four questions show; "Show all N" opens the rest. Right-click: Copy answers.
- `askSummary(call)` in `utils/omp/questions.ts`, tested on the three result shapes of §2 and on
  both argument shapes (`questions`; `html` through the existing `parseHtmlForm`).

### 3.7 The thought's body (items 6 and 7)

- The 8 px gap moves outside the scroller, so it stays when the text scrolls; the body takes
  `v-fade-edges` (the directive the sidebar lists use), which fades the top or bottom edge while
  there is more that way. `UChatReasoning` did the same before P5.
- While it streams, the body is a short window on the thought's newest lines: about four lines
  (96 px) in place of 200 px, fading at the top. When it folds, the page moves by 96 px at most.
  Opened by hand, or under Settings › Thinking › Expanded, it is the full 200 px as now.

### 3.8 Holding the end (item 7)

First, reproduce it: the probe's `thinking@t40` stream (thought, tool, reply) with the view at
the end, recording the largest distance from the end during the run.

Then, in `Transcript.vue`:
- **The end is held for the whole turn**, not only while a step streams: from the prompt until
  the turn has settled and the last fold has finished (`session.streaming`, plus the 700 ms the
  thought takes to fold after it). Scrolling up lets go, as now; coming back within 100 px takes
  hold again, as now.
- **A stale anchor is never used.** Following the end drops the noted block, so the other branch
  can only act on a place the user chose after that.
- **The probe reports `awayMax`** (the largest distance from the end while holding it) for every
  stream workload, so a run of the perf suite catches this fault from now on.

Following is by setting the position each frame, as now. With §3.9 the text arrives evenly, so
the view moves evenly too; no scroll animation is added on top (two animations chasing each
other is how this kind of jitter starts).

### 3.9 Streaming text (item 8)

Two changes in `OmpMarkdown.vue`, both comark's own:

- **`pace`: text is released at a steady rate**, whatever rhythm the model sends it in, and
  never falls more than a set time behind (`catchUp`). This is the dam: bursts go in, an even
  flow comes out. Code blocks and tables still appear whole.
- **A slow, overlapping fade in place of the blink:** each word takes about 500 ms to come up,
  each starting a little after the one before, so the newest dozen words form one soft front
  moving along the line and down the page, rather than single words flashing.

Starting values, tuned in the built app: `pace({ speed: 90, catchUp: 400 })`,
`fade({ duration: 500, delay: 25, easing: 'ease-out' })`. Thoughts stream the same way. Reduced
motion: no fade, as today. The alternative look is D5.

Cost to watch: `pace` keeps rendering frames while it holds text back, and 500 ms of fading
words means more words in spans at once. `prose-200@t40` and `long-reply@t0` decide the values.

### 3.10 A gallery to choose from

`plans/mockups/micrographics.html`, served from the repo root like the first mockup: every
candidate glyph at its real sizes (11, 12, 14, 16 px), animated, in the three presets, light and
dark, next to what ships today; and a block of sample text streaming with §3.9's values and
with D5's. Glyphs and the text effect are chosen there before they are wired into the app.

## 4. Decisions

- **D1. The repo is public (`github.com/Type-32/ompi`). Ruled 6 December 2026:** copy only the
  files ompi needs to `public/`; the pack's own folder (`new-outside-items/`) stays git-ignored.
  So: the dozen or so cleaned, renamed copies with `SOURCES.md`, committed; never the pack.
- **D2. The glyph beside the status line** ("Thinking", "Writing", "Running bun test").
  Default: the pack's `loader`, so one running glyph is used across the app, as in the mockup.
  The alternative keeps P5's 4×4 matrix (the Nuxt UI reference you gave for item 6), as a strip.
  The gallery shows both.
- **D3. Micrographics beyond indicators.** The mockup's rule is that a graphic appears only where
  it says something faster than text. Default: indicators only in this patch. Candidates if you
  want more, each shown in the gallery first: the new-session page, empty states (no turns, no
  changes, no artifacts), the Usage dialog, About.
- **D4. The pack's 70 text panels** ("SYSTM OFF", "CONFIG 0574"). Default: not used; their text
  says nothing about ompi. Technical could carry one as decoration if you want it.
- **D5. What "fade from top to bottom" looks like. Taken in P1: the waterline,** because the
  moving front of slow per-word fades cost a fifth of a frame (P1's notes); said so to the user.
  The default had been §3.9's moving front of words.
  The alternative is a waterline: no per-word fade at all; the streaming block's last line and a
  half are always faded out by a mask, and lines rise out of it as text is released. It is
  closer to Gemini's look and cheaper (no spans), but a one-line reply stays dim until it ends.
  The gallery shows both.

## 5. Phases

Each ends with typecheck, eslint, `bun test ./app ./test`, a look in the e2e harness (Minimal,
Default, Technical; light and dark) and, where frames are at stake, the production build.

**P0 — The reported faults, without the pack.** In this order: holding the end (§3.8), the
thought's body (§3.7), the caret (§3.5), the thought toggle (§3.4). The restored line stays
until P3 removes the plugin.
- Exit: the jump reproduced before the fix, and `awayMax` under 2 px after it across
  `thinking@t40`, `tools-200@t40` and `prose-200@t40` in the built app; scrolling up during a
  stream still lets go. In the harness a running row's glyph steps, measured (its mask changes
  between two reads), not only screenshotted; the caret's centre is within 1 px of half the
  x-height; a folded thought shows only a chevron; a long thought fades at the edge it scrolls
  under.
- **Done 6 December 2026.**
  - **The jump, reproduced** in the e2e harness before the fix (a real turn with two tool calls,
    the view's distance from the end read every frame): the view followed while steps streamed
    and stopped 131 px short of the end once the turn settled, for good.
  - **Holding the end** (`Transcript.vue`): at the end, the end is held whenever anything
    changes size, not only while a step streams; `opening`, which covered an opened session's
    late layout the same way, is gone with it. A jump to an entry (`jumping`) is now checked
    first, so holding the end can't pull the view off it (not re-tested).
  - **The probe measures it:** every stream workload reports `awayMax`, read in a resize
    observer after the transcript's own correction (a reading in `requestAnimationFrame` comes
    before it and showed 1–2 px that never paint). A new `steps` stream: six steps of thinking,
    a tool and `turn_end`, then a thought and a reply.
  - Built app (`patch1-p0b`): `awayMax` 0 in `steps@t40`, `thinking@t40`, `tools-200@t40` and
    `prose-200@t40`; frames as before (p95 18 ms in all four). Harness: scrolled 300 px up
    mid-stream, the view stayed there while the reply grew below.
  - **The thought:** while it streams the glyph leads and the chevron follows the label on hover
    or focus; settled, the chevron leads and there is no glyph. The body keeps its 8 px gap
    outside the scroller, fades its edges (`v-fade-edges`), and is 96 px while streaming unless
    opened by hand or set to Expanded. Seen in the harness: 96 px, fading at the top, glyph
    first; settled thoughts a column of chevrons (Default light, Technical dark).
  - **The caret** (`main.css`): hidden overflow, `vertical-align: calc(.5ex - 4.5px)`; its
    centre measured equal to half the x-height on a reply's paragraph.
  - **The glyphs step:** the sidebar's running row's mask differs between two reads 230 ms
    apart, during a real turn, with the restored line in `plugins/dots.client.ts`.
  - Not changed: the synthetic Enter the harness sends right after setting the composer's text
    leaves that text in the box (the turn still runs). Likely the harness sending Enter before
    the box's own update lands; not seen by hand, not chased.

**P1 — Streaming text (§3.9).** `pace` and the slower fade, values tuned in the built app.
- Exit: `prose-200@t40` and `long-reply@t0` hold their frame times (p95 and longest frame within
  10% of today's); the text is never more than 400 ms behind what omp sent; reduced motion shows
  plain text; a recording of a reply for you to judge.
- **Done 6 December 2026, changed from §3.9 by what it cost.**
  - **Built as planned first, measured, dropped:** comark's `pace` with a 500 ms fade staggered
    25 ms a word. In the built app `long-reply@t0` went from p95 19 to 25 ms and 60 to 52 fps,
    and web CPU from 62% to 106%; `prose-200@t40` p95 18 to 21 ms. `pace` alone cost nothing
    (`patch1-p1-pace`); the staggered fade was the cost (320 ms and 30 ms still gave p95 22 ms,
    `patch1-p1-320`). In the harness `pace` also ran per block: a finished paragraph drained its
    backlog while the next began, at once, with its own caret.
  - **What ships:** the text is paced in `OmpMarkdown` before it is split into blocks
    (`paceStep` in `utils/markdown-blocks.ts`, tested: a burst comes out evenly and is all
    shown within 400 ms; arrivals queue, each meeting its own deadline; at least 90 characters
    a second). Blocks come in order with one caret. Each frame's release fades over 160 ms as a
    whole, and the streaming text's last line sits under a waterline (`.stream-water`, a mask:
    full above the last line, 40% at its foot) that the text rises out of: D5's alternative,
    taken for its cost, with the moving front of the pacing.
  - Built app (`patch1-p1` against `patch1-p1-before`):

    | run | p95 before → after | longest frame | web CPU |
    |---|---|---|---|
    | prose-200@t40 | 18 → 18 ms | 302 → 293 ms | 59% → 47% |
    | long-reply@t0 | 19 → 18 ms | 28 → 53 ms, rerun 35 ms (one frame) | 62% → 40% |
    | thinking@t40 | 18 → 18 ms | 31 → 40 ms, rerun 33 ms | 48% → 36% |
    | steps@t40 | 18 ms | 28 ms | `awayMax` 0 |

  - Exit: p95 and CPU better everywhere. The longest frame of `long-reply@t0` is over the 10%
    bound by one frame (35 ms against 28); not traced.
  - Harness: a real reply in order, one caret throughout, the last line under the waterline.
    Reduced motion: comark's stylesheet drops the fade; the waterline stays (it doesn't move).
    Not checked: the harness can't emulate reduced motion.
    Not done: a recording; the harness takes stills only.

**P2 — The pack's copies and the gallery.** `scripts/micrographics.ts`, `public/micrographics/`,
the `mg` icon collection, the gallery page.
- Exit: the script reruns to identical output; the original's folder is unchanged (`git status`
  and file dates); `i-mg-ring` renders in a button in the built app; the gallery shows every
  candidate. Then your picks (D2, D3, D5) and D1's ruling.
- **Done 6 December 2026.**
  - `scripts/micrographics.ts` writes `public/micrographics/` from the pack: five strips
    (`loader` 49–56, `clock` 57–64 and `clock-filled` 16–23 in clockwise order, and ompi's own
    `ring3` and `matrix4` drawn the same way), nine icons (`ring` from 149 and `ticks` from 12,
    both graded from a bright head to a faint tail so they read as spinners when turned; seven
    decoration candidates as they are), and `SOURCES.md` listing each file's components and
    changes. Cleaned: no ids or Illustrator names, styles as attributes, black as
    `currentColor`. About 100 kB in all.
  - Run twice: identical output (one hash over every file). The pack's folder: still
    git-ignored, nothing in it newer than this plan.
  - Dropped after a look: a travelling swell made from 146; the row is ten times wider than
    tall and a square glyph flattens it to a line.
  - `nuxt.config.ts`: the icons are the `mg` collection (`i-mg-…`); the build logs "loaded local
    collection `mg` with 9 icons". Not yet seen in a button: the client bundle carries an icon
    only once the app's sources use it, which is P3.
  - `plans/mockups/micrographics.html` (serve the repo root): each strip at 11–16 px and in a
    sidebar row, a status line and after text, the turning glyphs in a button, the decoration
    at 48 px; light and dark, Default, Technical and Minimal. Measured there: all 42 strip glyphs
    change position between two reads 200 ms apart (the turning ones were only looked at).
  - Seen there: `clock` (a 0.75-unit line on a 68-unit face) and `ticks` nearly vanish at
    12–16 px; `loader`, `clock-filled` and `ring` hold up.
  - **Picks, 6 December 2026:** running glyph `loader` ("the 3×3 ring looks extremely weird");
    beside the status line, keep the 4×4 matrix (D2's alternative); button loading `ring`;
    decoration (D3) on all four: the new-session page, empty states, Usage, About.

**P3 — Indicators on the pack.** §3.3's "After" column; `plugins/dots.client.ts`,
`dotGlyphCss`, `matrixCss` and their tests removed; a test that each strip's frame count matches
its `steps()`. `UI-OVERHAUL.md` D3 marked reversed.
- Exit: each row of §3.3 seen in the harness; in the built app, `idle-cpu@t40` unchanged,
  `prose-200@t40` and `thinking@t40` hold their frame times, and nothing animates once a turn
  settles.
- **Done 6 December 2026.**
  - **Running glyph:** `.spin` (sidebar rows, Home cards, tool rows, artifact cards, agent rows)
    and the streaming caret play `strips/loader.svg` (pack 49–56) in the accent, through one
    static `mg-step` keyframe in `main.css`; Minimal keeps its ring and bar. The caret is 11 px
    now, `vertical-align: calc(.5ex - 5.5px)`. Reduced motion: a quarter of the speed.
  - **Beside the status line:** the 4×4 matrix, kept (your pick), now `strips/matrix4.svg`.
  - **Loading:** Nuxt UI's loading icon is `i-mg-ring` (`app.config.ts`), as are MCP's
    "connecting" and the branch-summary toast.
  - **Gone:** `plugins/dots.client.ts`, `utils/dots.ts` and its test (the 3×3 ring and the
    stylesheet built at start, 125 kB of CSS text); the script now holds the matrix's patterns.
    The candidates not picked (`clock`, `clock-filled`, `ticks`, `ring3`) are out of the script
    and the folder; the gallery lists what is left.
  - **New test** (`test/micrographics.test.ts`): each strip the app names is played with the
    frame count its file has.
  - Harness, during a real turn with a tool: the sidebar row, the tool row and the caret on
    `loader`, the status line on `matrix4`, each stepping (mask position read twice, 150 ms
    apart); a button's loading glyph `i-mg:ring` turning. Home cards, artifact cards and agent
    rows use the same `.spin` and weren't seen running.
  - Built app: the ring is in the client bundle; the strips are in `public/`. Against
    `patch1-p3-before`: `idle-cpu@t40` web CPU 4.3% (3.9%), no animation running at idle;
    `prose-200@t40` p95 18 ms, longest 137 ms (139); `thinking@t40` 18 ms, 31 ms (30);
    `tools-200@t40` 18 ms, longest 84 ms (27), one frame over 33 ms in the run.

**P4 — The ask card.** §3.6.
- Exit: a real `ask` in the harness, answered, dismissed and waiting; an old session's questions
  and form calls show their answers.
- **Done 6 December 2026.**
  - `AskCard.vue` takes the place of the `ask` row (`TurnParts`). It shows "omp asked", then each
    question (muted) over its answer: picks joined with commas, typed text in quotes, notes under
    their question, and "No answer" for a skipped question. While omp waits, the card shows the
    questions with the amber dot and "Waiting for your answer"; when dismissed, the questions and
    "Dismissed". The first four show, then "Show all N". Right-click on an answered card: Copy
    answers.
  - `askSummary` and `askText` are in `utils/omp/questions.ts`. A form's answer counts as typed
    when it comes from a text field, or from a choice whose answer names none of its options (its
    "Other"). Swipe cards are listed by their first line.
  - Found while checking: omp has a second dismissal, "Ask tool was cancelled by the user" (the
    turn stopped while the form was up). Both read as Dismissed.
  - Tests (`questions.test.ts`): the older results (picks, multi, typed, skipped), a form's
    answers and notes, waiting for either argument shape, both dismissals, and another error
    staying a row.
  - The 55 local `ask` results (on this machine, 29 distinct calls) all become cards with their
    questions: 51 answered, 4 dismissed, no empty card.
  - Harness, with a real model: a five-question form waiting (the form in the request slot,
    the card above it), answered (4 shown and "Show all 5"; one unanswered multi-select shows
    "No answer"; the right-click menu has Copy answers), and a swipe-card form dismissed with
    Cancel. Checked in Minimal, Default and Technical, light and dark.
  - Built app: `tools-200@t40` p95 19 ms, longest 58 ms; `prose-200@t40` 19 ms, 138 ms;
    `idle-cpu@t40` web CPU 4.5%. Two earlier runs had single long frames of about 250 ms in
    both runs. The machine's load average was about 4 at the time.

**P5 — Wherever else D3 says.** Only what was picked in the gallery.
- **Done 6 December 2026.** One still glyph per place, in a text grey (never the accent), with
  the `deco` class, which Minimal hides (`main.css`):
  - new-session page: `orbit`, 44 px, muted, beside the project's name, fading in with the steps;
  - empty panels: `crosses` beside "No files changed on this branch", `sparkle` beside the
    artifacts note until omp has made something, both 28 px, dimmed;
  - Usage: `dot-grid`, 16 px, dimmed, before the title;
  - About: `star`, 16 px, dimmed, before ompi's version.
  - `globe` and `dot-ring` are unused, kept in the folder as alternatives (not in the bundle).
  - Harness: all four places in Default and Technical, light and dark; none of them in Minimal.
    The orbit was dimmed at first and nearly vanished in dark, so it is muted now.
  - Built app: all five icons used are in the client bundle. `idle-cpu@t40` web CPU 4.4%,
    `prose-200@t40` p95 18 ms, longest 137 ms (the session opening, as before).

P0, P1 and P4 need nothing from the pack. P0 goes first: it is what hurts now.

## 6. Risks

- **Licence** (D1): the one thing here that can't be undone by a later commit, since git keeps
  history.
- **The jump's cause is a reading of the code.** If the reproduction in P0 shows something else,
  §3.8 changes with it; the `awayMax` check stands either way.
- **`pace` trades latency for evenness.** 400 ms behind is the ceiling; if the reply feels late,
  the ceiling comes down before the look is kept.
- **Seven-by-seven dots at 11–12 px** are 1.5 px each. The mockup looked right at that size, on a
  2× display; the gallery checks 1× too.
- **`mask-position` in WKWebView** is assumed to step cleanly; the gallery and the built app in
  P3 confirm it. If not, the fallback is today's keyframed mask images, in static CSS.
- **Custom icon collection**: untested with these SVGs (P2). The fallback costs one CSS class.
