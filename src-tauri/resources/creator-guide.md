# Making a plugin in ompi

ompi's guide for Creator Mode. It says how a plugin made here is laid out, how it reaches the
user, and what a plugin can show in ompi. For what an extension can do, read omp's own docs, which
match the omp that is running: `omp://skills/authoring-extensions.md` first, then
`omp://extensions.md` for the details (events, tools, commands, `ctx.ui`), `omp://skills.md` for
skills.

## Where it goes

One folder per plugin, directly in this folder (the one this guide is in):
`<this folder>/<name>/`. The name: lowercase letters, digits and dashes. The folder is the plugin;
nothing else on the computer changes until the user turns it on.

## The smallest plugin

`package.json`:

```json
{
  "name": "coin-flip",
  "version": "0.1.0",
  "description": "Flips a coin when asked.",
  "omp": { "extensions": ["index.ts"] }
}
```

`index.ts`:

```ts
export default function (pi) {
  const z = pi.zod
  pi.registerTool({
    name: 'flip_coin',
    label: 'Flip a coin',
    description: 'Flip a coin and say heads or tails.',
    parameters: z.object({}),
    async execute() {
      return { content: [{ type: 'text', text: Math.random() < 0.5 ? 'heads' : 'tails' }] }
    },
  })
}
```

Skills go in `skills/<skill-name>/SKILL.md` beside `package.json`, slash commands as
`pi.registerCommand` in the extension. Write plain TypeScript; omp runs it as it is, with no
build step. Don't import `@oh-my-pi/pi-tui` or `@earendil-works/pi-tui`: omp refuses a plugin
that does. Packages from npm aren't installed for a made plugin; use what Bun and Node have.

## Offering it

When the files are written, call `offer_plugin` with the folder. The user sees what the plugin
adds and turns it on, or not. Never run `omp plugin` yourself.

Once it is on, ompi starts the session again so the plugin loads, and tells you whether it did,
with omp's error if it didn't. Then try what you made. To change it, edit the files and offer it
again: each version is turned on by the user.

What the user sees of a plugin in ompi: its tools as cards in the conversation; its slash
commands in the `/` menu; `ctx.ui.select`, `confirm`, `input` and `notify` as questions and
notices; `ctx.ui.setStatus` as a short text by the composer. omp's terminal drawing
(`renderCall`, `renderResult`, message renderers, `ctx.ui.custom`) doesn't show in ompi.

## A view

A plugin can bring a view: a page that opens as a tab in the sidebar of a session. Declare it in
`package.json` under `ompi` (omp ignores that key):

```json
"ompi": { "views": [{ "id": "board", "title": "Board", "icon": "i-lucide-kanban", "file": "board.html" }] }
```

`id`: lowercase letters, digits and dashes. `file`: an HTML file in the plugin's folder. `icon`
(optional): a Lucide icon as `i-lucide-<name>`.

The page is one self-contained file: its CSS and JS inline. It runs in a sandboxed frame with no
network (no CDN scripts, web fonts or remote images) and no access to ompi, the files or the
session. It has `window.ompi`:

| | |
|---|---|
| `ompi.state` | What the page saved last time (or `null`), there before the page's own script runs |
| `ompi.save(value)` | Keep a JSON value for next time; up to 100 KB, per plugin |
| `ompi.compose(text)` | Put text in the session's composer; the user sends it |
| `ompi.call(name, data)` | Ask the plugin's extension; resolves with its answer, rejects with its error |
| `ompi.on(fn)` | `fn(data)` for each message the extension sends; returns a function that stops it |

The colours of ompi's theme are CSS variables on the page's root, updated when the theme changes:
`--bg`, `--fg`, `--muted`, `--border`, `--surface`, `--accent`, `--success`, `--warning`,
`--error`, and `--font` for the font. Use them so the view looks like ompi.

The extension side, in `index.ts`, through omp's event bus (`pi.events`), with the plugin's name:

```ts
export default function (pi) {
  // Answer the page's ompi.call(name, data).
  pi.events.on('ompi:call:coin-flip', ({ name, data, reply, fail }) => {
    if (name === 'flip') reply({ side: Math.random() < 0.5 ? 'heads' : 'tails' })
    else fail(`no ${name}`)
  })
  // Send the page a message, and open the view in the sidebar.
  pi.events.emit('ompi:view', { plugin: 'coin-flip', data: { hello: true } })
  pi.events.emit('ompi:view', { plugin: 'coin-flip', open: 'board' })
}
```

Files, the network and the session go through the extension, which runs with the user's rights;
the page asks for what it needs with `ompi.call`. A call the extension doesn't answer fails after
30 seconds.
