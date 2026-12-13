# W55 — The browser's engine — plan

Written 13 December 2026. Status: built 13 December (W55.0–W55.3); decisions agreed as
proposed; a change from §3.3 is in §6.
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space".
Asked for by the user on 13 December, after W53: of what ompi's browser still lacks against Tern
and omp's own browser, plan the crash recovery, the console and the network log.

## 1. What it is for

omp drives its pages in ompi as it drives Tern's (W34, W53). Three things still leave it short:

- **A page whose web process crashes stays blank.** Nothing tells omp; its next call times out,
  and the model is left guessing.
- **omp's request log sees only what the page's script fetches.** ompi's welcome lists no
  `network`, so omp wraps `fetch` and `XMLHttpRequest` in the page: images, stylesheets, scripts,
  fonts and the page itself never reach `requests`, HAR, `waitForResponse` or network-idle waits.
- **The console log is a script in the page.** With no `console` in the welcome, omp wraps
  `console` and listens for errors in the page's own world, which the page can see and which
  misses what runs before it.

A page that hangs (a script in a loop) is the same story as a crash: omp waits out its deadline,
then probes, then tells the model to close the tab, which `responsive` in omp's own browser
avoids.

## 2. What there is

### 2.1 In ompi

- `src-tauri/src/tern/mac.rs`: one `WKWebView` per page (`TernWebView`, W52), its navigation and
  UI delegate (`Delegate`), the event log omp pulls (`events`), the ops; `mac/more.rs` holds W53's.
- The welcome is `{"ops": ["browser"]}` (`tern/mod.rs`): no optional capability.
- Events ompi sends: `url`, `title`, `committed`, `loaded`, `failed`, `frame`, `dialog`, `blocked`,
  `message`, `download`, `chooser`, and `response` for a navigation (no `id`), which omp reads as
  the navigation's response (`ingestNavigationResponse`).
- No `webViewWebContentProcessDidTerminate:` handler.

### 2.2 In omp (19.6.0; `tools/browser/tern/tern-tab.ts`, `network-log.ts` read from the installed build)

- **`network`.** With it in the welcome, omp keeps its fetch wrapper out and reads the engine's
  events, each with a numeric `id`:
  - `request` `{id, ts?, main, url, method, headers}`;
  - `response` `{id, url, status, mime, headers, main}`;
  - `requestFinished` `{id, length?, ts?}`;
  - `requestFailed` `{id, error}`, also written to the console log as `requestfailed`.
  It derives the resource type from `Sec-Fetch-Dest`, then the MIME type.
- **`console`.** With it, omp keeps its console wrapper out and reads `console` events
  `{text, level: log|info|warning|error|debug, source?, url?, line?}`; `source: "javascript"` with
  `level: "error"` is a page error. Without it, page errors come from the script too.
- **`responsive`.** With it:
  - `state` answers `responsive: false` while the page's web process doesn't answer;
  - a quick read sends `failUnresponsive: true` and wants an `unresponsive` failure at once,
    not a timeout;
  - `goto` and `reload` end the stuck process and load the page in a new one, which omp's
    message tells the model to do.
- A crash has no event of its own in the protocol; a `failed` event settles a navigation with
  its message.

### 2.3 In WebKit (macOS 27.0.1; probed 13 December with a stand-alone web view)

| Hook | Public | Result |
|---|---|---|
| `webViewWebContentProcessDidTerminate:` | yes | Fires when the page's process ends |
| `_setResourceLoadDelegate:` with `webView:resourceLoad:didSendRequest:` / `didReceiveResponse:` / `didCompleteWithError:response:` | no (SPI since macOS 11) | Fired for the page, its stylesheet, an image (404) and a `fetch`, each with an id, a resource type, the status, the MIME type and headers |
| `_webViewWebProcessDidBecomeUnresponsive:` / `…Responsive:` | no | Fired when a key press waited on a page busy in a loop, and again when it came back |
| `_killWebContentProcessAndResetState` | no | Ended the page's process (the terminate hook then fired) |
| `_webView:didReceiveConsoleLogForTesting:` with the configuration's `_setShouldSendConsoleLogsToUIProcessForTesting:` | no | The switch ended the page's web process at once: no usable console hook |

## 3. Design

### 3.1 A crashed page

- On `webViewWebContentProcessDidTerminate:` ompi sends omp a `failed` event ("The page's web
  process ended; ompi loaded it again") and reloads the page once, as Safari does.
- A second crash within a minute leaves it blank and says so in the event; omp's next call on it
  fails with that message instead of a timeout.
- The page's sidebar tab shows it as it shows any page; nothing else is drawn (reference level:
  the page itself is the place).

### 3.2 The network log

