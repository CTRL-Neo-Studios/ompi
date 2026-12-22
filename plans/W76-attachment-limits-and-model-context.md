# W76 — Attachment limits and model context overrides

Written 22 December 2026. Status: agreed as proposed. Builds on [file mentions](W15-mentions.md), [Extended context](W69-command-safety-and-models.md#61-installed-omp-1984--isolated-context-probe), [queue recovery](W73-duplicate-session-and-better-queuing.md) and [the performance pass](W75-performance.md).

**Before I send, tell me whether the whole document will reach this model.** Let me change the attachment policy or the model’s local input budget without editing a file. Never turn a local setting into a promise about a provider.

## What is limited today

- A 2,047-line text file was labelled with its total length, but the model received only 1,505 lines up front. [omp’s preview](https://github.com/can1357/oh-my-pi/blob/v19.8.9/packages/coding-agent/src/tools/streaming-output.ts#L13-L16) stops at 50 KiB or 3,000 lines. [Auto-read](https://github.com/can1357/oh-my-pi/blob/v19.8.9/packages/coding-agent/src/utils/file-mentions.ts#L370-L378) skips text files over 5 MiB entirely. These are separate limits, neither a token count.
- ompi now supplies the missing text for explicit attachments starting a turn, including Edit and resend and Retry. The [bridge](../src-tauri/resources/ompi-bridge.ts) also caps the combined continuation at 5 MiB. Above the auto-read cutoff there is **no prefix to continue**. Changing that constant alone would lose the beginning of the file. Typed `@` mentions and queued paths are not proof of attachment delivery.
- W69 measured 272,000 standard and 922,000 extended **input** tokens on one Codex Astra route, and 140,000 in both modes with a fixed override. These are examples, not defaults to hard-code. The [model configuration](https://github.com/can1357/oh-my-pi/blob/v19.8.9/docs/models.md#L117-L127) supports fixed and paired windows. Provider ceilings still apply. [Compaction](https://github.com/can1357/oh-my-pi/blob/v19.8.9/docs/settings.md#L905-L915) can start sooner.

## W76.1 — Probe the actual request first

Use the installed omp, disposable agent/profile and workspace, generated files and the [loopback provider](../test/w72-contract.test.ts). No personal files, provider accounts or paid turns. Record the supported versions and outcomes here before choosing the transport or writing settings.

1. Capture what reaches the provider, what survives reopening and what the chip says. Reproduce the 2,047-line case. Test 50 KiB, 3,000 lines and 5 MiB just below, at and above each boundary, plus two individually small files exceeding the combined continuation cap. Include one huge line, UTF-8, CRLF, a spaced path outside the workspace, and text resembling commands and mentions. Verify ordered content through EOF, not just a line count or the model’s answer.
2. Establish which interfaces deliver a complete, user-attributed snapshot without a second preview, reinterpreting text, or passing a huge body through the webview. Check immediate send, delayed admission, queue delivery, Edit, Retry, Stop, cancellation, reopen and a changed source. Probe bounded range reads and context accounting. Record RPC, persistence and provider limits separately.
3. With a fixed fixture, a two-tier custom model and an offline catalog route, exercise inherit → fixed → paired → reset, Extended context off/on, wildcard rules, explicit overrides, clamping and two live sessions plus a fresh one. Verify how to read, validate, save and reload against the active profile. Compare actual input window, used tokens, compaction point and output allowance. Do not probe a ceiling by sending a huge request to a real provider.

### Probe results · omp 19.8.9

Disposable profiles only. A user-attributed hidden companion reached the loopback provider intact, without expanding an embedded `@private.txt` or `/help`. A single 5,300,000-character body reached the first request but only 500,000 survived on disk. With 44 text blocks of 125,000 characters, all 5.5M and the final marker survived reopening. The provider got the first 8,192-byte read-tool result through its suffix; a subsequent context projection shortened it. Record coverage as **provided**, not retained forever. `message_start`, `message_end`, `agent_end`, entry replies and disk pages can echo bodies even with display off. RPC advertised 1 MiB frames; v2 reassembled larger responses. Keep bodies out of the webview, split stored text on UTF-8 boundaries and budget the actual request.

Two live sessions plus fresh processes, fixture and offline Codex catalog. Input / compact-at off → on: fixed 64,000 / 47,616 both; paired custom 72,000 / 55,616 → 128,000 / 108,800; Codex Astra 272,000 / 231,200 → 922,000 / 690,000. A 1.5M / 2M request clamped to 922,000 on Astra but not the custom endpoint. Output stayed at 128,000 / 2,048; usage 9,793 / 9,643, then 13,000 on the fixture after a local turn. Ordered wildcards combined 62k standard with 120k extended; an exact 80k alone still inherited the 120k maximum, whereas 140k pinned both. Exact 150k / 300k worked, reset revealed inherited values. A raw maximum is not a proven ceiling. No dedicated writer found. CLI validation can warn with exit zero. Saved edits alone did not refresh either active window, including after same-model selection and context reload. Registry refresh alone updated the picker. Never force a restart or toggle global policy as a workaround.

## W76.2 — Settings → Composer → Attachments

These are ompi preferences, shared by both editors. They apply to explicitly dropped, pasted-as-file or picked **UTF-8 text files**. No changes to image/media limits, converted documents, directory drops, ordinary pasted prose or typed `@` auto-read. No broader folder permission.

| Control | Choices | Default |
|---|---|---|
| Maximum text file size, per file | 5, 10, 25, 50 MiB, Unlimited | Unlimited |
| Include full contents | Always, When possible, Preview only | When possible |
| When context is insufficient | Ask first, Read progressively, Refuse | Ask first |

- **Unlimited** removes ompi’s fixed file-size ceiling, not memory, model, transport or security limits. Check size before loading contents. Never silently start sending files that were previously skipped: require confirmation before the first full send over 5 MiB, showing the size, destination and potential token cost. Remember only an explicit preference, not permission to read the folder.
- A finite maximum is a hard per-file admission limit. Keep an over-limit chip in the draft with **Remove** and **Change limit…**. Do not switch to a path or split the file to bypass it. Compute context fit for the whole submission, not one allowance per file.
- **Always** means complete in one request or hold the draft. **When possible** sends the whole file when it fits and otherwise uses the overflow choice. **Preview only** sends a bounded excerpt, clearly labelled with the actual extent. Hide the overflow preference where it cannot apply. No silent downgrade. **Refuse** keeps the draft, not a discarded send.

## W76.3 — Fit, delivery and progressive reading

Use the existing attachment chips and request area, not a new panel. [Focus levels](W12-focus.md): normal fit and figures are **reference** on the file; a decision or failure **needs the user** in the conversation; actual preparation or reading is **live** only while running, with Cancel. No permanent meter by the composer.

- Before sending a large file, show a compact estimate such as **≈38k input · 61k available** on the attachment group. Open it for per-file size, estimated tokens, active provider/model, remaining input and compaction headroom. Use omp’s effective input and accounting where available. Include history, instructions, tools, draft, other attachments and formatting once. Do not subtract an output reserve twice. Distinguish approaching compaction from exceeding the input limit. Mark estimates and unavailable usage honestly; uncertain fit requires a decision, never a green guarantee.
- **Ask first** offers only viable actions: **Read progressively**, **Send preview**, **Choose model…**, **Keep editing**. A model change rechecks fit; it does not submit. Explain cost and that progressive reading is not simultaneous full context. No automatic provider switch, compaction, summarization or retry on a provider rejection.
- Use one consistent snapshot per delivery, owned by the selected files and this submission. Prefer native support proven in W76.1; otherwise extend the current bridge. Keep file bodies out of the composer text, queue labels, logs and previews of unrelated sessions. Above 5 MiB begin at byte zero. Below it avoid gaps and duplicate rows, including CRLF and multibyte boundaries. Preserve normal secret handling. Bound reads, memory and IPC chunks even on Unlimited; no unbounded `readFile`, global increase of tool limits or splitting raw text into executable prompts.
- **Read progressively** makes that snapshot available in bounded, ordered ranges. Track actual successful reads and unresolved gaps, including a partial line, and show progress on the attachment. A model stopping early leaves **Partial** with **Continue reading**; a cancel or failure never claims completion. Never initiate an unlimited sequence of paid turns. Include cleanup, access expiry and honest behavior after reopen in the probe. If the installed route cannot support safe range delivery, say why and offer the other viable choices.
- Recheck the actual session, active model, budget and file identity at admission. A changed file, missing permission, unsupported route or smaller budget must not silently send a different document. Never apply a cancelled preparation to another prompt. Preserve the draft, file list, pictures and order through failure, Stop and Edit. Cover Retry and Edit and resend. Where queued, scheduled or agent delivery is path-only, say so **before** submission and offer to keep the draft instead. Do not infer consent from a path in historical or pasted text.
- Sent chips report what was provided: **Full**, **Preview**, **Partial**, **Not attached** or **Path only**, with extent and reason on demand. Do not imply the model understood every line. Old sessions retain their recorded status; no retrospective file reads.

## W76.4 — Settings → Models → Context overrides

Open the same editor from the selected model’s **Context…** action. Keep W69’s **Extended context** default separate and reachable. Show the canonical provider and exact model ID, configuration scope, configured input, effective input here and any known ceiling. A model label, role or favorite is not an identity.

| Mode | Meaning |
|---|---|
| Inherit | No exact window override. Show any inherited rule and the effective window. |
| Fixed | Set `contextWindow` only. Explain that it pins input in both modes where supported. |
| Standard + extended | Set `contextWindow` and `maxContextWindow`; the existing Extended context default selects the tier. |

- Positive whole input-token counts only; extended must exceed standard. No **Unlimited** model window. Reject impossible values against a known ceiling; for an unverified custom endpoint, warn that a local budget does not raise the server limit. Show cost and shrink-below-use warnings for affected sessions. Do not change output, compaction, reasoning, provider, account or model selection.
- Prefer an omp-supported writer. Otherwise use a narrow host operation scoped to the [active models file](https://github.com/can1357/oh-my-pi/blob/v19.8.9/docs/models.md#L18-L34), not a whole-file editor in the webview. Show that the profile is shared with other omp clients. Edit only the selected exact model’s window fields. Preserve other properties, wildcard order, comments, credentials and permissions. Never expose keys or raw configuration in IPC or logs. Reject ambiguous profiles, unsupported syntax or concurrent edits rather than rewriting them. Validate, write atomically and allow reset of only the window fields. Reset reveals inherited rules, not a guaranteed factory value.
- Read back the saved values and refresh affected running sessions, the offline catalog, both pickers, Session → Context and pending attachment estimates. Distinguish **Saved**, **Effective here**, **Clamped** and **Reopen required**. A stale response cannot replace another model’s figures. If this omp cannot safely write or apply a mode, expose the effective readout and reason, not a pretend switch. Never restart a busy session.

## W76.5 — Release checks

- Repeat W76.1 against the finished UI. Verify both editors, keyboard and pointer, narrow windows, all four layouts and reduced motion. Recheck the original drop, Edit and resend, Retry, multiple attachments, clipboard files, and partial historical chips. Test a changing file, invalid UTF-8, a binary with a text extension, cancellation, duplicate queue text, tab switch and session replacement. No unexpected provider request or data crossing between sessions.
- Exercise each policy and precedence rule, exact-fit and one-token-over cases, low and unknown capacity, a provider refusal and a model change while estimating. For progressive mode verify complete ordered coverage, interruption and continuation, and that preview never sends the tail. Compare UI claims with the captured request and saved transcript.
- Test absent and existing model files, exact and wildcard rules, IDs containing `/` or `:`, two providers with the same model name, malformed input, failed validation/write, external edits and reset. Verify unrelated fields and credentials stay intact and out of the webview. Check live vs reopened values and W69’s toggle in every mode.
- Compare with W75 on a bounded large file: typing, Stop, time to first feedback, peak memory and release after cancel/close. No UI-thread whole-file work. Publish measured limits, unsupported combinations and remaining misses here and update the existing backlog. No feature beyond these two settings areas and their delivery feedback.
