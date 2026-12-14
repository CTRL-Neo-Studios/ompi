# W62 — The top row and the composer, second pass — plan

Written 14 December 2026. Status: built the same day from the user's notes on W58, W60 and W61
(§1), with the calls in §4 taken by me as the notes were specific; seen in the e2e harness (§6).
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space".

## 1. What it is for

The user's notes, 14 December, with four pictures:

> why isn't the bar reaching to the left?
>
> Not much space for breathing between the top and the bottom. Also, there's no highlight on
> whichever tab is the one being focused right now. Tabs are capsules, okay?
>
> matrix doesn't move. Matrix only updates when I type. When I leave, after several seconds, then
> it would disappear, which it shouldn't. I think your matrix is updated differently, so probably
> make that a separate thread (IF IT HELPS WITH PERFORMANCE.)
>
> When I type, the whole bottom should be dancing, BUT only a margin range under the caret dances
> the highest. Like dancing music spectrum things where the highest is where the caret is at, no?
>
> When I send, there should be something like a ripple effect for the background matrix. Same for
> the dancing lights. Dancing lights appears rigidly but disappears smoothly, which is weird, so it
> should appear and disappear smoothly.

## 2. What there was

- The top row began at the panel's left edge; the window's buttons sat over the left sidebar's
  top, in a strip of their own (W58). It was 36 px tall. The tab shown was only brighter text.
- The lights (W61) were single dots born by events (a key, a chunk) that moved and died: at rest
  nothing moved, and the still dots left behind went with the strip's breathing. They came in over
  80 ms and went over their life, and were stepped by the field, which drew only while something
  moved.

## 3. Design

### 3.1 The top row

- It spans the window, from right after the window's buttons (72 px on macOS) to its right end;
  Home, Search and New session start there. 44 px tall, the window's buttons centred in it
  (`set_traffic_lights_inset(12, 15)`).
- Tabs are capsules: the one shown is filled (`--ui-bg-elevated`), the others only on hover.
- They gather at the row's centre ("Tabs should gather towards the center", the user, 14
  December); more than fit scroll as before, the first still reachable.

### 3.2 The send's ripple

A send (the session starting a run, from the composer in front) sends a ring of dots out from the
send button across the composer's field patch over 0.9 s (`ripple` in `utils/field.ts`), and a
front along the lights from right to left.

### 3.3 The lights as a spectrum, in a worker

- Columns of dots every 6 px, up to three dots tall, along the composer's foot (a 12 px strip).
- At rest a low swell wanders along the row and never stops. Typing sets the whole row dancing,
  highest over the caret. omp writing lifts where its reply has walked to; a tool and a send run a
  front along it; finished runs two fronts out from the middle; failed sinks it into the error
  colour; stopped cuts it down and lets it come back.
- Each column eases up in about 0.1 s and down in about 0.3, so lights come and go smoothly.
- Drawn in a worker on an OffscreenCanvas (`workers/lights.worker.ts`), about 30 times a second
  while ompi is in front, from messages the composer sends when something changes
  (`useLightsRow.ts`). The field no longer steps them.

## 4. Calls taken

| # | Question | Taken | The other way |
|---|---|---|---|
| W62.D1 | Where the top row starts | After the window's buttons, over the left sidebar too | At the panel's edge, as before |
| W62.D2 | A separate thread | The lights only, in a worker: they now draw all the time, and a worker keeps that off the page's thread and out of the field's frames. The field stays where it is: it writes the composer's rim and reads the layout, which a worker can't | The field moved too |
| W62.D3 | The lights at rest | Moving, always, at a low height, while ompi is in front | Still, as W61.D1 had it |
| W62.D4 | The ripple's origin | The send button, at the composer's right foot | The composer's middle |

## 5. Phases

One pass: the top row, the ripple, the spectrum and its worker; then the harness and the cost.

## 6. Findings

- **The worker's first frame.** A wake drew with no time passed, so the columns never rose while
  ompi was behind; the first frame after a wake now moves by one frame's time.
- **A canvas between `left` and `right`** keeps its own width: the strip was 24 px wide until its
  width was set outright.
- **"No session for tab …"**, seen once in W59 and twice after a reload in W62's harness: a
  session's pane mounted while its tab had no session. The pane only read the session, trusting
  that whoever showed the tab had made it first; but the pane is loaded asynchronously and leaves
  through a transition, so its mounting isn't tied to that moment. Fixed (14 December, at the
  user's word) by making the pane take its session as it mounts: a tab still open and not parked
  gets one then (`sessionFor`), and a pane whose tab has gone, mounting on its way out, draws
  nothing (`TAB_KINDS.session` in `useTabs.ts`); the tabs' restore logs a failure instead of
  losing it.
  - **Not reproduced** before the fix, in: 2 cold starts of the harness, 5 reloads after real
    edits to `Composer.vue`, `SessionTab.vue`, `useSession.ts`, `useTabs.ts` and
    `useComposerLife.ts` and 5 after only touching them, 3 reloads during a streaming reply, and
    about a dozen plain reloads; the last rounds with a trail of every activate, make and drop
    printed whenever a pane found no session. So which path left the pane without one is a
    reading of the code, not something seen.
  - After the fix: reloads, a tab opened and closed at once with the same conversation opened
    again, and a pane asked for a tab that doesn't exist: no error, the pane shown, no session made
    for the missing tab.
  - Debugging through `import('/_nuxt/composables/useTabs.ts')` after an edit loads a second copy
    of the module (the app imports it with Vite's `?t=` stamp), with its own tabs and restore:
    import the URL the page already loaded.
- **Cost of lights that always move** (the perf harness, `--build dev`, CPU % of one core,
  app / web content / GPU):

  | Run | Lights on | Off (`lights`) |
  |---|---|---|
  | At rest, 30 fps, inside the frosted composer (first try; both runs marked unfocused) | 4.7 / 5.3 / 5.8 | 0.1 / 0.2 / 0 |
  | At rest, 15 fps, the strip on a layer of its own | 3.5 / 3.4 / 4.0 | 1.6 / 2.6 / 1.7 |
  | Typing into 200 turns, key to paint p95 | 9.3 ms | 18.3 ms (noise between batches is wider) |
  | Typing, CPU | 6.2 / 16.1 / 14.0 | 4.9 / 14.0 / 11.8 |

  The worker keeps the drawing off the page's thread, but the cost is the compositor's: each frame
  of the strip is composited again with the composer around it. So at rest it draws at 15 fps
  (30 while something happens), on a layer of its own (`translateZ(0)`), and omp's chunks no
  longer each wake a frame. Moving all the time still costs about 5 points of a core at rest, where
  W61's still lights cost none: the price of "it should keep moving".
- In the harness: the top row from the left with the sidebar open and folded; the tab shown
  filled; three tabs centred in the row (their middle at the row's, to the pixel), ten scrolling
  from the row's start; the strip moving at rest (two pictures 0.7 s apart differ); mid-typing, the row higher
  around the caret; 300 ms into a send, the field's ring a third of the way across the composer.
- **Not seen:** the native window (the 44 px row and the window's buttons in it need a rebuild of
  the app); reduced motion; a failed run.