- Each page's view gets ompi's resource-load delegate (W55.D1). Its three callbacks become
  `request`, `response`, `requestFinished` and `requestFailed` events with the load's id, the
  frame (main or not), the method, the headers and the status, in omp's shapes (§2.2).
- The welcome lists `network` when the delegate could be set (`respondsToSelector`), so an
  older or changed WebKit falls back to today's behaviour.
- The id-less navigation `response` goes when the native log runs, so the page's own load
  isn't counted twice.
- Bodies stay out: omp's native log reads none.

### 3.3 A page that hangs

- The private responsiveness callbacks set a flag per page, and ompi's own check does too (§6);
  `state` answers `responsive` with it.
- An op carrying `failUnresponsive: true` on a page flagged unresponsive fails at once with
  kind `unresponsive`.
- `goto` and `reload` on an unresponsive page end its process first
  (`_killWebContentProcessAndResetState`), then load.
- The welcome lists `responsive` only when all three are there.

### 3.4 The console

WebKit has no console hook ompi can use (§2.3). Two ways (W55.D2):

- **Leave it to omp's script** (as Tern does): no change.
- **ompi's own relay**: a script at document start in the page's world posts each console call
  and uncaught error to ompi, which lists `console`. It catches what runs before omp's script,
  but the page can see it as it sees omp's.

## 4. Decisions (proposed, waiting for the user)

| # | Question | Proposed | The other way |
|---|---|---|---|
| W55.D1 | WebKit's private calls for the network log and a hung page | Use them, each checked before use; without one, its capability isn't listed | Public calls only: the crash recovery alone |
| W55.D2 | The console | Leave it to omp's script, as Tern does | ompi's own relay in the page's world, listing `console` |
| W55.D3 | A crashed page | Reload once by itself and tell omp; a second crash within a minute stays blank | Stay blank and tell omp; omp or the user reloads |
| W55.D4 | Headers in the network log | Request and response headers as WebKit gives them | URL, method and status only |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W55.0 | The probe of §2.3 (done 13 December); with the dev build: whether the delegate's events arrive for frames, redirects and service workers, and what a cached load reports | §6 |
| W55.1 | Crash recovery | The dev build: a page's process killed through the socket, the reload and the `failed` event; a second kill leaving it blank |
| W55.2 | The network log, `network` in the welcome | The socket against a local page with a stylesheet, an image that 404s, a fetch and a redirect; a real omp's `requests`, HAR and `waitForResponse` |
| W55.3 | A hung page, `responsive` in the welcome | A page looping: `state`, a fast `unresponsive` failure, `reload` bringing it back; through a real omp |
| W55.4 | README, the catalog | The full checks |

**Not in W55:** the `dom` capability (omp's page reads done by the engine; a large piece of its
own); omp's own-browser features (`identity`, `fileAccess`, looking like a normal browser);
ompi's browser on Windows; response bodies.

## 6. Findings

§2.3 is W55.0's probe. With the dev build, driven through ompi's browser socket:

- **Welcome:** `{"ops":["browser","network","responsive"]}`.
- **Network log:** a page with a stylesheet, a missing image, two `fetch`es (one redirected)
  gave a `request`, `response` and `requestFinished` for each, the page's own marked `main`, with
  `Sec-Fetch-Dest` in the request headers (`document`, `style`, `image`, `empty`). The redirect
  arrives as one load whose response has the final URL. Through a real omp (gemma, eval):
  `tab.requests()` listed `document 200 /`, `stylesheet 200 /a.css`, `image 404 /missing.png`,
  `fetch 200 /api` (before W55 only the `fetch`), and `waitForResponse("/api")` resolved with 200.
- **Crashes:** the page's web content process killed: a `failed` event ("ompi loaded the page
  again"), then `loaded`, and reads worked. Killed again within the minute: the "left it blank"
  event, and a read failed with kind `failed` and the message; `goto` brought it back.
- **A page that hangs, changed from §3.3.** WebKit's own check runs only when input waits on the
  page, and the input that starts it reaches the page: a key release did (the page saw the key), a
  modifier change, a mouse move and a scroll didn't start it. So ompi checks by itself: an op on the
  page still waiting after 1.5 s sends a trivial script to omp's isolated world, and if that isn't
  answered 1.5 s later the page is unresponsive until it is. With a page looping for 30 s and a
  read waiting on it: `state` said `responsive: true` at 1.6 and 2.6 s, `false` at 3.6 s; a read
  with `failUnresponsive` failed with kind `unresponsive` in 0 ms; `reload` ended the process and
  the page answered 1.5 s later. WebKit's private callbacks still set the flag when the user's own
  input waits on the page.
- The read that was waiting when `reload` ended the process failed with WebKit's "JavaScript
  execution returned a result of an unsupported type": an odd message, on a call omp has already
  given up on.
- Port 8797, first used for the test page, was held by another program; the tests moved to 18797.
