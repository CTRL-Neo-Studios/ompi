# W59 — A living composer — plan

Written 13 December 2026. Status: proposed; the decisions (§4) wait for the user.
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space".
Asked for by the user on 13 December, with the new shell (W58): as the tabs get quieter, the
composer gets more interesting. The user's words are in `sidenotes/projects-and-shell.md` §4
and §5.

## 1. What it is for

The composer should react to the user as if it knows they are there: "an entity that gets excited
when I type, when I use it, and plays with itself and waits around when it's waiting for omp, and
respond to me when omp gives it a result." It is alive, and it invites use.

In the user's words, what it does:

- Idle, it breathes.
- With the caret in the composer, it sits at the caret's place along the line.
- With text selected, it spreads over the selected span.
- It has its own motion while omp runs, and one each for a run that finished, failed, or was
  stopped by the user.
- With the mouse near or in the composer, it gets interested and plays around the pointer. The
  user calls this part "heavily experimental and optional".
- The model selector could react in the same way.

## 2. What there is

### 2.1 The field in the composer (`useField.ts`, `utils/field.ts`, `plans/UI-OVERHAUL.md` §5)

- The Default layout already has a moving thing in the composer: a patch of the field's dots,
  clipped to the composer's outline, under its frosted glass, so it reads as a glow. The
  composer's rim takes the field's colour along it.
- The patch has a fixed place: the composer's middle in the dark theme; low and to the right in
  the light one, where a glow behind the text would cost it contrast (UI-POLISH F5).
- It has two speeds: a slow drift at rest, and about four times faster and a little brighter
  while a reply streams (`advance`). A one-off wake exists (`pulse`, `kick`): brighter and quicker
  for about a second.
- The drift stops 5 s after the last key, pointer or wheel input and comes back on the next one.
  Drifting at 10 frames a second cost about 11 points of one core with ompi in front
  (`plans/PERFORMANCE.md`, 6 December). Streaming always moves it. Nothing moves while the window
  is hidden or behind another app, or with reduced motion (one still frame).
- UI-OVERHAUL's rule: motion answers a change of state, and the drift at rest is "the one standing
  exception".
- Technical draws the field over the whole window and keeps it out from under the composer; a
  ripple spreads from the composer while omp works. Minimal has no field.

### 2.2 The thinking indicator (`ThinkingIndicator.vue`)

A 4×4 dot matrix of 32 frames beside the live line, there only while omp works. Settled, it is
gone: a still one read as a stalled spinner. Minimal shows none.

### 2.3 What the composer knows (`Composer.vue`, `ComposerEditor.vue`, `useSession.ts`)

- Two text boxes: a plain one, and an editor when "Format Markdown as you type" is on. The plain
  one tells the text before the caret, not where the caret is on screen; the editor can say where a
  position is.
- A session says when it is working (`streaming`), and how a turn ended: its last reply has an
  error, was stopped (`aborted`), or neither.
- The model's name sits in the composer's lower row, with its own popover.

## 3. Design

### 3.1 What it is

The thing that lives in the composer is the field's patch that is there now (W59.D1). It gets
four things it can change, and a small set of rules that set them from what happens:

| It can change | Now | Becomes |
|---|---|---|
| Where it is along the composer | Fixed | Follows the caret, the selection, or wanders |
| How wide it is | Fixed | The selection's span; a swell |
| How bright and how quick | Two speeds, one wake | A level for each state, a kick for each key |
| Its colour | The accent's | The error colour once, for a failure |

It never shows words, never covers the text, and never moves anything else. Its height stays where
it is now: it only moves sideways. In the light theme it keeps low, under the controls, as now.

### 3.2 What it does

| When | Where | How |
|---|---|---|
| Idle, the composer not in use | Eases to the middle | Breathes: its light rises and falls over about 5 s, dimmer than anything below |
| The caret is in the composer | At the caret's place along the line, easing to it | Steady, a little brighter than idle |
| Text is selected | The selection's middle | As wide as the selection; a selection over several lines takes the whole width |
| A key is typed | At the caret | A kick: brighter and quicker, fading in about a second. Fast typing adds up, to a ceiling |
| omp is running | Leaves the caret and wanders from side to side by itself, slowly | The quick speed it has now while streaming. Typing a follow-up brings it to the caret; it goes back to wandering after |
| A run finished | Comes back to the caret, or the middle | Swells once to the whole width and settles, in about 1.2 s |
| A run failed | Stays | Drops, takes the error colour once, and recovers, in about 1.5 s |
| The user stopped a run | Stays | Falls away at once and comes back slowly, in about a second: cut off |
| The pointer is near or in the composer (W59.D8) | Leans towards the pointer, lagging and overshooting a little; goes back when the pointer leaves | Brighter as the pointer gets closer |

