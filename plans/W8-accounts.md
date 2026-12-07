# W8 — Accounts and signing in — plan

Written 7 December 2026. Status: done (W8.0–W8.4, findings in §6). Direction: interface first, commands second
(`AGENTS.md`). Backlog: `sidenotes/missing-features.md` §7.6, "Signing in", "First run",
"Providers in the model list", "Sign-in expiring".

## 1. What it is for

A machine where omp has never been signed in gets nowhere in ompi: every model fails, and `/login`
answers "only works in the omp terminal UI". Someone already signed in has no way to see which
accounts omp holds, add a second one, or sign one out, without a terminal.

## 2. What omp gives a host (19.4.8 source; nothing tried yet)

| Need | Where it comes from |
|---|---|
| Providers you can sign in to | RPC `get_login_providers` → `{ id, name, available, authenticated }[]` (OAuth providers only) |
| Signing in | RPC `login { providerId }`. omp sends `open_url` (`url`, `launchUrl`, `instructions`) for the browser step, progress as `notify`, and may ask for a pasted code or redirect URL as an `input` dialog (10 minutes). Answers `{ providerId }` when done, then refreshes that session's models |
| What it can't do over RPC | A provider that asks for a **secret** (a typed key) or asks anything **before** the browser step fails: "Use the terminal UI to log in" |
| API keys | Not in RPC. The CLI's `omp auth import -` reads `{ version: 1, credentials: [{ provider, credential: { type: 'api_key', key } }] }` from stdin and replaces that provider's stored key (`commands/auth.ts`) |
| Accounts held | RPC `get_logout_accounts { providerId }` → `{ credentialId, provider, label, detail, type: 'api_key' \| 'oauth', active, connection? }[]` |
| Signing out | RPC `logout { providerId, credentialId }` → `{ remainingSource?, signOutError? }` |
| Where credentials live | omp's `agent.db`, encrypted, shared by every session and the terminal |

All four RPC calls need a running omp process, not a particular session. ompi already starts a
short-lived helper session for titles (`useTabs.ts`, `rename-…`); Accounts can do the same, in the
home folder, without writing a session file.

ompi today: `open_url` mid-session becomes a notice with an "Open" button (`session-state.ts`),
so a sign-in a session starts by itself already half works.

## 3. Design

- **Settings › Accounts**, a new section:
  - the providers holding credentials, each listing its accounts (label, detail, "in use" when
    there are several) with **Sign out** each. omp offers about 85 providers, so the rest aren't
    rows: W8.2's **Sign in to a provider…** is a searchable picker of them;
  - **Sign in** on a provider: starts `login`, shows "Waiting for the browser…" with **Open the
    sign-in page** (and the device code when omp gives one), a field for a pasted code when omp
    asks for it, and Cancel; then the provider's accounts;
  - **Keys** go through the same **Sign in**: for key providers (Gemini, Z.AI API key, …) omp
    asks for the key as an input dialog, validates it and updates open sessions (§6). The card
    shows a password field for it. `omp auth import -` is only for a provider omp's list doesn't
    offer, and then new sessions see it, open ones don't.
- **First run:** when omp has no model at all, the new-session page says so and offers "Sign in
  to a provider" (opening Settings › Accounts) instead of a composer that can only fail. A local
  model (Ollama) counts: omp found one with an empty folder (§6).
- **`/login` and `/logout`** typed in the composer open Settings › Accounts.
- **In the model picker**, a provider with no credentials reads "Sign in" and opens Accounts.

## 4. Decisions (defaults taken; say to change)

| # | Question | Default |
|---|---|---|
| W8.D1 | Where | Settings › Accounts: accounts are omp's, for every project and session |
| W8.D2 | Which process runs `login` | A helper omp in the home folder, started when Accounts opens and stopped when it closes |
| W8.D3 | Typed API keys | Through `login`, as omp asks (§6); `omp auth import -` from Rust, the key on stdin, only for providers `login` doesn't list |
| W8.D4 | Providers omp can only sign in to in its terminal | Listed with "Sign in in the terminal: `omp login <id>`", copyable |
| W8.D5 | Sign-in expiry warning, account rotation order | Later items |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W8.0 | Probe on 19.4.8, in a scratch omp folder: the four RPC calls from a helper process; one browser sign-in end to end, and which providers fail headlessly; `omp auth import -` with a key, and whether an open session sees the new key or needs a restart; what "no credentials" looks like to ompi | Findings in §6 |
| W8.1 | Settings › Accounts: list, accounts, sign out; the helper process | Unit tests for the list; e2e against the scratch folder |
| W8.2 | Sign in: the waiting card, the link, the pasted code, cancel | e2e with one real provider |
| W8.3 | Keys: the password field in the sign-in card; `omp auth import` for unlisted providers | Rust test that the key goes over stdin; e2e: a Gemini-style key makes that provider's models usable at once |
| W8.4 | First run, `/login` and `/logout`, "Sign in" in the model picker | e2e with an empty omp folder |

