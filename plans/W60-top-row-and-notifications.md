# W60 — The top row's buttons, notifications in ompi, and a lighter Home — plan

Written 13 December 2026. Status: decisions agreed as proposed on 13 December; built the same day
(W60.1–W60.4), seen in the e2e harness (§6).
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space".
Asked for by the user on 13 December, after trying W58's tabs. Their words, as sent:

> the plus button should be stickied on the right. Left to the button should be a chevron down
> icon dropdown, whereas the dropdown shows all opened tabs and lets me close all of them or close
> one of them. There should also be some padding of the stickied container so the left and right
> space looks consistent.
>
> You know what? better idea:
> The left of the tabs should have home icon button, search icon button, and plus icon button
> stickied, whereas the right stickies a gear icon button, and a notifications icon button. (When
> a session is finished or a session has an update, you'd send a system notification, yes? In
> addition to that, also send a notification in-app. System notification is for when the app is
> not focused. But there can be an option to enable or toggle both)
>
> For the Home page, remove the composer in the home page, and add a button right of the filter
> projects input bar as open project/folder-as-project.
>
> Have we implemented the projects model yet or no? If yes then the sidebar needs change.

## 1. What it is for

- **The ways in sit by the tabs.** Home, Search and a new session are at the tabs' left; Settings
  and the notifications at their right. They stay put while the tabs scroll between them.
- **Knowing what other sessions did, inside ompi too.** A session that finished, or that waits
  for an answer, says so in ompi while ompi is in front, and with a system notification while it
  isn't. Both can be turned off.
- **Home shows the projects.** It starts nothing by itself: the composer goes, and opening a
  folder as a project sits by the projects.

## 2. What there is

- **The top row** (`TopTabs.vue`, W58 §3.2): from the panel's left edge to the window's right,
  the tabs in one scrolling row whose ends fade, then a `+` that opens Home (⌘T) at the row's end,
  scrolled away with the tabs when they are many. With the left sidebar folded the row starts after
  the window's buttons (68 px); on Windows it leaves 140 px for them at the right.
- **The left sidebar's top** (`AppSidebar.vue`): New session (⌘N), Search (⌘K), Home (⌘T), then
  the projects; Usage and Settings (⌘,) at its foot.
- **Notifications** (`useNotifier.ts`, `utils/notify.ts`, Settings › Notifications): a system
  notification when a session needs an answer, or finished its turn (off at first), unless it is
  the session in front with ompi in front. So today one comes while ompi is in front too, for a
  session in another tab. A session that finished unseen says "Finished" in the sidebar until
  opened (W48), kept until ompi quits. Nothing is listed anywhere.
- **Home** (`EmptyTab.vue`): a greeting, a composer that starts a session in a picked project,
  the projects as cards with "Filter projects" past a few, recent conversations. With no project
  at all, "Open a folder…" in the composer's place.
- **Projects** (W56): built. A project is its folder and the folders added to it, each with
  tags; the sidebar groups sessions by project as before, and Folders… is in a project's menu.

## 3. Design

### 3.1 The top row

```
┌[⌂][⌕][+]│ Drive hub fix ·  Plan README ·  Settings ·  …fade…│[🔔•][⚙]┐
```