Each ending is a single gesture, then idle or the caret's state again. A gesture that starts while
another runs replaces it.

### 3.3 The model selector

After the composer's own motion is settled (W59.D7): the model's name in the composer shimmers
while that model works, and takes the ending's gesture once, in small: a brief lift for finished,
the error colour for failed, a quick dim for stopped.

### 3.4 How it is built

- **The rules are one pure function** (`utils/composer-life.ts`): from what is happening (focus,
  the caret's place, the selection's span, the last key's time, running, the last ending, the
  pointer) to where it should be, how wide, how bright, how quick and what colour. Tests hold it
  to §3.2's table.
- **`useField` draws it**: the patch's place and width come from those rules instead of being
  fixed, eased each frame so it never jumps.
- **Where the caret is**: measured only when the caret or the selection moves, never on a timer.
  The plain box is measured with a hidden copy of its text; the editor says it itself.
- **Breathing draws no frames** (W59.D2): the patch stands still and a layer above the glass, and
  the rim's light, rise and fall as an animation the compositor runs. The canvas draws only for
  input, a run and an ending, and stops 5 s after the last of them, as now.
- **A switch** in Settings › Appearance › Composer, "Living composer" (W59.D6). Off, the composer
  has today's field.
- **Reduced motion**: one still frame at the middle, as now. An ending shows as its colour for a
  moment, without movement.

### 3.5 The levels (`AGENTS.md`)

- It says nothing the conversation and the live line don't say: that omp works, and how a run
  ended. It is the same **live** state, felt rather than read.
- What it does at the caret, a key and the pointer answers the user's own input.
- Breathing at rest takes the place of the drift as the one standing exception to "motion answers
  a change of state". It is slower and dimmer than every other state, and stops with the window
  hidden, behind another app, or with reduced motion.

### 3.6 What it may cost

Measured first (W59.0), against these:

| Where | Limit |
|---|---|
| At rest, ompi in front, breathing | No more than 1 point of one core over today's rest |
| Typing | The perf harness's typing run no slower than today |
| A run | No more than the field costs while streaming today |

A part that can't meet its limit is cut back (fewer frames, a smaller patch) or dropped, and §6
says so.

## 4. Decisions (proposed, waiting for the user)

| # | Question | Proposed | The other way |
|---|---|---|---|
| W59.D1 | What it is drawn as | The field's patch that is in the composer now: a glow under the glass in Default. One thing, made to move | Crisp dots above the glass, a small dot-matrix creature in the thinking indicator's style |
| W59.D2 | Breathing at rest | For as long as ompi is in front, as an animation that draws no frames | Stops a few seconds after the last input, as the drift does now |
| W59.D3 | Where it rests when the composer isn't in use | The middle | Where the caret last was |
| W59.D4 | A failure's colour | The error colour, once | Brightness only, the accent kept |
| W59.D5 | Which layouts | Default first. Technical once the look is settled, as dots inside its composer. Minimal never | All at once |
| W59.D6 | The switch | "Living composer", on in Default | Off until the look is settled |
| W59.D7 | The model selector | Reacts to a run and its ending, as its own phase after the composer | Left out |
| W59.D8 | Playing with the pointer | Built last, behind its own switch "Plays with the pointer", off at first; kept or dropped after you try it | Left out |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W59.0 | Measure today's rest, typing and streaming costs; where the caret is, in both text boxes; breathing as a compositor animation | §6, with the figures against §3.6 |
| W59.1 | The rules (`composer-life.ts`); the patch follows the caret and the selection; a key's kick; the switch | Tests on the rules. The harness: the patch's place read back for a caret at the start, middle and end, and for a selection; pictures |
| W59.2 | Running, the three endings, breathing | The harness with a real omp: a run, one finished, one stopped, one failed; frames taken through each gesture |
| W59.3 | Reduced motion; the light theme; Technical (W59.D5); the costs again | The perf harness against §3.6; pictures in each |
| W59.4 | The model selector (W59.D7) | The harness |
| W59.5 | Playing with the pointer (W59.D8) | The native app, for you to try; kept or dropped |
| W59.6 | README, the catalog, UI-OVERHAUL §5's note on the standing exception | The full checks |

Motion can't be judged from pictures alone: after W59.1 and W59.2 the dev build is for you to try,
and the timings and strengths in §3.2 are set from what you say.

**Not in W59:** sound; a face or a character; reacting to an approval or a question waiting (the
conversation shows those); the Minimal layout; the other places the field shows (the context
meter, Technical's window).

## 6. Findings

None yet.
