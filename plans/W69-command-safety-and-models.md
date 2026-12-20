# W69 — Command safety and the model picker — plan

Written 19 December 2026. Status: built.
From the [W68 parity pass](../sidenotes/missing-features.md#24-omp-parity-pass) and the user's
report that GPT-6.3 Astra shows 272k. Keep the [W64 picker](W64-design-language-aesthetic-v2.md#model-picker-and-thinking).

## 1. What changes

- A command meant to change a setting or open a private prompt must not become a model turn.
- I can see the context omp actually allows and opt into a larger window without editing YAML.
- When I open the model picker, the models I starred are first. I don't have to filter for them.

These are independent changes. No new permanent header or live-line items. The picker and
settings are **reference**. A refused send or failed change **needs the user**: explain it by
the intact draft or the control that failed. Pending changes show only on that control.

## 2. Command safety

[Composer](../app/components/session/Composer.vue) already protects Collab before it sends to an
agent, queues or schedules. [The slash router](../app/utils/omp/slash.ts) runs later, on the raw
text, and normally passes attachments through. The palette can call `prompt` directly. Fix the
decision before dispatch, not by adding two names to the terminal-only list.

| Input | Agreed result |
|---|---|
| `/secrets`, including `add`, `list`, `rm` and arguments | Always keep local, like Collab, even if a plugin claims the name or alias. “Secrets aren't entered here. Use omp's protected input in the terminal.” Keep the draft; offer Clear draft. Never echo the argument. Saved `@s:` references still work. |
| `/precise` | If the running omp doesn't advertise it, explain that Precise requires the terminal. Don't start a turn. Respect an actual advertised command when available. |
| `/reload-plugins` | If no longer advertised, explain the replacement and offer **Reload and keep cache** only if omp advertises `reload keep`. Never run a different reload silently. |
| `/plan on`, `/plan off` | Set the requested state once, or do nothing if already there. No task, toggle, history entry or provider request. Use ompi's existing `setPlanning` so the tool restrictions track the mode. |
| `/plan`, `/plan <task>` | Keep the toggle and enter-then-send behavior. Only the entire argument `on` or `off` is a switch. `off by one` is a task. Don't submit it if entering Plan failed. |

- Reuse W67's expanded-draft check. Match the command token, including omp's whitespace and
  colon separators. Protect mixed-case private commands, wrapped pastes, picture markers and
  forwarded input (`/queue`, `/plan`, `/btw`, `?`). Check before saving a paste as a file,
  calling a side question, steering, Follow up, Send later or messaging a subagent. A local
  control that cannot run in that destination, has attachments it would lose, or is unavailable
  while busy stays unsent. Never strip a prefix and send the rest by accident.
- Keep the command menu, palette and typed route consistent. Exclude private collisions from
  suggestions. Preserve Collab's invite checks and internal bridge traffic. Don't block normal
  prose, paths, `/secrets-example`, `/skill:name`, genuine custom commands or unknown slash text.
  This is not general secret detection, a new credential store or a Precise implementation.
- Refusal keeps text, files, images and folded pastes. Don't copy sensitive arguments into an
  error, log, analytics, durable history, session file or scheduled entry. Clear only after a
  successful action or an explicit discard. Check the target session again after an async step.

## 3. Why Astra says 272k

omp 19.8.4 has a real **Extended context** setting, off by default. Its
[Codex catalog](https://github.com/can1357/oh-my-pi/blob/v19.8.4/packages/catalog/src/compat/rules/providers/openai-codex.kdl#L206-L218)
sets a larger input window for `openai-codex/gpt-6.3-astra`. The reported number isn't an ompi
constant. Provider routes differ; the actual account, project settings and overrides weren't
probed for this plan.

| Codex Astra budget | Tokens |
|---|---:|
| Standard input | 272,000 |
| Extended input in the catalog | 922,000 |
| Output allowance | 128,000 |
| Total at the extended tier | 1,050,000 |

**The advertised million includes output.** Show the usable input window in the row and meter.
Only show a total or an alternative tier when omp supplies reliable figures. A larger window
can cost more. [Compaction](https://github.com/can1357/oh-my-pi/blob/v19.8.4/docs/settings.md#L905-L980)
can still happen earlier; changing when omp summarizes is not the same as changing capacity.

### 3.1 One setting, two ways in

- Promote omp's existing `extendedContext` key into **Settings › omp settings › Context** beside
  Compact automatically. Add **Extended context…** to the model popover, opening the same
  setting with the active provider, model and effective limit. Keep it separate from the
  “This session only” Fast and thinking controls. No new ompi preference.
- Label the scope **omp default · all supported models**, including other clients using that
  configuration. Before enabling, say larger requests may cost more. Turning it off restores
  standard policy, not a guaranteed limit. Do not change provider, model, effort, budget,
  compaction thresholds or credentials. Don't silently start a new session or compact one.
- Use the existing config read/write/reset path. After a change, re-read the setting and
  `get_state.extendedContextEnabled`, active model, `contextUsage`, available models, ranked
  warnings and Session › Context. Invalidate the shared offline catalog. Apply late responses
  only to the session and model they describe. Don't claim success from the boolean alone.
- Distinguish **saved default** from **effective here**. If this session hasn't picked up the
  change, say so; offer a refresh, not an automatic restart. If the window is unchanged, name a
  known override or explain that this route hasn't reported a larger window. If shrinking below
  current usage, warn before saving. A failed write leaves the last known state and a retry.
- [Model overrides](https://github.com/can1357/oh-my-pi/blob/v19.8.4/docs/models.md#L117-L127)
  can pin a window. `compaction.modelThresholds` can opt one model into a larger tier but also
  changes compaction. Don't use it as a hidden per-model switch, rewrite `models.yml`, or let
  a free-form number promise capacity the server won't accept.

## 4. Favorited first

In the normal model selector and the offline resume picker, use two groups in the existing
searchable list. The headings are **Favorited** then **All**. All contains only the remaining
models. The headings scroll with the list; pinning means order, not a fixed block covering rows.

- Reuse `ompi:model-favourites` and its order (newest star first). No migration. Identify a
  model by provider and ID, never its label. Keep unavailable stars saved but out of the list.
  No stars: the usual list with no empty heading. All starred: omit the empty All section.
- [useModelList](../app/composables/useModelList.ts) loads a ranked first page of 100 and a
  separate catalog. Resolve stars against the full available index, including ones beyond the
  page. Preserve omp's order for the rest, merge roles and warnings, and count each model once.
  Don't delay the first page for the catalog or move keyboard focus to another model on arrival.
- Search and provider filters apply to both groups. Preserve server-ranked matches; don't
  inject unrelated stars. Leave `@` quick-role results distinct even when roles share a model.
  Recent stays chronological and the star-only filter still isolates favorites.
- Clicking or keyboard-activating the star moves the row without selecting it or closing the
  picker. Retain highlight by identity, search text, scroll access and the draft. Headings aren't
  focus stops. Enter chooses the highlighted model once; Escape changes nothing. Keep the
  current mark, prices, role chips and over-context warning. Settings' role/default menus keep
  their special default and unknown choices; they aren't the session model selector.

## 5. Decisions (agreed as proposed)

| # | Agreed | Why |
|---|---|---|
| W69.D1 | Reserve private commands even against an extension; check capability for other retired or terminal commands | No accidental private prompt; no blanket ban on custom slash names |
| W69.D2 | Expose omp's own extended-context default, clearly scoped, with an entry from the picker | Real budget change without inventing limits or silently changing compaction |
| W69.D3 | Favorited first, no duplicates, saved order, normal ranking below | Stars are useful immediately without losing Recent or search |

## 6. Phases and acceptance

| Phase | Work | Evidence required before calling it built |
|---|---|---|
| W69.1 | Command safety first. Cover `slash.ts`, the Collab guard, composer, `useActions.ts` and `SessionTab.vue`. | Extend `slash.test.ts` and `collab.test.ts`; exercise both editors, menu and palette with synthetic markers, separators, collisions, forwarding, attachments and failed actions. Observe zero outbound prompts, scheduled entries and paste writes for blocked drafts. Check Plan from both states and a real task. |
| W69.2 | Probe context in an isolated omp profile before UI work. Compare off → on → off for Codex Astra, a fixed-window model and an override. | Record saved and effective values, model rows, compaction point and live propagation in two open sessions and a reopened one. Use local metadata, no million-token prompt or real account changes. Check the installed route rather than assuming the catalog figure. |
| W69.3 | Context control, scope, read-back and refreshed limits. | Check unsupported versions, overrides, a failed save, switching models during refresh and shrinking below use. Verify picker, meter and overview agree in the app. |
| W69.4 | Group existing picker rows, including resume. | Extend `model-picker.test.ts`; check zero, some and all starred, unavailable stars, duplicate names across providers, beyond page one, late results, query, provider, Recent and quick roles. Exercise keyboard, pointer, reopen and narrow widths in the app. |

### 6.1 Installed omp 19.8.4 · isolated context probe

Two open offline sessions shared a disposable profile. One used Codex Astra, the other a
fixed-window test model. A fresh Astra session opened at each step. Repeated with a
`contextWindow` override for Astra. No provider request or change to the user's profile.

| Route | Off: input / compact at | On: input / compact at | Off again: input / compact at |
|---|---:|---:|---:|
| Codex Astra | 272,000 / 231,200 | 922,000 / 690,000 | 272,000 / 231,200 |
| Fixed | 64,000 / 47,616 | 64,000 / 47,616 | 64,000 / 47,616 |
| Astra with override | 140,000 / 119,000 | 140,000 / 119,000 | 140,000 / 119,000 |

`omp config get` and newly opened sessions reflected each write immediately. Both running
sessions still reported the previous policy on early reads; within a second in the timed
probe, `extendedContextEnabled`, active model, `contextUsage`, the available models and the
bridge breakdown agreed. The ranked picker supplies warnings, not an alternate capacity.
Compact at is the reported window less the automatic compaction buffer, not a forced turn.
