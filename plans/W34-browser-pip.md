# W34 — omp's browser, live, in a picture-in-picture — plan

Written 11 December 2026. Status: built on macOS (W34.0 to W34.3, §6); Windows (W34.4) waits.
Decisions agreed the same day as proposed ("Go with the proposed defaults for both, then build W34 first").
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space".
Asked for by the user on 11 December: "Tern had this small viewport that allowed us to see what
the omp agent is looking at. it's like a picture-in-picture browser but omp's own browser. Now we
have it but it's just showing screenshot, and it's not interactable in any sense." The pictures
the user pasted earlier are lost from the conversation; what Tern does is read from omp's source
(§2.2). Backlog: `sidenotes/missing-features.md` §7.1 "Which browser" ("a live picture of a
tab"); W20.D7.

## 1. What it is for

When omp works in a web page, the user sees a picture of it after the fact: the newest
screenshot omp took, in the sidebar's tab for it (W20). They can't watch the page change, and
they can't help: close a cookie banner, sign in, pick a date. When W34 is done, the page omp is
working in shows live in a small window over the conversation, and it is the real page: the user
scrolls it, clicks it and types in it, as in Tern.

## 2. What there is

### 2.1 In ompi

- Each of omp's browser tabs is a sidebar tab (W20, `BrowserTabView.vue`): title, address, the
  newest screenshot from the conversation. W20.0 (b) found that ompi can't picture a tab live
  through omp: omp's only way into a tab (`runInTab`) keeps the tab from idling, wakes a frozen
  page, and makes omp's own calls on that tab fail with "Tab is busy".
- The bridge's `browser.tabs` lists omp's tabs (name, address, title, kind).
- On this machine omp drives its own WebKit engine, ABKit 0.2.10 (`~/.o2/lib/abkit`), headless.

### 2.2 In omp (source read at 19.5.1, 11 December 2026; not run)

omp picks a browser for each open (`tools/browser/select-kind.ts`), in order: an `app` the call
names, the relay to the user's Chrome, `browser.cdpUrl`, **Tern**, cmux, then its own engine
(WebKit, else Chromium).

- **Tern's picture-in-picture is Tern's.** "When omp runs inside a Tern pane (Tern exports
  `TERN_PANE_SOCKET` and `TERN_PANE` into every pane), browser tabs open as browser
  picture-in-pictures floating over omp's own pane and every tab helper drives that PiP's
  native web view through the Tern daemon" (`tern/kind.ts`). The page in the PiP is the page
  omp works in; nothing is streamed.
- **Tern's browser protocol is small and public in omp's source** (`tern/wire.ts`): frames of a
  `u32` length and a JSON object over a Unix socket; `{"hello":{}}`, then
  `{"welcome":{"ops":[…]}}`; requests `{"id":N,"browser":{"op":…}}` answered with
  `{"ok": result}` or `{"error":{"kind","message"}}`. The ops omp sends: `open` (an owner pane,
  a URL, a size; gives a block), `close`, `eval` (a function and arguments, in the page's world
  or an isolated one), `capture` (a JPEG or PNG), `input` (trusted mouse, wheel, key and text
  steps), `events` (from a cursor, optionally waiting: address, title, load, dialogs, console,
  requests and responses, downloads), `state` (is the page answering), `scripts` (scripts run
  at each load), `clipboard`, `blocks`, `release`. omp's own WebKit host answers the same
  protocol over its standard streams, so it is a protocol meant for more than one browser.
- **omp would use it from ompi.** Tern is chosen when those two variables are set, the
  `browser.tern` setting is on (it is by default), and no other omp claimed the terminal
  (`terminal-owner.ts`: no `PI_TERMINAL_OWNER_PID`, which ompi's sessions don't have).
  Subagents never get it: their tabs stay in omp's own engine, as today.
- **A live picture another way** was tried on 5 December (`plans/SPIKE-BROWSER-LIVE-VIEW.md`,
  commit `2d18b5b`): ompi starts a Chromium per session, points omp at it with
  `browser.cdpUrl`, and draws its CDP screencast, sending clicks and keys back. It worked: about
  25 KB a frame, frames only when the page changes, input reached the page. It costs about
  845 MB for that Chromium, changes the session's engine to Chromium, and the user acts on a
  picture of the page, not the page.

## 3. Design

By the rule, each thing on its level:

