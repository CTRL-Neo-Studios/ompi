# W61 — Dancing lights — plan

Written 13 December 2026. Status: proposed; the decisions (§4) wait for the user.
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space".
Asked for by the user on 13 December with a picture: "Interesting idea: dancing lights at the
bottom of the composer. What would them be like?" The answer they read the same day (one row of
dots along the foot, fireflies at rest, a ripple from the caret per key, a kick per chunk while omp
writes, an ending for each of finished, failed and stopped) is what this plan works out. It
follows W59 (`plans/W59-living-composer.md`), whose patch it joins.

## 1. What it is for

The composer reacts more, and more finely, than W59's patch can: a patch is one soft shape that
moves; lights are many small ones that each answer one thing (a key, a chunk of omp's reply, a tool
starting). Together they make the composer read as listening while you type, and as busy, in
rhythm, while omp writes.

## 2. What there is

- **The field** (`useField.ts`, `utils/field.ts`): dots on an 8 px grid (`CELL`), 14 colour bands
  (`BANDS`), drawn on one canvas under the panel at 25 fps while something moves, 10 fps while it
  drifts, none at rest (W59 breathes there as a CSS animation). The composer's patch is clipped to
  its outline (`paintPanel`).
- **What the composer tells the field** (`useComposerLife.ts`, W59): the caret's and the
  selection's place along the composer, keys typed (`typedAt`, `typing`), and how the last run
  ended (`useEnding`). The field draws faster while the patch travels (`travelling`).
- **omp's writing** arrives as `message_update` frames with a `delta` of text, and tools as
  `tool_execution_start` / `_end` (`utils/omp/frames.ts`). Nothing in the field hears them yet; it
  knows only whether the session streams (`busy`).
- **Cost** (W59 §6): at rest about 0.9 points of a core with breathing; typing as fast; the GPU
  about 5 points more while typing, likely the rim written each frame.

## 3. Design

### 3.1 Where

One row of dots along the composer's foot, inside its outline, on the field's grid: the row 6 px
above the bottom edge, from 16 px in at each side. Under the controls' row (attach, mode, model,
send), where nothing is read: the lights never pass behind text being typed. Each light is one of
those dots lit, brighter than the patch's, with a soft fall-off to its neighbours.

### 3.2 What they do

| When | The lights |
|---|---|
| At rest | Still: a few dim dots where the last lights stopped, breathing with the patch (the same CSS animation, no frames) |
| The caret comes in | One light at the caret's place, growing in |
| A key | A light leaves the caret's place both ways and fades over about 0.6 s; fast typing sends a run of them, up to 6 at once |
| omp writes | Each chunk of text kicks a light at a place that walks along the row with the reply's length, so a steady stream reads as a light running back and forth, a burst as several at once; at most one kick per frame |
| A tool starts | One pulse across the whole row, in the second colour (a tool's colour is the muted band), once |
| Finished | The lights run out to both ends and leave, brighter as they go |
| Failed | The row takes the error colour, the lights drop to still and fade over 1.5 s |
| Stopped | The lights freeze where they are, then fade over a second |

- With reduced motion: no lights move; an ending shows only as the row's colour, once.
- Minimal: none (W59.D5). Technical: later, with W59's Technical part.

### 3.3 How it is built

- The lights are a small list in `useField` (place, speed, life, colour), stepped each frame the
  field already draws and drawn in `paintPanel` after the patch, on the same canvas: no second
  canvas, no frames the field wouldn't draw anyway, except a light still moving.
- The rules (when a light is born, how it moves and fades, the endings) are pure functions in
  `utils/composer-life.ts` beside W59's, with tests.
- The composer tells the field about chunks and tools as it tells it about keys: a count of
  chunks and the time of the last tool start in `lifeState`, from the session's frames.

### 3.4 What shows, and at which level (`AGENTS.md`)

Decoration, inside the composer, answering what is happening there; no level of its own. It never
says what the conversation doesn't (W59 §3.5).

### 3.5 What it may cost

| Where | Limit |
|---|---|
| At rest | Nothing over W59's rest: no frames |
| Typing | The perf harness's typing run no slower than with W59 alone |
| omp writing | No more frames than the field draws while streaming now (25 fps) |

## 4. Decisions (proposed, waiting for the user)

| # | Question | Proposed | The other way |
|---|---|---|---|
| W61.D1 | At rest | Still, breathing with the patch: no frames | Fireflies drifting at 10 fps while ompi is in front (about the drift's cost: 11 points of a core before W59 stopped it after 5 s) |
| W61.D2 | With the patch | Both: the patch behind, the lights along the foot | The lights in place of the patch |
| W61.D3 | omp writing | A kick per chunk of text, walking along the row | An equaliser: the row's height in dots follows the rate of chunks |
| W61.D4 | A setting | Part of "Living composer": one switch for both | A switch of its own, "Dancing lights", on |
| W61.D5 | Tools | One pulse across the row as a tool starts | Nothing for tools |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W61.0 | Where the chunks and tool starts can be heard for the composer in front, without a cost per frame | §6 |
| W61.1 | The rules and their tests; the lights drawn; keys and the caret | Tests; the harness, read back through `__ompiField` |
| W61.2 | omp's writing and tools; the endings | The harness, a run finished, stopped |
| W61.3 | Cost against §3.5 | The perf harness, `+life` |
| W61.4 | README, the catalog | The full checks |

**Not in W61:** lights in Technical; lights anywhere but the composer (the top row's dots, the
model's name); sound.

## 6. Findings

None yet.
