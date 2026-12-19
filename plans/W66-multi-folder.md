# W66 — Several folders, one clear place — plan

Written 19 December 2026. Status: built 19 December; the decisions in §4 agreed as proposed. Seen
in the e2e harness with a real omp (§6); not seen in the native window or on Windows.
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space".
Follows W56 (a project holds several folders) and W63 (projects are records). Agreed with the user
on 19 December, after three reports of the same kind: the terminal ignored the project's other
folders, an `@` mention of another folder's file wasn't a chip, and the header's branch didn't say
whose repository it was.

## 1. What it is for

In a project of several folders, the user knows which folder a thing is in and which folder an
action will change, where they are looking, without opening another panel.

A project of one folder looks exactly as it does today. Nothing in this plan shows for it.

## 2. What there is

W56 and W63 made several folders work. Each view was then fitted to them by itself, so each names
and picks folders in its own way.

| Where | Today | What goes wrong |
|---|---|---|
| A folder's name, everywhere | Its last part (`baseName`): the Git view's picker, the terminal's picker, Open in, the header's branch, the Session view | Two folders with the same last part (`hub/app`, `kit/app`) read the same; only a second line or a tooltip tells them apart |
| The `@` list (`Composer.vue`) | A file in the main folder shows its path from that folder; one in another folder its whole path, and the row cuts the path from the end | The part that differs is the part cut off |
| The `@` list's changed dots | Read from `git.status`, which answers for the Git view's repository alone | Changed files of the other repositories have no dot, and which ones do depends on a picker in another panel |
| A mention's chip (`MentionChip.vue`) | The file's last part | `strings.ts` of two folders are two equal chips |
| Changed files (`ChangedFiles.vue`) | Each path from whichever folder holds it, in one flat list | `src/index.ts` twice, with nothing saying whose; a folder inside another of the project's folders is matched to the first that fits, not the nearest |
| Tool rows and approvals | The path as omp sends it | Not looked at yet with a second folder (W66.0) |
| A review's findings (`ReviewBlock.vue`) | Paths joined to the last repository the Git view read | A finding in another repository may open the wrong file (W66.0) |
| Which repository Git works on | Chosen in the Git view alone; the header's branch now names it (19 December). Kept while ompi runs | Changing it means opening the Git view; lost when ompi restarts (W66.0 to confirm) |
| Which folder a terminal is in | The terminal's own picker | A terminal's tab doesn't say its folder |
| The Session view's Folders | Each folder's name and tags | Nothing about its repository: branch, changes, whether it is one |
| The other repositories' changes | Seen only by picking each in the Git view | Work left uncommitted in a folder nobody looked at |

## 3. Design

### 3.1 One name for a folder

- A folder of a project is named by its last part. When two of the project's folders share it,
  each takes as many of the parts before it as tell them apart (`hub/app`, `kit/app`).
- One function gives the names for a project's folders, and every view uses it. The main folder is
  marked as the main one wherever the folders are listed.
- One small component draws a folder's name: its whole path and its tags on hover, and one menu
  everywhere: Show in Finder, Copy path, Open a terminal there, Show in Git (a repository), Open
  in…. So any place that names a folder is also a way to its terminal and its repository.
- Text only, in the theme's colours (W66.D1).

### 3.2 One way to say where a file is

- A file in the main folder shows as today: its path from that folder.
- A file in another of the project's folders shows the folder's name, then its path from that
  folder: `library › src/strings.ts`. Never a whole path where a name will do; the whole path stays
  on hover and in Copy path.
- A file in none of them shows its whole path, the home folder as `~`, as today.
- A folder inside another folder of the project: the nearest one holds the file.
- One function gives the folder and the rest of the path. It is used by the `@` list, mention
  chips, tool rows, approvals, changed files, review findings and the links into Git.

### 3.3 The conversation and the composer

- **The `@` list:** a row from another folder shows that folder's name before the file's place in
  it. Changed dots count every repository of the project, not the one the Git view shows.
- **A mention's chip:** the file's name, with its folder's name when it isn't the main one.
- **Tool rows:** the subject follows §3.2, so an edit in the library says `library › …`.
- **Approvals:** a card for a file in another of the project's folders names that folder. "Outside
  the workspace" stays for paths in none of them.
