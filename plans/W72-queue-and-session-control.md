# W72 — Queue and session control — plan

Status: built, with the [recovery limit below](#8-findings-and-limits). From the [W68 parity pass](../sidenotes/missing-features.md#24-omp-parity-pass).
Extends [W42's composer](W42-composer.md#35-queued-messages), [W50's sessions](W50-sessions.md)
and [W69's command safety](W69-command-safety-and-models.md#2-command-safety).

## 1. What changes

I queued two follow-ups, then realized one changes what omp should be doing **now**. I can move
that one forward without typing it again. If I stop, I get my pending messages back without
losing what I'm typing. I can also correct the plan, save a brief for another session, or fix a
connection without starting over. Opening yesterday's interrupted session never restarts work.

| Level | Where |
|---|---|
| Needs the user | Recovered input, incomplete recovery, failed actions, conflicting edits and ownership problems in the affected conversation or at the action that failed. Confirm destructive changes there. |
| Live | Existing queue chips and work line only while there is work. Pending actions disable their own controls. No second queue, toolbar or permanent status badge. |
| Reference | Queue actions on the message, editing in Session › To-do, session actions in Session › Context, recovery on the saved session and its last turn. |

## 2. Queue and Stop

Keep Enter to steer and Ctrl/⌘+Enter for a follow-up. Keep Edit, Remove and Copy. Use the same
actions from the buttons, keyboard-accessible menu and right-click menu. Only the main session's
user queue is in scope, not subagent mail, scheduled sends, approvals or a shell command.

| Action | Result |
|---|---|
| **Steer now** on a follow-up | Move that message, with its attachments, to steering. The current tool may finish first. If the turn just ended, this can start a turn. Don't offer it on a steer. |
| **Stop** or Escape during a model turn | Interrupt and take back pending input. No extra click, no automatic resend. Pause ompi's loop as today. Show the effect on Stop when messages are waiting. |
| **Stop and use queued messages** beside Stop, only with waiting input | Interrupt and let omp carry on with that input. Tell the user this continues work and can use the model. Don't pause the loop as though the user had asked to stop altogether. |
| **Edit** / **Remove** | Take back one message for editing / withdraw it. Don't put a delivered message back into the composer. |

### 2.1 One source of truth

- [Composer](../app/components/session/Composer.vue) currently keys chips by queue + text;
  [useSession](../app/composables/useSession.ts) reads only images from the removal reply.
  Use `queue_update` snapshots in the [session reducer](../app/utils/omp/session-state.ts),
  seeded and reconciled with `get_state.queuedMessages`. Don't let an older refresh resurrect
  chips. `queuedMessageCount` includes things the user can't act on.
- Give equal rows separate render keys. omp matches the **first** matching text per queue, not
  a row ID. Offer changes on the first identical row only; explain why on the others. Pass the
  original chip text, not a rendered label. Serialize mutations and recheck the snapshot after
  each. Never retry a mutation automatically, including after a timeout.
- Use `promote_queued_message` and `remove_queued_message`. Require `promoted: true` or
  `removed: true`. False means no longer pending: refresh, explain, don't send or restore a
  copy. A live steer may still be visible after it has left the removable queue.
- Use `abort_and_restore_queue` for user Stop, including the race where the last chip vanished;
  `abort_and_deliver_queue` for the explicit alternative. `aborted: false` is a no-op, not a
  reason to send Continue. Don't approximate either by looping over Remove or calling `resume`.
  Keep request dismissal ahead of Escape and shell, compaction, retry and internal aborts distinct.
- Preserve a submission until admitted: Stop can cancel input still being prepared, which isn't
  in the returned queue. Reconcile the submission and its outcome once. Don't let a late reply
  change the newly selected tab, branch, provider or composer destination.

### 2.2 Recovered messages aren't queued

Return a single message to an empty composer. Otherwise show **Taken back · N** by the composer:
expand to see separate drafts in original order within Steering and Follow-ups. **Edit** into
an empty composer, **Append** explicitly to existing text, or **Discard**. Never join several
messages automatically, overwrite the current draft or send on recovery. Keep pictures with
their message, remap picture markers on append, and leave existing files and folded pastes alone.
Resending goes through ordinary W69 checks. Preserve unsent items across tab switches and guard
close/eviction like other unsaved drafts; don't add a second on-disk prompt history.

Warn immediately for `imagesDropped` or `truncated`; say what wasn't returned and retain what
was. Don't infer missing attachments or reconstruct messages from stale chips. An uncertain RPC
outcome needs a refresh and a warning, not an assertion that nothing was lost. On older omp,
keep ordinary Stop reachable, label its queue behavior explicitly (plain abort can start another
turn), and don't offer unsupported recovery or promotion. No silent fallback after failure.

## 3. Session › To-do

**Edit list** opens a draft in the existing [To-do section](../app/components/session/side/OverviewPanel.vue).
Offer **Add a to-do list** from Session when empty, including before the first prompt. An
all-abandoned list must still be reachable. Add, rename, remove and reorder tasks and phases;
change Pending, In progress, Completed or Abandoned. Save once or Cancel. Confirm saving an
empty list. Don't change the historical `todo` tool rows or start a turn.

- `set_todos` replaces the **entire current branch's list**. No stable IDs. Bind the draft to
  the session, branch and original snapshot. Let the user draft while omp works; save only at
  an idle, stable point. Re-read before Save and serialize with sends and branch changes.
- If the branch moved, don't write. If the list changed, show the latest list beside the draft;
  offer **Reload list** or **Review my edits**. Keep the draft for manual reconciliation.
  Never merge by task text or list index. No blind last-writer-wins retry.
- Only phase name and task content/status round-trip. Check raw data before the tolerant
  [display parser](../app/utils/omp/todos.ts) can discard unknowns. Warn before losing notes or
  details and require explicit consent; don't save an unrepresentable status or malformed list.
- Use the returned `todoPhases`, then reconcile with live state and the existing work line.
  There is no documented atomic compare-and-set: block known competing writes, re-read after
  saving and surface divergence. Don't promise an undetectable concurrent edit can be recovered.

## 4. Session › Context

Keep these actions available even when the provider hasn't supplied a context meter. Names and
confirmation text must distinguish them from Compact, New session and Delete.

| Action | Effect |
|---|---|
| **Save handoff** | `handoff` with `local: true`, no custom instructions. Save the active branch as it stands, even mid-turn. Show the returned path with Open and Reveal; `null` means no recorded task. No model, upload, new session or automatic insertion into another conversation. |
| **Reconnect to provider** | While idle, reset provider stream state using the advertised built-in `/fresh`. Keep transcript, draft, queue and model. This is not signing in, restarting omp or testing the network. Report the actual outcome, not just command admission. |
| **Clear context…** | Call `clear_context` only after confirmation. Start a new context in the same session, preserving its ID, title, model, settings, file and unsent draft. This is **not erasure**: earlier messages remain on disk and can appear in exports. |

- Before Clear, show pending input and warn that omp drops it and cancels its own async work.
  Offer to take messages back first. Wait for an active response, shell/eval, compaction or
  pending submission to finish; don't abort them as a side effect. Pause automatic continuation
  and account for scheduled input separately. If the affected state changed, ask again. Cancel
  is the safe default. Never clear as a fallback for a failed reconnect.
- On success, honor omp's persisted reset boundary in the live conversation, partial loads,
  branch switches and reopen. Keep earlier history available on request, clearly outside the
  active context. Refresh queue, work, prompts, to-dos and meter from omp. `droppedCount` counts
  in-memory messages, **not** lost queue entries. On `session_busy`, keep the view intact.
- Route bare `/clear` through the same confirmation. Use a verified built-in command path for
  `/fresh`, never an unadvertised prompt or a same-named plugin. Keep the local handoff action
  distinct from a model-written handoff. Preserve existing `/resume` navigation. Apply W69's
  restrictions across the palette, typed commands and forwarded input.

## 5. Open history versus resume work

- **Open** remains the default everywhere, including search, startup, tab restoration and after
  a crash. It shows the selected version's history; no prompt, tool replay or subagent restart.
  Reuse the open tab if ompi already owns it. Don't confuse [the host's `--resume <file>`](../src-tauri/src/host.rs)
  with running work. Never substitute a new blank file for a missing recovery target.
- Before opening a second writer, check the actual session ID, not just its path or title.
  Use `get_session_lease` from a running process or `omp session lease --json -- <id>` without
  launching a writer. A held lease includes the querying process. Distinguish **Open here**,
  **In use elsewhere**, **Couldn't check** and free. Offer **Go to tab** or **Check again**;
  allow read-only history from the saved file when blocked. Don't steal locks or poll all files.
  A probe isn't a reservation: handle an ownership failure at launch too.
- On W50's **Cut off** or **No reply** row offer **Resume interrupted work…**. Open the exact
  version, explain which turn and model would run and that prior tools may already have changed
  files. Require a separate affirmative action. Recheck ownership, latest entry, model, idle
  state and queue just before acting. No automatic provider substitution or retries. Keep
  **Continue** on user-stopped turns and **Retry** on failures, not crash recovery labels.
- **Continue main turn** uses the existing RPC `resume` only when appropriate. It can rerun an
  unanswered prompt or take queued input instead, so never issue it against a busy or changed
  session. It does **not** restore the interrupted subagent tree. Don't offer it as equivalent
  to repairing an unfinished tool batch.
- **Restore interrupted work** means omp's own recovery of eligible tool calls and subagents.
  In 19.8.4 the `restoreSession` callback is wired to interactive startup, not `rpc-ui`.
  Probe the supported launch paths first. If only the terminal supports it, offer a clearly
  labeled **Restore in omp terminal…** handoff for the exact saved session, with confirmation,
  safe argument passing and exclusive ownership. Release ompi's writer before transfer; on
  failure keep history and drafts accessible. Don't open the file for writing again until free.
  If no safe targeted path exists, explain the limitation; don't guess a command, assume the
  newest session, fabricate tool results or silently downgrade to `resume`.

## 6. Decisions (agreed as proposed)

| ID | Decision |
|---|---|
| W72.D1 | Stop and Escape take input back. Continuing with it is a separate action. |
| W72.D2 | Keep recovered messages separate when the composer is occupied. Never auto-send them. |
| W72.D3 | Draft to-do edits at any time; save against a fresh idle branch, with explicit review for loss or conflicts. |
| W72.D4 | Local handoff, reconnect and clear are separate. Only Clear discards context, with confirmation. |
| W72.D5 | Open history by default. Explicitly distinguish main-turn continuation from full recovery, including a terminal handoff if required. |

## 7. Build order and acceptance

| Phase | Work | Check before calling it built |
|---|---|---|
| W72.0 | Probe the installed omp using disposable sessions, isolated config and the existing [RPC harness](../test/omp-rpc.ts). Record replies, events, version limits and safe recovery entry points. | Verify advertised commands, queue ordering and loss flags, reset boundary, metadata round-trip, leases from two processes, and whether restore really starts work in each mode. Use controlled fixtures; no user sessions, live credentials or paid requests. |
| W72.1 | Queue snapshots, Edit/Remove correction, Steer now and both Stop paths. | Duplicate text with different images, delivery before click, delayed admission, dropped images, truncation, late refresh, nonempty composer, Escape, tab switch, busy shell, loop and older omp. Verify transcript order and no duplicate sends. |
| W72.2 | To-do editor and branch-safe saving. | Empty and all-abandoned lists, duplicate names, reorder, notes, unknown state, simultaneous agent edits, branch switch, save failure and reopen. Confirm the work line follows the saved list. |
| W72.3 | Local handoff, reconnect and clear. | Empty and mid-turn handoffs, unavailable reconnect, busy and cancelled clear, waiting input, background work, partial history and reopen. Check file identity, retained draft, reset boundary and zero new model turns. |
| W72.4 | Ownership, read-only opening and explicit interruption recovery. | Own/other/unknown lease, race at launch, moved or missing file, unavailable model, interrupted tool with subagents, pending user message, stopped/failed/completed sessions and app restart. Verify no launch of work merely by opening; verify each offered recovery path actually does what it says. |
| W72.5 | Walk all four flows in the app with real omp; update the backlog and user guide. | Keyboard and pointer, narrow window, session switch and close with drafts. Check that only explicit steering, delivery or continuation can start work. Record any platform or runtime limits. |

## 8. Findings and limits

Installed omp 19.8.6, with disposable sessions and a local streaming provider.
[Repeatable RPC checks](../test/w72-contract.test.ts) cover these contracts:

- `queue_update` carries both lists. Equal text selects the first match; promoting it keeps its
  pictures. The RPC acknowledgement can precede admission: Stop can beat both the queue event
  and the model request. Keep unconfirmed input. Large replies can omit pictures or truncate
  the list; protocol v2 chunking raises but doesn't remove the size limit. Queue recovery and
  promotion require a known omp 19.8.4 or newer.
- `set_todos` drops fields beyond phase name and task content/status. Before the first user
  message the list lives in memory. There is no atomic check-and-replace.
- Local handoff returns `null` for no task. `/fresh` reports success through `command_output`,
  even when `prompt_result` says aborted. Clear refuses a busy session and persists
  `reset_boundary` in the same file. Older history is not erased.
- A lease query includes the current writer. A second opener can get a new ID and file instead
  of a refusal. Check the actual writer before enabling chat.
  Lease visibility depends on omp's home directory. Don't share a session store across
  different homes: even with the same agent folder one home can report free while another
  holds the file.

**Why no terminal handoff:** the separate startup probe found that `--resume` opens history,
whereas interactive `--restore` can start the model, complete a tool or launch a subagent.
`rpc-ui` rejects `--restore`. Even an exact absolute path in the terminal can start work on a
copy when another writer wins the lease. There is no fail-if-held launch option. Merely starting
a normal writer also records an activation, which can make interrupted subagents ineligible.
Keep such history read-only until the user chooses to open it for chat. Continuing a pending
user turn with `resume` is a different action, never a substitute for restoring a tool batch.

### Evidence used for planning

Static review, not a live probe. Tagged omp 19.8.4: [queue operations](https://github.com/can1357/oh-my-pi/blob/v19.8.4/docs/rpc.md#remove_queued_message-payload),
[queue snapshots](https://github.com/can1357/oh-my-pi/blob/v19.8.4/docs/rpc.md#queue_update-event),
[to-do replacement](https://github.com/can1357/oh-my-pi/blob/v19.8.4/docs/rpc.md#set_todos-payload),
[leases and handoff](https://github.com/can1357/oh-my-pi/blob/v19.8.4/docs/rpc.md#L252-L265),
[provider reset](https://github.com/can1357/oh-my-pi/blob/v19.8.4/packages/coding-agent/src/slash-commands/builtin-lifecycle.ts#L571-L592),
[clear effects](https://github.com/can1357/oh-my-pi/blob/v19.8.4/packages/coding-agent/src/session/agent-session.ts#L9154-L9245),
[startup modes](https://github.com/can1357/oh-my-pi/blob/v19.8.4/packages/coding-agent/src/main.ts#L2695-L2745)
and [interrupted work](https://github.com/can1357/oh-my-pi/blob/v19.8.4/packages/coding-agent/src/task/restore.ts#L1-L23).
