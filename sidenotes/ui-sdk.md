# UI SDK: an exploration

Written 9 December 2026, at the user's word: "look into stuff like vercel's ui-sdk.dev, and think
about how they can be used in ompi harness interface's features; better yet, for ompi itself.
merely an exploration so this could be scrapped in the future."

Status: an idea, not agreed work. No `W` number, nothing started. It may be dropped.

## What it is

Read from its README on 9 December 2026 (<https://github.com/vercel-labs/ui>, docs at
<https://ui-sdk.dev/docs>); nothing was installed or run.

- A TypeScript library of UI behaviors from Vercel Labs, released 12 November 2026, in beta,
  Apache 2.0: "A library of behaviors for agents to build and drive the next generation of user
  interfaces."
- The behaviors (keyboard navigation, focus, selection, dismissal, popups, drag and drop, and the
  ARIA they need) are in `@ui-sdk/core`. A component is a primitive made of them
  (`definePrimitive`: state, an API, slots), rendered by an adapter's `createParts`. There are
  adapters for React, Vue (`@ui-sdk/vue`), Svelte, Solid, Web Components and Angular.
- It is written for agents to use: it ships a skill for the agent that writes the components, and
  its change notes speak of agent snapshots and tools, which is the "drive" in its line. What an
  agent can drive, and how, is **not checked**.

## Where it could matter

For ompi itself:

- ompi's components are Nuxt UI 4's, whose behaviors are Reka UI's. What ompi wrote by hand is
  where a behavior library would be weighed: the grid's selection and keys (`TableGrid.vue`), the
  image view's zoom and pan, the right-click menus, the fold of a turn's work.
- The cost to weigh against that: a second behavior layer beside Reka's, in beta.

For the features of ompi as a harness interface:

- **Creator Mode (W24).** A plugin made from ompi is meant to bring its own interface. A
  primitive that is the same in every framework, written by an agent with a skill made for it,
  is one way a plugin's interface could be described and drawn in ompi. W24's plan
  (`plans/W24-creator-mode.md`, D6) proposes a page in a frame instead; such a page could still
  use the library if it carries it.
- **omp driving an interface.** If "drive" means an agent can read and operate a UI SDK
  component through tools, that is a way for omp to operate interface a plugin, or ompi, shows.

## What to find out first

1. What "drive" is: the agent tools and snapshots, and whether they need a server.
2. Whether `@ui-sdk/vue` sits beside Nuxt UI and Reka without two of everything (focus traps,
   dismissal, popups), and what it adds to the app's size.
3. How stable the beta is: what changed between its releases.
4. Whether a primitive can be loaded at run time, from a plugin, which Creator Mode would need.