- **Left, kept in place:** Home (⌘T), Search (⌘K, the palette), New session (⌘N, as the
  sidebar's: the project in front, else the last used). Icon buttons, each with its name and keys
  on hover.
- **Middle:** the tabs as now, scrolling and fading between the two groups. The `+` at the row's
  end goes: Home and New session are at the left.
- **Right, kept in place:** Notifications (a bell, with a dot while something is unread) and
  Settings (⌘,).
- **Even room:** each group has the same inset from the row's edge and the same gap to the tabs
  (8 px), and the tabs' fade starts after the gap, so both ends look alike. With the left sidebar
  folded the left group moves right of the window's buttons; on Windows the right group stays
  left of them.
- The buttons are quiet like the tabs: dimmed icons, no boxes until hovered.

### 3.2 Notifications

**When.** The two moments there are today, for a session other than the one in front:
a session **needs your answer** (a question or an approval), or **finished its turn**.

| ompi | What happens |
|---|---|
| In front | In ompi: a quiet notice at the window's top right for a few seconds, with Open; and a line in the notifications list |
| Behind another app, or minimised | A system notification, as now; and a line in the list |
| The session is the one in front, ompi in front | Nothing: the conversation shows it |

**Settings › Notifications** gets two switches above the two moments:

- "In ompi" (on): the notice while ompi is in front.
- "System notifications" (on): while ompi is behind.

The moments' switches stay as they are ("needs your answer" on, "finishes its turn" off) and say
which moments come at all. The list keeps a line whichever way it was said.

**The list** (the bell): newest first, up to 50 while ompi runs. A line: the session's title, what
happened ("needs your answer", "finished its turn"), how long ago, unread in bold. A click opens the
session and reads the line; opening the session another way reads its lines too. At the foot,
"Mark all read" and "Clear". Empty: "Nothing yet."

### 3.3 Home

- The composer goes, and with it the project picker. The greeting stays as the page's title.
- Right of "Filter projects" (or where it would be, with few projects): **Open a folder…**, which
  opens the system's picker and makes the folder a project, as the sidebar's "Open a folder…".
- A session starts from a project's card (its latest session, or a new one), from New session in
  the top row, or from a project's menu.

### 3.4 The sidebar

- Its top three rows go: New session, Search and Home are in the top row. Settings goes from its
  foot for the same reason; Usage stays.
- The projects start at its top, under the window's buttons.

### 3.5 What shows, and at which level (`AGENTS.md`)

| What | Level | Where |
|---|---|---|
| Another session needs an answer | Needs the user | The notice (ompi in front) or the system notification; the tab's dot as now |
| Another session finished | Reference, said once | The notice or the system notification, if that moment is on; "Finished" in the sidebar as now |
| The list | Reference | Opened from the bell |
| The bell's dot | Reference | Only while a line is unread |

## 4. Decisions (agreed as proposed, 13 December)

| # | Question | Proposed | The other way |
|---|---|---|---|
| W60.D1 | The open tabs' dropdown (your first idea: a chevron listing the tabs, close one or all) | Dropped for the better idea; the tabs' own menus close one, the others, and the strip scrolls | Kept, as a chevron right of the tabs, before the bell |
| W60.D2 | The notice in ompi | A Nuxt UI toast at the top right, a few seconds, with Open; "needs your answer" stays until dismissed or opened | Only the bell's dot and the list, nothing popping up |
| W60.D3 | Both at once | Never: in front it's ompi's notice, behind it's the system's. Each has its switch | A third switch to send a system notification while ompi is in front too |
| W60.D4 | The list across launches | Kept while ompi runs, as "Finished" is | Saved, the last 50 |
| W60.D5 | The sidebar | §3.4: the rows the top row now holds go; the projects start at its top | Rows kept; or another change you meant by "the sidebar needs change" (say which: a project's folders under it, its tags, something else) |
| W60.D6 | New session's project | The project in front, else the last used, as the sidebar's | A small menu to pick the project each time |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W60.1 | The top row's two groups, even room, the `+` gone; the sidebar's rows gone | The harness: each button, folded sidebar, a narrow window; Windows' inset by its CSS |
| W60.2 | Notifications: the list, the bell, the notice, the two switches; `notificationFor` split into what is said where | Tests on the rules (in front, behind, the session in front, each switch); the harness: a session finishing in another tab |
| W60.3 | Home without the composer; Open a folder… by the filter | The harness |
| W60.4 | README, the catalog, the sidenote | The full checks |

**Not in W60:** notifications for anything but the two moments (an update of ompi, a job ending,
omp's own reports); grouping lines by session; sounds.

## 6. Findings

**Built.**

- The top row (`TopTabs.vue`): the two groups, each 8 px from the row's edge, the tabs' 14 px fade
  after them; the `+` gone. Home and Settings are lit while shown.
- New session is one function now (`newSessionHere` in `useTabs.ts`) for ⌘N and the top row; with
  no project at all it opens the system's picker (before, ⌘N opened Home, the sidebar's row the
  picker).
- Notifications: `notificationFor` (`utils/notify.ts`) says what and where (`show`: in ompi, the
  system's, or neither when that switch is off), with tests; `useNotifier.ts` keeps the list,
  shows the notice (a toast; a question's stays until opened or dismissed, and goes when its session
  is opened) or sends the system notification. Settings › Notifications has "In ompi" and "System
  notifications" (both on), in its search too.
- Toasts start under the top row (36 px), so none covers the bell; on Windows as before.
- Home (`EmptyTab.vue`): the composer and the project picker gone; Open a folder… right of the
  projects' filter, in place of the dashed card at the grid's end (one way in, not two).
- The sidebar (`AppSidebar.vue`): New session, Search, Home and Settings gone; Usage stays.

**In the e2e harness:**

| Done | What happened |
|---|---|
| Opened | The top row: ⌂ ⌕ + at the left, the tabs fading between, 🔔 ⚙ at the right over the strip's column; the sidebar starts with the projects |
| Home | Lit; Home without the composer: the greeting, "Projects 1" with Open a folder… at the right, Recent |
| Search | The palette |
| Settings › Notifications | The two new switches over the two moments |
| "When a session finishes its turn" on; a prompt in one session, then Home | "Write a short poem… Finished its turn." with Open at the top right, under the row; the bell's dot; the sidebar's "Finished" |
| The bell | The line, unread, "now"; Mark all read, Clear |
| The line | Opened the session; the bell's dot gone |
| + | A new session in the project in front |
| The left sidebar folded, 760 px wide | The left group right of the window's buttons (68 px) |

- **Not seen:** a system notification (the harness has no window to leave); a question's notice
  (gemma asked none); Windows; the native window.