| What | Level | Where |
|---|---|---|
| A page omp is working in during a turn | Live | The picture-in-picture over the conversation, while the turn works in that page |
| A page waiting on the user (a sign-in, a captcha, a dialog omp can't answer) | Needs the user | The picture-in-picture comes forward with a line saying what it waits on, if omp says so (§6 checks) |
| A page omp left open after the turn | Reference | Hidden; the browser row in the conversation and the sidebar's tab for it (W20) open it, live |

Drawn in [mockups/W34-browser-pip.svg](mockups/W34-browser-pip.svg).

### 3.1 The picture-in-picture

- A small window over the conversation, at the bottom right above the composer, 320 by 240 to
  start. It shows the page omp is working in now. Its head: a dot that is the accent while omp
  acts in the page, the tab's name and the site; Expand (into the sidebar's tab, larger; since
  [W80](W80-focus-mode.md) it fills the conversation, and the menu has the sidebar);
  Hide; a menu with the tab's other pages (when omp has several), Open in your browser, Copy
  address.
- It is the real page: the user scrolls, clicks, selects and types in it. omp's next look sees
  what the user did. While a turn runs, a line under the head says "You're using the page; omp
  sees it as you leave it" from the user's first click until omp acts in it again.
- It can be dragged anywhere over the conversation and resized from a corner; it snaps to the
  corners. Where it sits and its size are kept for the app, not per session.
- It comes when omp opens or goes to a page in the turn, and folds away when the turn ends. Hide
  keeps it away for the rest of that turn.
- **What can't sit under it.** A native web view draws above ompi's own page, so a menu, a
  dialog, the palette or a toast that reaches under the picture-in-picture would be hidden by
  it. While one is open, the window shows its last picture in its place, and the live page comes
  back when the menu closes (§3.3).

### 3.2 The sidebar's tab for a page (W20)

The tab shows the same live page, at the sidebar's width, in place of the screenshot. A page has
one web view: Expand moves it from the corner to the sidebar, and back. The newest screenshot
stays the tab's picture for a page that is gone (omp closed it, or omp stopped).

### 3.3 How it works (D1, the proposed way: ompi answers as Tern)

- ompi's host runs a Tern-protocol server per app (a Unix socket on macOS and Linux, a named pipe
  on Windows if omp's client takes one, §6), and starts each session's omp with
  `TERN_PANE_SOCKET` and `TERN_PANE` naming it and that session.
- `open` makes a web view in ompi's window (Tauri's child web views), hidden until shown in the
  corner or the sidebar; `close` removes it. Each block belongs to its session; ompi closes a
  session's blocks when its omp stops.
- `eval`, `capture`, `input`, `scripts` and `clipboard` go to that web view through the
  platform's own calls: WKWebView on macOS (scripts in a content world, a snapshot, events sent
  to the view), WebView2 on Windows (through its DevTools protocol: `Runtime.evaluate` in an
  isolated world, `Page.captureScreenshot`, `Input.dispatch*`). `events` come from the web
  view's navigation callbacks and a script ompi adds to each page (console, dialogs); requests
  and responses as far as the platform reports them (§6).
- Cookies and storage are kept per session (a data store each), so two sessions don't share a
  sign-in unless told to (D6).
- The engine for these tabs becomes the system's web view (WebKit on macOS, Edge on Windows)
  instead of omp's ABKit. Subagents' tabs stay in ABKit, pictured as today.

### 3.4 Ways in

The browser row in the conversation (its click opens the page, live, where the user last had it:
the corner or the sidebar); the sidebar's tab; the palette's "Show omp's browser".

## 4. Decisions (agreed 11 December 2026, as proposed)

