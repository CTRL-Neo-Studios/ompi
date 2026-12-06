# Release notes

A document artifact for the `artifact-open` workload: headings, lists, a table and code, at about
the size a model writes one.

## What changed

- The transcript keeps settled groups equal between frames, so a delta only touches the live turn.
- Opening a session shows its newest page while omp starts.
- The palette opens in half the time.
- Sidebar rows mount their menus on hover.

## Numbers

| Workload | Before | After |
| --- | ---: | ---: |
| open@t200 | 412 ms | 188 ms |
| prose-200@t200 | 41 fps | 60 fps |
| type@t200 | 31 ms p95 | 9 ms p95 |
| palette | 77 ms | 36 ms |

## How the reducer changed

```ts
export function flush(queue: Frame[], core: SessionCore): SessionCore {
  let next = core
  for (const f of queue) next = apply(next, f) ?? next
  return next === core ? core : { ...next, version: core.version + 1 }
}
```

Each frame now copies only the message, part and tool call it changes. Everything else keeps its
identity, and with it its rendering.

## Known limits

1. A page that loops freezes the app until it stops.
2. A page that eats memory gets the view reloaded.
3. Versions follow time, not the conversation tree.

## Next

- Ask for a change from the stage.
- Send a page's errors to omp.
- Keys for the stage.
