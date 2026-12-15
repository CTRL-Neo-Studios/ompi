# Design Language-Aesthetic V2 for ompi

**W64 · Digitization.** Organic motion underneath, discrete marks on the surface. The conversation stays quiet and readable. Texture belongs to the interface around the work, not to the work itself.

The four layouts and the first Digitization treatments are the starting point. The wider applications below are design proposals, not a list of effects to run everywhere. See [What earns space](W12-focus.md), [palettes](W31-palettes.md) and [workspace refinements](workspace-refinements.md).

## 1. The four layouts

| Settings → Appearance → Layout | Character |
|---|---|
| Minimal | Plain surfaces, body typography, no decorative field. |
| Clean | The former Default. Soft glass, continuous light, small status graphics. |
| Digitization | The new default. The same readable surfaces, with ordered pixel edges, changes of density and short, stepped transitions. |
| Technical | The existing squared-off workspace, mono labels, log-style conversation and window-wide field. |

A saved Default becomes Clean. Keep the chosen day and night palettes, accent, editor preferences and motion settings. Layout is independent of colour. No new palette or effect switches are needed to choose the look.

Start with a common ordered edge for selection in tabs, the sidebar and model lists, a density-based thinking slider, a halftone context meter and a fine, stationary texture on the composer's glow. Compare against Clean at the same size, with the same palette and conversation.

## 2. What earns a pattern

- **Needs the user:** a question, approval, error or interruption remains legible at once. Never dissolve the request, the answer controls or Stop. A settled error has text and a steady mark, not perpetual static.
- **Live:** work already represented on the live line can change texture while it runs. Don't add another indicator, panel or animation to report the same event.
- **Reference:** selected items, meters and illustrations can hold a still pattern. Finished work settles. Don't keep a page moving just because it is open.

The interface should be recognizable at rest and more expressive in use. Keep the normal type, spacing, focus rings and hit targets. No pixel fonts, simulated CRT, permanent film grain or full-window effects over the transcript.

## 3. A vocabulary of marks

| Family | Meaning | Treatment and candidates |
|---|---|---|
| Bayer / ordered grids | Structure, selection, resolution | A small 4×4 threshold grid for precise controls; 8×8 for longer fades. Resolve a tab fill, selection edge, slider or popover surface. Keep the threshold map still as coverage changes. |
| Checkerboards and lines | Activity, direction | Checks for concurrent work; diagonal lines for a running command; scanlines resolving into a preview; lines converging during compaction. Use the gutter, not the code, for pending edits. |
| Error diffusion | Form and identity | Try Atkinson for strong silhouettes and negative space, Floyd–Steinberg or Sierra for more detail. Preprocess illustrations and deterministic project marks. Compare Burkes and Jarvis–Judice–Ninke only if the small-scale rendering needs it. |
| Blue noise | Atmosphere | A sparse, stable distribution at the edges of soft light, glass and shadows. No crawling noise when nothing is changing. |
| White noise / random | Disruption | A short, seeded breakup when cancelling, stopping or dismissing. Retry brings scattered marks back into order. Never generate fresh random pixels every frame. |
| Halftone | Magnitude | Change the size of marks rather than their count. Try context and usage meters, agent activity and resize handles. Keep a number or label for exact values. |

Choose one dominant treatment per surface. If removing it makes a state ambiguous, its ordinary label, shape or icon needs work first.

### Colour

Use the active palette. To move between two colours, replace a growing proportion of pixels of the first with pixels of the second instead of passing through a muddy intermediate hue. Try this on the composer lights, a settling status mark and a palette preview. Keep warning, error and success meanings intact. A project accent never substitutes for a warning. Check monochrome as well as day and night.

### Motion

Opening assembles, working travels, completing resolves, cancelling disperses. Try a short stepped entrance and a quicker exit. Move a highlight without moving the labels. Interrupt an unfinished transition immediately on new input; never queue animations behind rapid keyboard navigation. A surface may animate but its text and controls must be usable from the first frame. Reduced motion shows the settled frame.

## 4. Where to try it

### Model picker and thinking

Keep a compact, searchable popover, not a gallery of branded cards. Use a quiet current mark and aligned columns for model, provider and context. Keep provider filtering, favorites and recent choices close to search; preserve omp's ranking, roles and context warnings. Put raw identifiers, pricing and capabilities in a focused detail rather than repeating them on every row. Show only known data. Hover or arrow keys may preview, never switch. Click or Enter commits; Escape leaves model and draft alone.

Resolve the highlight from one edge, not across the letters. The thinking slider should read as a signal growing denser with effort. Keep a distinct head, the actual level name, the native keyboard control and only the levels the model supports. Fast remains a separate choice. When switching, transition the surface under the model name, not the name itself.

### Composer

Preserve the living field: blobs wander, merge and split. The caret attracts them, a selection distributes them along its length, and the pointer attracts them only while inside an unfocused composer. Keep the Gaussian core soft. Let the falloff cross an ordered grid and, experimentally, break up into a sparse blue-noise fringe. Anchor the grid to the composer so the light moves through it. Don't restore a permanent matrix behind the text. Dancing lights appear only while typing. An optional send wave or model change should use the existing field and settle back to the palette.

### Work, tools and panels

A queued action can be a sparse still grid, a running one directional lines, and a resolving one an ordered fill. End on the result, not a permanent success animation. Try local patterns for streaming, agent marks and the context meter. In a diff, mark a pending operation beside the affected lines; never filter code, selections or the diff itself. Preserve the working view when moving between peek, dock and stage.

### Navigation and empty space

Let the active tab and conversation share one selection language. Reveal search and menu surfaces as a unit, without staggering rows or delaying input. On Home or New session try a single small monochrome silhouette: a geometric solid, a landscape or the ompi mark. A project's generated mark should be stable across launches and subordinate to its name. Reserve more expressive illustrations for genuinely empty states such as no changes, no agents or no matches. They give way to content immediately.

## 5. Construction and evaluation

Start with shared static masks and existing controls. The useful distinctions are **pattern** (texture), **dissolve** (transition), **field** (spatial light), **signal** (activity), **meter** (value) and **illustration** (preprocessed image). These are roles, not six required components. Share an implementation when two surfaces need the same behavior.

- No new idle loops, per-control frame schedulers, live error diffusion or DOM screenshots. Reuse the compositor and field renderer. Don't read pixels back to apply a filter. Hidden views should do no animation work.
- Check scale at 1× and Retina density, including fractional zoom. Reject shimmer, moiré and patterns that resemble missing images. Test custom accents, high and low contrast, reduced motion, keyboard-only use, narrow layouts and all four presets.
- Compare Clean and Digitization on the same workload in native WebKit: idle foreground and background, fast typing, switching tabs, scrolling a long transcript, opening the picker and streaming. Check frame time, CPU and GPU separately. A fast browser preview isn't evidence of native cost.

## 6. Material playground

In development, open **Settings → Material playground**. All six samples use the same light. Try **Solid** for spacing, **Ramp** for colour transitions, **Glow** for the composer and **Sphere** for illustration. Select a pattern beside a sample's name to compare variants. Adjust scale, density and duration together, then choose **Replay** for one synchronized reveal. Reduced motion keeps the finished frame.

**Current** follows the active palette and accent. Choose a built-in or saved palette and swap **Ink** and **Paper** to compare colour pairs without changing Appearance. **Reset** restores the starting comparison. Nothing is saved or applied to the workspace.

Try treatments first on the picker and slider, then the field, live work, navigation and finally illustration. Keep only those that improve recognition or character without competing with the conversation.