| # | Question | Agreed |
|---|---|---|
| W34.D1 | How the page gets into ompi | ompi answers Tern's browser protocol, so omp drives a web view in ompi's window: the real page, no stream, no second browser, the way Tern does it. It needs the probe (W34.0) to show omp works against it, and native code on each platform. The other way: the 5 December spike's Chromium per session with a CDP screencast and input sent back: proven, the same on every platform, no menus hidden by it; about 845 MB a session while on, the engine becomes Chromium, and the user acts on a picture |
| W34.D2 | When the picture-in-picture shows | While a turn works in a page; folded away when the turn ends; Hide for the rest of the turn. The other way: whenever omp has a page open, until closed by hand |
| W34.D3 | Where it sits | Over the conversation, bottom right above the composer, dragged and resized, kept for the app. The other way: only in the sidebar, live (no floating window) |
| W34.D4 | The user acting in the page during a turn | Allowed, with the line "You're using the page; omp sees it as you leave it". omp isn't told. The other way: a "Take over" that pauses omp's turn first |
| W34.D5 | Menus and dialogs over it | The picture-in-picture shows its last picture while one is open (§3.1). The other way: ompi's menus and dialogs move clear of it |
| W34.D6 | Sign-ins between sessions | Kept per session (a data store each). The other way: one store for every session in a project, so a sign-in carries over |
| W34.D7 | When ompi can't host the page (the probe fails on a platform, or a setting turns it off) | omp's own engine and today's screenshots, as now. A setting, Settings › Appearance › "Show omp's browser live", on by default |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W34.0 | The probe, on macOS: a minimal Tern-protocol server (`hello`, `welcome`, `open`, `eval`, `capture`, `input`, `events`, `close`) in a throwaway Rust program with one WKWebView, and omp started with `TERN_PANE_SOCKET` and `TERN_PANE`. (a) Does omp choose it in RPC mode, and do `open`, `goto`, `click`, `type`, `screenshot`, `observe` work end to end with gemma; (b) which ops and event kinds omp can't do without, and what it does when one answers `unsupported`; (c) a script in a content world with arguments and a promise; a snapshot's cost; events sent to the view count as trusted; (d) on Windows, whether omp's client opens a named pipe, and WebView2's DevTools calls; (e) Tauri's child web views: placement, moving one between two places, z-order against the main page | §6 says what holds; D1 is settled by it, or falls back to the spike's way |
| W34.1 | The host's server and blocks: sessions started with the variables, one web view per block, the ops, events, per-session data stores, cleanup when omp stops | Rust tests for the framing and each op's answer; a contract test: omp opens a page in ompi and reads its title |
| W34.2 | The picture-in-picture: placement, drag and size, head, the user-acting line, Hide, Expand; the last picture under menus | In the harness: a turn that browses, watched and clicked into |
| W34.3 | The sidebar's tab live, moving one web view between the two; the browser row opening it; the palette; the setting | The same, and a page omp closed |
| W34.4 | Windows | The same on the user's PC |
| W34.5 | README, the backlog | The full checks; a walk in the built app |

**Not in W34:** the user's own Chrome through omp's relay; recording a page; a browser of the
user's own inside ompi; subagents' pages live.

## 6. Findings

W34.0 run on 11 December 2026, on macOS, with omp 19.5.1 and Claude Haiku 5.5, in the dev app.

### 6.1 omp against ompi's host

- **omp chooses it.** Started with `TERN_PANE_SOCKET` and `TERN_PANE`, omp in RPC mode opens
  its tabs "on Tern browser picture-in-picture (pane N)", in a session and with `omp -p`.
- **It must own the pane.** An omp started from another omp's terminal inherits
  `PI_TERMINAL_OWNER_PID` and skips Tern (`terminal-owner.ts`); an ompi launched from an omp
  terminal passes it on. ompi removes it from its sessions' environment.
- **What worked end to end:** open, goto, title and URL, `observe`, a click that navigates
  (trusted mouse events sent to the view), `type` into a field, `press` of Tab and of single
  keys (focus moved, values read back), `scroll` on a long page (600 px, through the page's own
  scroll), `evaluate`, a screenshot (the snapshot, sharp at 2000 by 1125).
- **Welcome ops.** ompi advertises `browser` alone. omp then runs its page kit and capture script
  through `eval` and `scripts`, as with an older Tern; nothing it needed was missing.
- **Shown.** omp tells the model "Not on screen…, tell them where it is" when `state` says
  `shown: false`. ompi says `true`: the PiP brings a page omp acts in, and its sidebar tab has it
  at any time.

### 6.2 The page in ompi's window

- ompi's own WKWebView (objc2, the crates wry already builds with; no new crate) in a container
  view above the app's page. The container's frame is the box, its bounds the viewport, so the
  page draws scaled; it is fitted to the box's shape, not stretched.
- A page out of sight sits left of the window, still drawn, so omp's screenshots keep coming.
- The user's click in the PiP reached the page, and the line "You're using the page…" came
  (ompi's script in the page reports trusted clicks and keys; one within 0.7 s of omp's own input
  is taken as omp's).
- A menu over the PiP: the box showed the page's last picture and the menu drew over it.
- Expand moved the page into its sidebar tab, live, and the PiP went; showing another view put
  it back in the PiP. The turn's end folded the PiP away and the page out of sight.

### 6.3 Not yet seen

Dragging and resizing the PiP (the probe had no way to drag); the palette's entry; the
setting turned off; dialogs; a page waiting on the user;
Windows (W34.4). A full-page screenshot answers `unsupported`; sign-ins last as long as the page,
not the session (a store per page, W34.D6 asks per session).