## 6. Findings (W8.0, 7 December 2026, omp 19.4.8)

All in scratch omp folders (`PI_CODING_AGENT_DIR` under `/tmp`), deleted afterwards; the user's own
logins were not touched.

- **The list.** An empty folder's helper process answered `get_login_providers` with about 85
  providers (the probe printed only the first 27), none `authenticated`: browser sign-ins (Anthropic, Codex, Copilot, Cursor,
  OpenRouter, Z.AI's "Sign in", xAI, Kimi, Qwen, …) and key entries (Gemini API key, Z.AI API
  key, xAI API, Moonshot). Each provider's `get_logout_accounts` was `[]`.
- **No credentials isn't no model.** That empty folder still had a model: omp found the local
  Ollama (`get_state.model` = `ollama/gemma4:latest`, one model available). First run is "no
  model at all".
- **Browser sign-in, Anthropic: works.** `login { providerId: 'anthropic' }` sent `open_url`
  (with `launchUrl: http://localhost:54545/launch`), "Waiting for you to finish in the browser…",
  and at once an `input` dialog "Paste the authorization code (or full redirect URL)". The user
  signed in; omp took the localhost callback by itself, said "Finishing sign-in…", and answered
  `success` 25 s in. **The paste dialog was never withdrawn** (no `cancel` frame): ompi has to
  close its own field when `login` answers. After it: `authenticated: true` for `anthropic` and
  `anthropic-long-lived`, one account (label: the e-mail and organisation, `type: 'oauth'`,
  `active`), and the session's models went from 1 to 22 without a restart.
- **Browser sign-in, Z.AI ("GLM Coding Plan · Sign in"): failed at Z.ai.** Same shape (`open_url`
  to chat.z.ai, the paste dialog); omp caught the `zcode://` callback at 49 s, then Z.ai's API
  answered **403** to the step that creates the account's key. The reason in Z.ai's body was cut
  off by the probe. Likely the account's plan or permissions, not omp or ompi; not retried.
- **Key entry works through `login`.** For `google` (Gemini) and `zai` (API key) omp sends
  `open_url` to the provider's key page and an `input` dialog ("Paste your Gemini API key",
  placeholder `AIza...`). With a key answered, Gemini's came back `success` and the open session
  had 48 Gemini models at once; Z.AI validates first and refused a made-up key with its 401.
  OpenRouter is a browser sign-in, not key entry.
- **`omp auth import -`** (a made-up OpenRouter key on stdin) stored it: the open session's
  `get_logout_accounts` listed "API key #1" at once, but its models didn't change; a new session
  had 407 OpenRouter models.
- **Sign out.** `logout { providerId, credentialId }` answered `success` with no
  `signOutError`; the account list emptied and the open session's models for that provider went
  to 0 at once (Anthropic: 21 → 0; Gemini: 48 → 0).
- **Not tried:** a device-code sign-in (`openai-codex-device`); a provider that fails before the
  browser step.
- **W8.2 (e2e, the harness's omp folder):** the list has about 85 providers, so the picker
  searches. A Gemini key through the card was stored and listed; a made-up Z.AI key showed omp's
  401 in the card. omp has no way to stop a sign-in: Cancel stops the helper and starts a new
  one, which drops the half-done sign-in. A browser sign-in that finishes on its own, and the
  leftover paste dialog that ompi then dismisses, weren't run in the app.
- **W8.3 (contract test and e2e):** bridge version 10 adds `keyProviders`: omp's
  `listProvidersWithEnvKey` with each provider's variable and where its key comes from. It has
  to be imported from `@oh-my-pi/pi-ai`; `@oh-my-pi/pi-ai/env-api-key` doesn't resolve inside
  the binary. The picker's "API key" group lists them; a made-up OpenAI key went through
  `omp auth import -` on stdin, showed as "API key #3" under openai, and Sign out removed it
  (`omp auth export` empty afterwards). The helper restarts after a stored key, since it only
  sees keys another process wrote once it starts again. "From the environment" (a key omp reads
  from a variable) wasn't seen: the harness sets none.
- **W8.4: omp in RPC mode exits when it has no model.** Without one it prints "No default model
  selected. Use /login, set an API key environment variable…" and exits 1 (`main.ts`), so on a
  first run neither a session nor the Accounts helper starts. The helper then starts again with
  `--model openai/gpt-4o-mini --api-key <placeholder>`: omp holds that key in memory only
  (`keys.setRuntime`), the helper never prompts, and every Accounts call works. A session that
  exits with omp's no-model text shows "omp has no model to use yet" with "Sign in to a
  provider" (Accounts) and "Start again". In the harness, with Ollama turned off
  (`disabledProviders`): the alert showed, Accounts came up on the placeholder, a Gemini key was
  added, and a new session started on Gemini. `/logout` typed in the composer and the model
  strip's "Add a provider…" both opened Accounts. Not done: `/login <provider>` starting that
  provider's sign-in directly; "Sign in" on individual locked providers in the model list (the
  strip's one button covers it).
