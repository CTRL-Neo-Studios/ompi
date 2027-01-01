# W84 — Install omp from ompi

Written 31 December 2026. Status: agreed and built the same day (§8); the Windows side waits for its first run on GitHub. Follows [accounts](W8-accounts.md) and [the Windows pass](W27-windows.md).

**Someone who only has ompi can get omp with one button, without a terminal.** Test users asked whether ompi could install omp along with itself.

## 1. What was found

Measured on macOS 27 with omp 19.9.1. omp's installer was read in full and run into a scratch folder; the user's own omp wasn't touched.

| Question | Found |
|---|---|
| May ompi ship or fetch omp? | Yes. omp is under the MIT licence |
| How big is it? | 346 to 375 MB per system; 188 MB compressed (macOS) |
| Where does omp's installer put it? | `~/.local/bin/omp`; on Windows `%LOCALAPPDATA%\omp\omp.exe` |
| Does it check the download? | Yes: a signed list of checksums, before the file is moved into place |
| How long does it take? | 18 s here, on a fast connection |
| Does it show progress? | No, it is silent while downloading. The size is known beforehand from omp's build service, and the unfinished file grows beside the destination, so ompi can work out how far it is |
| What does it say offline? | "Failed to resolve an omp build for …", exit 1, nothing left behind |
| Can it be stopped? | Yes, if everything it started is stopped. Ending only the script left its download running |

**What a new user sees today**
- The sidebar says "omp isn't available … Install it from https://omp.sh, or set OMPI_OMP_PATH". Home looks normal, as if it could be used.
- A new session says the same again as "omp stopped", with **Restart**, which can't help.

**A fault:** on macOS and Linux, following that advice could still leave ompi without omp. The installer doesn't add its folder to `PATH`, it only prints how to, and ompi looked beyond `PATH` on Windows only.

**Limits of the installer** (read, not tried): on Linux it needs `curl` and `openssl`, which not every desktop has. On Windows it also adds its folder to the user's `PATH`, and names Git's bash in omp's settings if there is one.

## 2. W84.0 — ompi finds an installed omp (built)

ompi takes the first omp on `PATH`, then looks where omp is usually installed, now on every system. Settings › About calls this choice "Automatic" instead of "First on PATH".

## 3. W84.1 — Install omp

**Where it shows.** It needs the user, so it is on Home and in a new session, in place of what can't work yet. The sidebar keeps one short line, "omp isn't installed", that leads there. Settings › About has the same button.

```
ompi needs omp
omp is the agent ompi runs. It's a separate, free program.
350 MB, into ~/.local/bin

[ Install omp ]   I have it already…
```

| State | What it shows |
|---|---|
| Before | The size and the folder. If the size can't be read, the button stays without it |
| Installing | "Downloading omp · 122 of 351 MB" with a bar and **Stop**, then "Checking omp…". It goes on in the background while the user looks around |
| Installed | The card goes away, projects and sessions load, and a new session can start. Without an account the session offers **Sign in to a provider**, as it does today |
| Failed | What the installer said, in its words, with **Try again** and the command to run by hand |
| `curl` or `openssl` missing | Which one is missing, and the command by hand |
| Stopped | Back to the start. The unfinished file is deleted |
| ompi closed meanwhile | The install stops. The next start offers it again and deletes what was left |

**I have it already…** opens a file picker. The omp picked is used from then on, if it answers as one.

**How**
- ompi runs omp's own installer with the environment sessions get, so proxies apply.
- The Rust side owns it: one install at a time for the whole app, whatever window or tab asked.
- Stopping ends the whole group of processes, and on Windows the tree (`end_tree` exists).

**In the terminal.** On macOS and Linux, `omp` typed in a terminal isn't found until its folder is on `PATH`. Settings › About says so, with the line to copy. ompi doesn't edit the user's shell files.

## 4. W84.2 — Update omp

*Settled while building (§8): every omp since 18.8.9 answers the same way, so one path covers them all.*

When omp is older than ompi needs, the same place offers **Update omp**, and Settings › About offers it when a newer one exists.

- It runs `omp update`, which knows how each omp was installed.
- Where another program owns omp, such as Tern, it names that program and offers nothing.
- Open sessions keep the omp they started with, as today.

## 5. Decisions

