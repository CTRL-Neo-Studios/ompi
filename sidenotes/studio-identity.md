# CTRL Neo's identity: an exploration

Written 25 December 2026, at the user's word: "I want a sort of unified guiding principle that
allows me to build interesting UI/UX the way I need it to, like how I've build ompi and its
composer and dithering."

Status: merged on 28 December 2026 into the studio's guidelines, section 06 of
`docs/ctrl-neo-visual-identity.md` in the `prism` repository. Those are what counts now. This note
stays for the ideas under "What could come first" and the doubts, which are still not agreed work.
Read from the code of ompi, the site (`prism`) and Vertex on 25 December.

## The principle

**Still grid, moving signal.** Something continuous (light, sound, progress, attention) drawn in
small, separate marks on a grid that doesn't move.

![One signal drawn as the site, ompi and Vertex would](studio-identity.png)

The same signal three times: as the site, as ompi and as Vertex would draw it. The products can
look as different as these and still be one family.

It suits the studio because it is what a computer does: it turns something smooth into countable
pieces. It isn't new either. It is what the three already share:

| Product | Signal | Marks | Where |
|---|---|---|---|
| Site | The pointer, a press | Lines and halftone dots | `MoirePlate.vue`, `ClosingSlab.vue`: "the pointer is a loupe" |
| ompi | Typing, omp at work, what is selected | Pixels on an ordered grid | The composer's field, the edge of a selected tab |
| Vertex | The music playing | A row of dots that grow into bars | Now Playing's `Line.vue`: "Dots at rest" |
| Wallpapers | Light | Characters and bits | Ascii Singularity, Bitlines, Ascii Matrix |

**Dithering is one way to do it, not the identity.** If the identity were "we use dithering", every
product would need the same texture, and it would age with the fashion. As a principle, each
product picks the mark that suits it.

## What never changes

1. **The grid stays still.** Light moves through it. Marks don't crawl, shimmer or drift.
2. **A mark says something:** selected, working, how much, or where an edge is. Only on a page
   whose job is to be looked at may it be the picture itself.
3. **Never over what people read or write.** Not on text, code, a document or an answer to give.
4. **Quiet at rest, alive when touched.** At most one thing moves when nobody does anything.
5. **One ink on a calm ground.** The accent draws the marks. Where people choose their own theme,
   the ink is theirs.
6. **One signature per product.** One place gets the hours. Everything else is plain and good.
7. **It works without the marks.** Turned off, or with reduced motion, nothing is unclear.

## What each product sets for itself

| | Site | ompi | Vertex |
|---|---|---|---|
| **Job** | Be remembered | Watch work happen | Disappear behind the writing |
| **Loudness** | High: marks can be the picture | Middle: around the work | Low: one line, and empty places |
| **Mark** | Lines, halftone | Ordered pixels | Dots |
| **Ground and ink** | Paper and crimson | The user's palette | The user's theme |
| **Type** | Serif display, Inter, mono captions | Geist | The user's fonts |
| **Corners** | Cut | Round | A little round, the user's setting |
| **Signature** | The plate at the top | The composer | The line that plays the music |

Loudness is the setting that answers "sometimes clean, sometimes flavour". It follows from the job:
the longer someone looks at a screen to work, the lower it goes.

**Work for clients** keeps the rules on restraint (3, 4, 6, 7) and leaves the marks out, unless they
ask for them. Their product should look like theirs.

## The card to fill in before designing

Nuxt UI gives components, not decisions. Every product so far made all of them again, one prompt at
a time. These answers go to the agent first, with the rules above:

```
Product and the one job of its main screen:
How long do people look at it, and what must never be disturbed:
Loudness (low, middle, high):
The signal, something that really changes here:
The mark that draws it:
Ground, ink, type, corners (or: the user's):
The signature, one place:
What stays plain:
```

If there is no honest answer for "the signal", the product gets no marks. That is allowed.

To judge a screen: Is it good with the marks off? Can you say what each mark means? Is there one
signature, not three? Would it still be known with the logo covered?

## What could come first

1. **Site:** it has halftone already, in the closing slab. Put covers and photographs through the
   same screen, and let the crimson of a card arrive through dots instead of a plain wipe.
2. **Vertex:** the selected tab and file get a dotted edge in the theme's own accent, and empty
   panels ("No chat here") one small drawing. Nothing in the editor.
3. **ompi:** nothing new. It is where the marks were worked out ([W64](../plans/W64-design-language-aesthetic-v2.md)).

**Something shared, later.** `app/utils/materials.ts` (136 lines, no dependencies) already makes
every pattern, and the masks are small SVG files. Copy them into the site first. Make a package
when a third product needs them, once it is clear what they really have in common. The licensed
micrographics pack isn't ours to pass on and stays out of it.

## Doubts

- **The site's frame is close to one reference.** The three joined cards, the diamonds between them,
  the dotted title rows and the cropped serif name are all in two pictures of one design in the
  site's `references/` (`147678a1…jpg`, `31-dispatch-grid-notched.webp`). What is the studio's own
  is how it moves: the moiré, the loupe, the ring through the print. Leaning on that would make it
  more ours.
- Three products are few to draw a rule from. It should be tried on the next one before it is
  called the studio's.
- Nothing here was tried in the site or in Vertex. Loudness there is a judgement from screenshots.
