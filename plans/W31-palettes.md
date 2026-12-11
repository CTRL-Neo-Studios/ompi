# W31 — Palettes apart from layouts — plan

Written 11 December 2026. Status: planned, not started. D1–D4 agreed by the user on 11 December
("single flavour, accent as override, global"); D5–D11 are the defaults proposed with them.
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space".
Asked for by the user: "I've always wanted to decouple color palettes and appearance presets.
I like the catppuccino color palette. But I also like the Technical layout appearance. But I
can't do something like Technical (Catppuccino <Variant>) for each variant because that's
extremely redundant", with palettes users make themselves, and "a color palette for day, one
for night".

## 1. What it is for

How ompi looks is one choice today that holds two things: what is drawn, and in which colours.
W31 makes them two choices, so any colours go with any layout, and adds a third: which colours
by day and which by night.

## 2. What there is

### 2.1 The three settings today

| Setting | Values | How it is applied (`useSettings.ts`) |
|---|---|---|
| Preset | Minimal, Default, Technical | `data-preset` on `<html>`; the stylesheet and 12 components key off it |
| Theme | System, Light, Dark | Nuxt's colour mode: the class `light` or `dark` on `<html>` |
| Accent | Black and white, or one of 11 Tailwind palettes | Nuxt UI's `primary` colour, and `data-accent` |

They are stored in `settings.json` under `appearance`, and cached in `localStorage` so the
window opens in its colours.

### 2.2 Where the colours are

- **25 variables carry nearly all of it** (`main.css:35-98`): the ground, the panel and its three
  fills, six text shades, four borders, `--ui-primary`, success, error, warning, and the approval
  card's two (`--ask`, `--ask-line`). One set under `:root, .light`, one under `.dark`.
- **The fills and borders are black or white at a low alpha** (`#00000008`, `#ffffff14`): they
  assume a neutral grey palette.
- **A preset also sets colours.** Default goes deeper in the dark (ground, panel, border:
  `main.css:100-104`). Technical sets its own ground, and in the dark its own panel, four text
  shades, success and error, with three of its own: `--glass`, `--edge`, `--shine`
  (`main.css:108-126`). This is the coupling.
- **Outside the variables:** three shadows in Technical's rules (`#00000030`); the composer's
  top highlight in Default (`Composer.vue:507,509`); the thinking slider's four gradients
  (`ThinkingSlider.vue:17-20`); the chequered ground under an image (`ImageView.vue:197`); the
  colours of a document exported as a page (`document-html.ts:22`), which are the page's own.

### 2.3 Who else reads colours

| Reader | What it reads | Where |
|---|---|---|
| Code highlighting | Two fixed Shiki themes, `material-theme-lighter` and `material-theme-palenight`, `@comark/plugin-shiki`'s defaults | `workers/shiki.ts` |
| Drawings and charts (svg, mermaid, table charts) | Nine of the variables, and six series colours from Tailwind's palette variables (`--color-blue-500` …) | `useSvgPalette.ts`, `OmpChart.vue`, `useDrawing.ts` |
| A plugin's view | Nine variables under its own names (`--bg`, `--fg`, `--accent` …) and `light` or `dark` | `PluginViewStage.vue` `theme()` |
| The dot field | `--ui-primary`, and whether the page is dark | `useField.ts` |
| Nuxt UI | Its semantic colours, each from a Tailwind palette's shades, with Tailwind's own values as the fallback | `@nuxt/ui` `plugins/colors.js` |
| An accent | The 500 shade in the light, the 400 in the dark, of a Tailwind palette | `main.css:134-139` |

Found while fixing the accent picker (11 December): the stylesheet keeps only the Tailwind
palette variables its own rules use, because the document editor's stylesheet imports Tailwind
a second time and undoes `theme(static)`. The six series colours exist only because rules happen
to use them.

## 3. Design

| What | Level | Where |
|---|---|---|
| Layout, the palettes for day and night, and which is in use | Reference | Settings › Appearance |
| Making and changing a palette | Reference, asked for | Settings › Appearance › Palettes |

Nothing shows in the conversation or by the composer.

### 3.1 Three choices