| ID | Proposed | The other way, and why not |
|---|---|---|
| D1 | Download when asked | Pack omp into ompi's installer: works offline, but each ompi release grows by about 190 MB, goes stale within days, and gives a second copy to those who have omp |
| D2 | A button, never by itself | Install silently at first start: one click fewer, but it puts another team's 350 MB program on someone's computer unasked |
| D3 | omp's own installer, fetched when needed | Download the file in ompi's own code: no need for `curl` or `openssl`, but ompi would copy omp's signature check and have to follow every change to it. Running the fetched script trusts omp.sh, as the advice shown today does |
| D4 | The usual place, `~/.local/bin` | A private copy in ompi's folder: nothing outside ompi changes, but the terminal wouldn't have it, and logins and sessions are shared anyway |
| D5 | Always the newest stable omp | A version tested with ompi: safer against a change in omp, but it means raising a number for each of omp's frequent releases. Users who have omp already run the newest |

**Risk:** D5 means a new omp could break a first start. The Windows run on GitHub already installs the newest omp and starts a session with it, so a break would show there at the next push, not on the day.

## 6. Order and checks

| Phase | Done when |
|---|---|
| W84.0 | With nothing on `PATH` and omp in `~/.local/bin`, ompi finds it and a session starts. **Passed** |
| W84.1 | From a home folder without omp, one click ends in a session that starts, on macOS and in the Windows run. Offline, stopped halfway, ompi closed halfway, a full disk and a missing `curl` each show their state and leave no unfinished file. Two windows can't start two installs. The card fits at 780 × 560 |
| W84.2 | An omp older than 19.4.0 is updated from the card. One owned by Tern or Homebrew says who updates it |

**Only the user can check:** a Mac that never had omp, as a test user has it, and Windows 10 and 11 at home. The Linux app hasn't been opened by anyone yet.

## 7. Left out

- **Uninstalling omp.** It would endanger sessions and logins that omp's terminal shares. omp's installer does it.
- **Choosing the canary channel.** In the backlog, with updating.
- **Installing Git or Git's bash on Windows.** omp works without them.
- **A model without an account.** Users still need a provider, an API key or a local model.

## 8. Results and limits

Built 31 December 2026 as planned, in `src-tauri/src/omp_setup.rs`, `useOmpSetup.ts` and `OmpSetup.vue`.

**What differs from the plan**
- “I have it already…” reads “Use another omp…” when omp is too old.
- A session that waited for omp starts by itself once there is one.
- After Stop in Settings › About the row offers “Check for omp updates” again, not the update.
- An update shows that it runs, not how far it is: `omp update` doesn't say.

**`omp update`, read in omp 18.8.9, 19.3.0 and 19.9.1:** it finds out itself whether bun, npm, Homebrew, mise or its own installer put omp there. When another program owns it, it says so and ends well, so ompi also checks that the version changed.

**Checked on macOS, in empty home folders, with real downloads**

| Case | Result |
|---|---|
| Install from Home | 18.5 s from click to ready |
| Session waiting for omp | Started by itself |
| Page reloaded halfway | Picked up at 169 of 368 MB |
| Started twice | One download |
| Stopped | Unfinished file gone, no download running |
| The app quit at 98 MB | Closed; nothing left or running |
| Full disk, offline, no `curl` | Each says so, nothing left behind, Try again offered |
| Left by a crash | A file two minutes old or older is deleted; a newer one may be someone's own install, so it stays |
| omp 19.3.0 | Updated to 19.9.1 in 11 s from the card |
| 780 × 560 | The card fits, with its longest message |

With a stand-in for omp: one owned by Tern names Tern and offers no update; in About an update was stopped, failed and finished.

**Not checked**
- **Windows.** The code wasn't even compiled there yet. The Windows run now installs omp through ompi's own code, stopping it once on the way, and the steps after it use that omp. Whether Windows PowerShell's download shows progress is seen there too.
- **Linux**, beyond what the tests cover, and a Linux without `openssl`: the installer's own message shows.
- **An omp from Homebrew, npm or bun** being updated by ompi: read, not run.
- **“I have it already…”**: the picker. It uses the same check as the choice in About.
- **Signing in** right after an install: this Mac's Ollama supplied a model, so omp never asked.

**Limits**
- If ompi crashes, instead of being quit, the installer goes on by itself and finishes; the next start finds omp.
- The messages of a failed download are the installer's: a full disk reads “Failure writing output to destination”.
