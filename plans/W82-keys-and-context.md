# W82 — omp's keys, and making room in the context

Written 23 December 2026. Status: agreed, and built the same day (§9). Follows [omp's browser](W34-browser-pip.md), [faults from use](W81-faults-from-use.md) and [session controls](W72-queue-and-session-control.md).

**Keep every key omp presses inside its page, make the rest of its shortcuts work, and choose how a conversation makes room.** The two halves don't depend on each other. W82.0 comes before both.

## 1. What was found

On 23 December a test copy of ompi got the key events omp sends for `tab.press`. The page used Nuxt UI's real `defineShortcuts` with 61 shortcuts, a CodeMirror editor, fields and a frame.

**The test asked macOS to log the user out.** ⌘⇧Q was sent to a page that didn't use it, and the logout question came up on the Mac. The user cancelled it. The test copy also closed twice after ⌘Q. omp can do both today.

| Tried | Result |
|---|---|
| `defineShortcuts`: ⌘K, ⌘⇧P, ⌘/, ⌘Enter, ⌃K, ⌥K, ⌥1, ?, Esc, arrows | 58 of 61 fire, in a few milliseconds |
| Two keys in a row (`g-d`), up to 600 ms apart | 15 of 15 |
| In a field: only shortcuts with `usingInput` fire | Right |
| CodeMirror: comment, indent, move and copy a line, undo, redo, find | All work |
| A shortcut the page takes that a browser also has (⌘R, ⌘T, ⌘W, ⌘F) | The page gets it |

So an app's own shortcuts mostly work. What doesn't:

| Fault | Cause |
|---|---|
| **A key the page doesn't take can reach ompi's menu and macOS** | See §2 |
| ⌘⇧P failed 20 of 20 times on a page that is slow to answer | ompi waits for one key and counts ⌘ and ⇧ as keys, so it takes the keyboard away before P |
| `Insert`, `F13` and up, and the menu key do nothing, without an error | ompi drops them |
| `/ . , [ ; ?` and other signs arrive with the A key's `code` | ompi knows the codes of letters and digits only. `defineShortcuts` doesn't read `code` for signs; games and some editors do |
| ⌘A and ⌘X in a frame did nothing | ompi looks at the last key of the page around it, not the frame's |
| Between omp's presses a script reads the caret as 0. During the press it is right | Not known. Probably the page losing the keyboard |
| ⌘R, ⌘[ and ⌘] do nothing when the page doesn't take them | ompi's browser has no shortcuts of its own |

The third shortcut that failed, `space`, is Nuxt UI's: it matches the key as `" "`, not by that name.

**Context.** Your saved sessions hold 345 compactions, in 44 sessions since October. The middle one started at 700k tokens and ended at 47k. 326 used the provider's own method, 15 snapcompact, 4 a plain summary. ompi offers one way, with a note. The rest has to be typed.

## 2. W82.0 — No key of omp's leaves the page

WebKit hands a key the page didn't take back to the app. W81 stops it at the page's view. **Probably** the app asks its menu before that view when ompi isn't in front, and the Apple menu holds Log Out. This is read from the code and what happened, not proven.

Two locks, each enough alone:

- **System shortcuts are refused before a key event exists.** ⌘Q, ⌘⇧Q, ⌘⌥⇧Q, ⌃⌘Q, ⌘⌥Esc, ⌘H, ⌘⌥H, ⌘M, ⌃⌘F, ⌘Tab, ⌘Space, ⌃ with an arrow, and the screenshot keys. omp gets an error: macOS keeps this key. No page in a normal browser gets them either.
- **Everything else stops at the app's entrance.** ompi drops a key of omp's that comes back, before any window or menu sees it. Your own keys aren't touched.

A chord counts however omp sends it: at once, or with ⌘ held down over several calls.

**How it is tested without your Mac at risk:** no system shortcut is ever sent, not even after the fix. The refusal is a plain function with unit tests. The second lock is tried with a harmless shortcut on a menu item that only the test copy has; if that item ever fires, the lock leaks.

## 3. W82.1 — The rest of omp's shortcuts

- **Count the key, not ⌘ and ⇧**, so a slow page still gets its shortcut.
- **Right codes for signs**, on the US layout as omp's other browsers do.
- **Send `Insert`, `F13` to `F20` and the menu key.** A key ompi can't send is an error.
- **In a frame**, look at the frame's own last key.
- **The caret:** find the cause first. If the fix costs W81's keyboard rule, it stays as it is and is written down.
- **The browser's own shortcuts**, only when the page doesn't take them: ⌘R and ⇧⌘R reload, ⌘[ and ⌘] go back and forward. Tabs, address bar and zoom have no counterpart in ompi's browser, so those keys stay without effect.

omp isn't told which shortcuts an app has. It reads them in the app's code or menus, as now.

## 4. W82.2 — Make room

**Session › Context** gets one button, **Make room…**, in place of the separate Compact section. It opens a small form:

- **Summarise** (chosen first): what to keep, and how. How is **Automatic**, or one of the methods this session's omp offers, each with a line on what it does. The note is off for the two methods that refuse one.
- **Drop without summarising:** tool output, pictures, or thinking. No model call. It says that the conversation keeps showing them, and that omp can get back only tool output.

Then:

- **During a turn** the button reads **Make room after this turn**. The live line shows it waiting, with a cross to cancel. It doesn't survive a reload.
- **The live line's “Context 85%”** opens the form. It appears only when context is close to compacting, as now.
- **What was freed** shows as compaction does today: a line in the conversation with before and after.

Levels: the waiting one is live, the rest is reference.

**A fault this fixes:** a note that starts with a method's name, such as “handoff notes”, is read as the method today.

## 5. W82.3 — When it compacts by itself

Settings › omp settings › Context gets the four that change what you notice. They exist among the raw settings today:

| Setting | omp's default |
|---|---|
| Methods, in the order to try | Provider, snapcompact, handoff, spotlight, shake, small model, summary |
| Recent messages kept as they are | 20k tokens |
| Compact while idle: from what size | 200k tokens |
| Compact while idle: after how long | 5 minutes |

## 6. Decisions

| ID | Proposed | The other way |
|---|---|---|
| W82.D1 | W82.0 is built first and can ship alone | With the rest: until then omp can quit ompi or ask to log you out |
| W82.D2 | System shortcuts are refused, also for a page that defines one | Let the page try: one leak is a logout |
| W82.D3 | ⌘R, ⌘[ and ⌘] work as in a browser | Leave them: omp has `tab.reload()` and `tab.back()`, and headless Chromium does nothing either |
| W82.D4 | Methods are listed with plain descriptions, Automatic first | Automatic only: simpler, but the reason to come here is that automatic didn't suit |

## 7. Order and checks

| Phase | Done when |
|---|---|
| W82.0 | Unit tests refuse every listed chord, at once and held. The test copy's menu item never fires: in front, behind, hidden, on a blank page, and after 50 presses in a row. The user's own ⌘ keys work as before, tried by the user |
| W82.1 | The 61 shortcuts, the editor, the slow page and the frame again, with §1's faults gone. No system shortcut among them |
| W82.2 | Each method and each drop in a real session with a scripted model; during a turn, cancelled, failed, and with a note that starts with a method's name; 780 px wide |
| W82.3 | Each setting is written, read back and reset |

**Order:** W82.0, W82.1, W82.2, W82.3.

**Risk:** the lock at the app's entrance sits in front of every key you press. It lets everything through except events ompi made itself, told apart by the time stamp W81 already keeps.

## 8. Left out

- **Which shortcuts a page has, listed for omp or for you.** Pages don't tell a browser.
- **⌥ letters as a Mac types them.** omp's ⌥K arrives as “k”, yours as “˚”. An app that compares the letter would work for omp and fail for you. Nuxt UI doesn't.
- **What each file uses in the context, thresholds per model, compactions counted.**
- **To-dos changed by agents, shown live.** Still in the backlog.
- **Windows.** omp's browser in ompi is macOS only. The context half works there.

## 9. Results and limits

**Keys stay in the page.** The test copy had a menu of its own, holding harmless items only. With the second lock switched off, 12 of 60 presses sent at once reached that menu, and so did a key whose page closed while it was thinking. With it on, none did, in front and behind another app, over more than a thousand presses. System shortcuts were never sent: unit tests hold that part.

**Shortcuts.** All 59 tried in Nuxt UI's `defineShortcuts` fire (the plan's list, without the system ones and with the menu key), in 11 ms at most. On a page that takes 0.3 s for each of ⌘ and ⇧, ⌘⇧P arrives 10 times of 10.