- **Layout** (today's Preset): Minimal, Default, Technical. What is drawn: decoration, glass,
  mono labels, the dot field, corners. A layout owns no colour.
- **Palette:** one set of colours, a single flavour, light or dark. One is chosen for the day
  and one for the night.
- **Day or night:** System, Day, Night, in place of System, Light, Dark. System follows the
  computer.

The choice is one for the whole app: a layout doesn't remember a palette of its own.

### 3.2 A palette

A name, whether it is dark, and nine colours:

| Colour | Becomes |
|---|---|
| Ground | The window behind the panel |
| Panel | The panel, dialogs, menus |
| Text | Text, and with the panel the other text shades |
| Muted text | Labels, file names, tool rows |
| Border | The border, and its fainter and stronger kinds |
| Accent | What marks status, the current item, slider heads |
| Success, Warning, Error | Their marks; warning also tints the approval card |

Optional: the code theme it goes with (a Shiki theme's name), and six series colours for charts.

Everything else is worked out from the nine, in the stylesheet (`color-mix`): the hover and
active fills are the text colour at today's alphas instead of black or white, the highlighted,
toned and dimmed text are mixes of text and panel, the approval card is warning mixed into the
panel, the inverted pair is text and panel swapped. Technical's glass, edge and shine are made
from the panel and the text the same way: they are how that layout uses a palette, not colours
of its own.

Whether a palette is dark sets the `dark` class, so Nuxt UI, the drawings and plugin views go on
reading light or dark as they do.

### 3.3 Built in

- **What the presets hold today, as palettes**, so nothing is lost: Light; Dark (Minimal's
  dark); Deeper dark (Default's); Technical light; Technical dark.
- **Catppuccin's four:** Latte (light), Frappé, Macchiato, Mocha (dark), with their own code
  themes, which Shiki already carries.

A built-in palette can't be changed or deleted; it can be duplicated.

### 3.4 The accent

A palette has its accent. The Accent row keeps its swatches, with "The palette's own" first and
chosen by default; picking another overrides the palette's, for every palette, until put back.

### 3.5 Making one

Settings › Appearance › Palettes lists them as tiles: the name, and its nine colours as a strip.

- **Duplicate** any palette; **New** starts from the one in use.
- **Edit** a palette of one's own: its name, light or dark, and nine colour fields (the system's
  colour picker, or a typed value). The app shows the change as it is made when that palette is
  the one in use.
- A note says when muted text is too faint on the panel or the ground to read (under 4.5:1), and
  when text is; it doesn't stop a save.
- **Export** writes a palette as a small file; **Import** reads one, and takes several at once.
- **Delete** a palette of one's own; if it was in use, the built-in Light or Dark takes its place.
- Each tile has these on a right-click menu too (W29.D9).

### 3.6 What follows the palette

- **Code** is highlighted in the day palette's code theme and the night palette's, the two
  Shiki is given; a palette without one gets today's pair by whether it is dark.
- **Drawings and charts** read the variables as today, and the series colours from the palette,
  or six fixed ones of ompi's own, no longer from variables the stylesheet may drop.
- **Plugin views and the dot field** read the same variables under the same names: nothing
  changes for a plugin already made.
- **Nuxt UI's `primary`** is given the accent's shades; for a colour that isn't a Tailwind
  palette they are worked out from it.

### 3.7 What is stored

`appearance` becomes `{ layout, mode, day, night, accent }`, with `accent` possibly "the
palette's own"; palettes of one's own are kept beside it. On first read of the old form, each
combination becomes the palettes that look the same: Default with Dark becomes night "Deeper
dark", Technical becomes "Technical light" and "Technical dark", a chosen accent stays as the
override. Nobody's window changes colour by updating.

## 4. Decisions

Agreed 11 December 2026:

| # | Question | Decided |
|---|---|---|
| W31.D1 | What a palette is | One flavour, light or dark; two are chosen, for day and for night. Not a light and dark pair |
| W31.D2 | The accent | Part of the palette, with the picker as an override |
| W31.D3 | One choice or one per layout | One for the app |
| W31.D4 | Whether a layout holds palettes | It holds none; what the presets hold today become built-in palettes |

Proposed with them; taken unless changed:

| # | Question | Proposed |
|---|---|---|
| W31.D5 | How much a palette asks for | Nine colours, the rest worked out. The other way: all 25 variables, which fits any theme exactly and makes one's own a long form |
| W31.D6 | The setting's name | "Layout" in place of "Preset" |
| W31.D7 | Which palettes ship | The five from today's presets, and Catppuccin's four. More come by import |
| W31.D8 | Code highlighting | The palette names its Shiki theme; without one, today's pair |
| W31.D9 | A palette that reads badly | A note, never a refusal |
| W31.D10 | A palette's file | JSON: name, dark, the nine colours, and the optional two. The other way: reading other apps' theme files, which each need their own reader |
| W31.D11 | Where one's own are kept | `palettes.json` in the app's data folder, beside `settings.json` |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W31.0 | Look first, nothing built: pictures of the three layouts by day and by night as they are; each colour of §2.2 that is outside the variables, and whether it belongs to a layout or a palette; whether the derived fills match today's on the built-in palettes; how Shiki is given other themes, and what changing them costs a long conversation | §6: the pictures; the list; D5 confirmed or changed |
| W31.1 | Apart, with nothing to see: the palette's form and the five built-ins; the variables worked out from nine; layouts with no colour of their own; the stored form and its reading of the old one | The pictures of W31.0 again, the same; tests of the old form's reading, every combination |
| W31.2 | Day and night: Layout, Day or night, the two palette pickers, the accent's "The palette's own"; Catppuccin's four; code following the palette | In the window: Technical with Latte by day and Mocha by night, following the computer; code in their themes |
| W31.3 | Making one (§3.5): the tiles, duplicate, edit with the app following, the note, export, import, delete, the menus | Tests of a file read and written, a bad file refused in words; in the window, a palette made and used |
| W31.4 | The other readers (§3.6) on a palette that isn't grey: drawings, charts, a plugin's view, the dot field, Nuxt UI's own parts; README; the backlog | Pictures on Mocha and Latte in each layout |

Each phase ends with typecheck, eslint and `bun test ./app ./test`.

**Not in W31:** a palette per project or per layout; following omp's terminal theme; reading
other apps' theme files; sharing palettes through plugins or a catalog; fonts; changing what a
layout draws; the colours of an exported document.

## 6. Findings

None yet.
