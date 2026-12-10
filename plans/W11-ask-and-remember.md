# W11 — "Ask and remember" — plan

Written 7 December 2026. Status: done, W11.1–W11.3 (§6–§8). Direction: interface first, commands second
(`AGENTS.md`). From W7 (backlog `sidenotes/missing-features.md` §7.9, "Ask and remember").

## 1. What it is for

omp has a fourth way to ask before a tool runs, `tools.approvalMode: always-ask-cached`: every
edit asks, and the answer can be remembered for the folder or the file, for this session or for
good. ompi offers three levels (Ask first, Edits allowed, Full access) and writes one of them into
every session's settings overlay, so this mode never reaches a session (W7, bug 1). Were it to,
the card would show two buttons both reading "Allow for this session" and two in omp's raw words
(W7, bug 2).

## 2. What omp does (19.4.8; W7 and omp's source)

| | |
|---|---|
| The choices | For a `write` to `notes/hello.txt`: `Approve Directory: <folder>`, `Approve File`, `Always Approve Directory: <folder>`, `Always Approve File`, `Approve Once`, `Deny` (seen in W7). The title adds `Reason: target not yet approved` and `Folder: <folder>` |
| A target that isn't a file (a URL, a command) | The target grant reads `Approve` and `Always Approve` (`tools/approval.ts`, `approvalGrantChoices`), and the one-call choice `Approve Once`. **ompi reads a bare `Approve` as "once"** (`classify` in `utils/omp/requests.ts`), so there it would grant the target for the session instead: a third bug, from the source, not tried |
| No folder | The directory grant is left out when the call names no path |
| Where grants live | "for this session" in the conversation's memory; "Always" in `approval-cache.db` in omp's folder (`tools/approval-cache.ts`) |
| Forgetting | `/forget-approvals` clears both, for every project; it runs over RPC (backlog §8) |

## 3. Design

- **A fourth level**, between Ask first and Edits allowed: "Ask and remember", "Edits ask once per
  file or folder; commands ask first". It is a `Scope` like the others: written to the run
  overlay as `approvalMode: always-ask-cached`, picked in the composer's access menu and as a
  project's default in Settings › Projects.
- **The card**, when the choices carry grants: **Allow once** (primary, Enter), **Remember…**, a
  menu, and **Deny** (Esc). The menu holds, in omp's order:
  - "This folder, for this session" / "This folder, always" (`Approve Directory: …` and its
    `Always` twin), the folder named under the menu's heading;
  - "This file, for this session" / "This file, always" (`Approve File`, `Always Approve File`), or
    "This, for this session" / "This, always" for a target that isn't a file (`Approve`,
    `Always Approve`);
  - ompi's own "Always allow <tool> here" (the per-project rule), last.
- **Classifying** an option looks at the whole set: beside grants, `Approve Once` is the one-call
  choice and a bare `Approve` is a target grant.
- **Forget remembered approvals**: an item at the foot of the access menu while the level is Ask
  and remember, and a palette action. It sends `/forget-approvals` and says what omp answered.

## 4. Decisions (defaults taken; say to change)

| # | Question | Default |
|---|---|---|
| W11.D1 | Name and place of the level | "Ask and remember", second of four |
| W11.D2 | Six or seven buttons on one card | No: Allow once, Remember…, Deny; the grants in the menu |
| W11.D3 | A list of what has been remembered | Left out: omp keeps it in a database it offers no way to read over RPC. "Forget" only |
| W11.D4 | Plan mode with this level | As with Ask first: planning only clamps Full access |
| W11.D5 | The file guard (outside the workspace) | Unchanged: it asks in every level but Full access |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W11.1 | The level: `Scope` in Rust and TS, the overlay, `SCOPES`, both pickers | Rust test of the overlay body; e2e: pick it, a `write` asks with omp's six choices |
| W11.2 | The card: classify by the whole set, Allow once / Remember… / Deny, the wording | Unit tests on W7's six choices and on a non-file target; e2e: "This file, for this session" lets a second write to it run unasked |
| W11.3 | Forget remembered approvals: access menu and palette | e2e: after forgetting, the same write asks again |

## 6. W11.1 done (7 December 2026)

- `Scope::AlwaysAskCached` in Rust (`overlays.rs`, serialized `always-ask-cached`, which the run
  overlay writes as `approvalMode`), the TS `Scope`, and "Ask and remember" second in `SCOPES`,
  which both pickers list. The composer's fallback label looks up "Edits allowed" by value, not
  by position, now that the list is four long.
- **Checked:** the Rust overlay test (59 pass), typecheck, eslint, 287 TS tests; in the e2e
  harness the composer's access menu listed four levels, "Ask and remember" took, and a `write`
  asked with omp's six choices ("Reason: target not yet approved", the folder), which the card
  still shows as W7 found: two "Allow for this session", the two "Always Approve…" in omp's
  words. Denied; nothing was written. W11.2 is the card.
- **Not tried:** the level in Settings › Projects (it lists the same `SCOPES`).

## 7. W11.2 done (7 December 2026)

- **Choices are read as a set** (`approvalChoices`, `utils/omp/requests.ts`): beside `Approve Once`,
  a bare `Approve` and `Always Approve` are grants for a target that isn't a file, never "once";
  `Approve Directory: …`, `Approve File` and their `Always` twins are grants. `approveOnce` (what
  "Always allow here" sends with its rule) uses the same reading, so it can't pick a grant.
- **The card**, when grants are offered: Allow once, **Remember…**, Deny. The menu, in omp's
  order: "This folder, for this session" (with `…/workspace/notes`: a line cut from the end kept
  only `/private/var/folders/…`), "This file, for this session", "This folder, always", "This file,
  always", then ompi's "Always allow write here". "This one, …" for a target that isn't a file.
  The other levels' cards are unchanged.
- **Checked:** unit tests on W7's six choices and on a URL target's `Approve` / `Always Approve`;
  in the e2e harness on Ask and remember, a `write` asked with Allow once / Remember… / Deny;
  "This file, for this session" wrote it, and a second write to the same file ran without asking
  (the file ended "hello"); a write to another file in the folder asked again, and the menu read
  as above. No "always" grant was given, so the harness has no `approval-cache.db`.
- **Not tried:** the folder grants and the "always" grants in a session; a URL or command target.

## 8. W11.3 done (7 December 2026)

- **Forget remembered approvals** at the foot of the composer's access menu while the level is Ask
  and remember ("Files and folders allowed with Remember…, in every project"), and in the
  palette's "This session" group. Both send `/forget-approvals`.
- **omp's answer** ("Remembered approvals forgotten; the next read or write asks again.") is a
  notice, not text above the composer (`FORGOTTEN` in `utils/omp/session-state.ts`).
- **Checked:** a reducer test (that answer becomes a notice, other command output stays text);
  in the e2e harness on Ask and remember: a write asked; "This file, for this session"; a second
  write to it ran unasked; Forget from the access menu showed the notice; a third write to the
  same file asked again (denied: the file stayed "two").
- **Left as is:** the command shows for a moment as a sent message ("/forget-approvals") until
  omp answers, as `/compact` from the palette does.