| Found while building | Now |
|---|---|
| The caret read as 0 because WebKit clears a page's selection when it loses the keyboard. Text omp had selected was lost to a toolbar button too | ompi takes the keyboard back without telling the page, except in a password field. Pages no longer hear a blur and a focus around each key either |
| A move over a frame arrived, but omp got an error after 1.4 s (a fault of W81) | Frames report their own moves. 2 to 4 ms |
| omp now writes its report of a compaction with another arrow, so ompi showed it a second time, raw | Known in both forms |
| After compacting, the header and the live line kept the old figures until the next turn | Read again at once |

**Make room.** As planned, with a scripted model: dropping thinking and tool output, no pictures to drop (dropping one was tried with omp alone), Automatic, Summary with a note that starts with “handoff”, a handoff that fails, Stop, during a turn, taken back, after a reload, and 780 px wide. Dropping old tool output took 115k to 30k tokens. “After this turn” doesn't wait for background jobs, which may run for hours.

**Settings: two, not four.** The two about compacting while idle would do nothing in ompi, whose sessions never do that (W35.D5). The switch for it was there already without saying so. It now says that it is for omp's own terminal.

**Not checked:** your own ⌘ keys after this change, the provider's own method (326 of your 345) from the new form, Spotlight and Key turns, Windows.

- A page sees `Insert` under WebKit's name for its place, `Help`, and the menu key with none. Their `key` is right.
- While the page isn't told that it lost the keyboard, its caret keeps blinking next to yours.