- **Review findings:** opened in the folder they are in (if W66.0 finds they aren't).

### 3.4 Changed files

- Changes in one folder: the list as today.
- Changes in several: grouped by folder, each group under the folder's name with its count, folding
  on a click, the main folder first (W66.D5).

### 3.5 Which repository Git works on

- The header's branch already names the repository. Its list gets the project's other
  repositories at the top, each with its branch and its count of changed files; choosing one moves
  the Git view to it. So the repository can be changed without opening the Git view (W66.D2).
- The Git view's picker shows the same rows: name, branch, changes.
- The choice is kept with the session, so it is the same after ompi restarts.
- Git › Changes, when another repository of the project has changes, says so in one quiet line
  under its list: "Also changed: library (3)". A click goes there.
- Each view keeps its own folder: looking at another repository doesn't move the terminal
  (W66.D3). The folder's menu (§3.1) is the way from one to the other.

### 3.6 The folders, in one place

- The Session view's Folders becomes the reference for the project's folders: each with its name,
  the main mark, its tags, and for a repository its branch, its changed files and whether it is
  ahead or behind; "not found" for a missing one.
- Read when the part is open, and when the window comes back to the front, in one call for all the
  folders. Nothing is read while it is folded: the changes list once made the whole app lag (W45).
- The same call feeds §3.3's dots and §3.5's rows.
- A terminal's tab says its folder when it isn't the main one.

### 3.7 What shows, and at which level (`AGENTS.md`)

| What | Level | Where |
|---|---|---|
| The folder a file is in | In the conversation | The file's own row, chip or card |
| The repository Git works on | Reference | The header's branch, the Git view's picker |
| Another repository has changes | Reference | One line in Git › Changes; the rows of §3.5 |
| The folders and their state | Reference | The Session view's Folders, folded |
| A folder added, removed or missing | In the conversation | One row, as W56 |
| Nothing | Live | The live line doesn't change |

## 4. Decisions (agreed as proposed, 19 December)

| # | Question | Proposed | The other way |
|---|---|---|---|
| W66.D1 | How a folder is told apart | By its name, made unique (§3.1), in text | A colour or letter per folder, drawn beside every file. Faster to scan, but one more colour system beside the theme's, and it means nothing in a project of ten folders |
| W66.D2 | Where the repository is chosen | The header's branch list and the Git view, kept with the session | The Git view alone, as now |
| W66.D3 | One folder in focus for every view | No: Git, the terminal and Open in each keep their own, with a menu from one to the other | One "current folder" that all three follow. Less to learn, but looking at a repository would move the terminal |
| W66.D4 | A file in the main folder | Shown bare, as today; only other folders are named | Every file named with its folder once the project has several. Even, but longer on every row |
| W66.D5 | Changed files in several folders | Grouped by folder | One flat list, each path with its folder's name |
| W66.D6 | Where a session starts | Always the main folder (W63.D4 stays); the new session's page and the header say which it is | A "Start in" choice among the project's folders. The bridge and omp's prompt call the first folder the working folder, so this is a change of its own |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W66.0 | With a real omp and a project of two repositories: how omp spells paths of the second folder in tool calls, results, approvals and changes; whether a review's finding there opens the right file; whether the Git view's repository survives a restart; two folders with one last part; a folder inside another | §6 |
| W66.1 | The names and places: the two functions (§3.1, §3.2) with tests, the folder's component and menu, and every picker and list that names a folder using them (the Git view, the terminal, Open in, the header, the Session view, the project's dialog and tooltips) | Tests: two folders with one last part, three with two, a nested folder, Windows paths. The harness with `hub/app` and `kit/app` |
| W66.2 | The conversation and the composer: the `@` list, chips, tool rows, approvals, review findings; changed files grouped | The harness: a mention, an edit and an approval in the second folder each name it; `src/index.ts` changed in both shows in two groups |
| W66.3 | Git: the one call for every folder's state, the repositories in the header's list and the Git view's picker, the choice kept, "Also changed", the Session view's Folders, the terminal's tab | The contract test for the call. The harness: the repository changed from the header with the Git view closed, the same after a reload; a change in the other repository said in Changes |
| W66.4 | README, the catalog, the sidenote on projects, the roadmap | The full checks |

**Not in W66:** a session that starts in another of the project's folders (W66.D6's other way); a
colour per folder; one commit across several repositories; tags to filter by; a project's page of
its own with activity (`workspace-refinements.md`).

## 6. Findings

**W66.0, 19 December** (the e2e harness, a real omp 19.8.2 with gemma; a project "Hub" of two
repositories, `hub/app` the main folder and `hub/library` added; access Ask first):

- **Paths in tool calls** are the model's own: `src/index.ts` for the main folder, the whole
  absolute path for the library (`/var/…/hub/library/src/index.ts`). gemma also tried
  `hub/library/src/index.ts`, which omp resolved against the main folder and didn't find. The rows
  show the path as sent, so a library file reads as a whole path, cut from the end. A row with an
  intent shows the intent instead ("Write new file extra.ts"), with no folder at all.
- **Approvals** show the path as sent: "Change this file? File: /var/…/hub/library/src/index.ts".
  No "Outside the workspace" line: omp counts the added folder as part of the workspace.
- **Changed by omp** listed `src/extra.ts`, `src/index.ts`, `src/index.ts`: the library's and the
  app's `index.ts` read the same. `write`'s result carries the absolute path (`resolvedPath`).
- **Reviews:** with the Git view on the library, Review… → Review uncommitted changes reviewed the
  **app**: omp's `/review` runs git in the session's folder, whatever the Git view shows. Its
  findings would then be joined to the library's root (`ReviewBlock.vue` joins to the repository
  Git last read), so they would open the wrong files.
- **The Git view's repository after a reload:** the library stayed chosen in the bridge (the omp
  process outlives a reload), so the header's branch said `library`, but the Git view's picker said
  `app` over the library's changes. ompi's choice (`gitFolder` in `useSession.ts`) isn't kept, and
  isn't read back from the bridge. After ompi restarts, omp is started again and the choice is gone.
- **The `@` list's dots** come from `git.status`, which follows the Git view: with it on the
  library, the app's changed files lose their dots (from the code).
- **A folder inside another** (from the code): Changed files takes the first of the project's
  folders that holds a file, the main folder first, so a file of a folder nested in the main one
  reads from the main folder.
- **Two folders with one last part** (from the code): every picker names a folder by its last part
  (`baseName`), so `hub/app` and `kit/app` read the same everywhere.
- Not W66's, seen on the way: gemma read the artifacts guide's reply line ("naming the artifact by
  its file name…") as the reply format for a plain `write`.

So, beyond the plan: Review… with the Git view on another repository asks omp to review that
repository, and findings with a relative path are joined to the session's folder, where omp's
`/review` runs (W66.2). The Git view's repository is kept with the session and sent to the bridge
at every start and attach (W66.3).

**As built** (`utils/folders.ts`, `composables/useFolders.ts`, `FolderName.vue`,
`session/side/FolderStates.vue`):

- `folderNames` and `placeIn` name the folders and place a file (§3.1, §3.2), tested with two
  folders of one last part, three that differ two parts up, a nested folder and Windows paths.
- Every folder's state is one shared read per session (`useFolders`): `git rev-parse
  --show-prefix` and `git status --porcelain=v2 --branch -z` per folder through the bridge's
  `git.run`, and the host's `missing_folders`. No new bridge op. The root comes from the prefix, not
  `--show-toplevel`: git spells that resolved (`/private/var/…`), which matched no project path and
  listed the repository shown under "Also changed".
- **Reviews:** omp's `/review` takes a leading folder (since 19.4), so Review… and a commit's
  Review in another repository send `/review "<folder>" …`, quoted for spaces, and ask for findings
  by whole path. In the harness the reviewer was handed the library's diff (`shout`), not the app's.
- "Show in Git" from a tool row, a changed file or a finding first moves the Git view to the
  repository holding the file; "Throw away this file's changes…" works there too.
- The Git view's repository is kept in the tab's target (`gitFolder`) and sent at every start,
  null included, so a process that outlived a reload can't hold another.

**In the harness after the build** (the same project):

- The header's branch list opened with both repositories ("app main 2 changed", "library main 3
  changed"); the Git view's picker said the same; "Also changed: library (3)" under app's Changes
  went to the library, and named app from there.
- After a reload the header and the Git view's picker both said library.
- Changed by omp: "app 1" over `src/index.ts`, "library 2" over `src/extra.ts` and `src/index.ts`.
- Tool rows: "Read library › src/index.ts", "Append export const v = 1 to the specified file ·
  library", "Write new file extra.ts · library"; main-folder rows unchanged.
- The approval card: "Path: library › src/two.ts", the whole path on hover.
- `@index` listed `index.ts src` and `index.ts library › src`, both with a changed dot while the
  Git view showed the library; picking the second put `@library › index.ts` in the composer, and the
  sent bubble's chip read the same, with "3 lines".
- The Session view's Folders: "app Main · main · 2 changed", "library · main · 3 changed".
- **Not seen:** a folder inside another, two folders of one last part (the tests only); ahead and
  behind (no upstream in the harness); the native window; Windows.
