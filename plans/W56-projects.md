# W56 — Projects — plan

Written 13 December 2026. Status: decisions agreed as proposed on 13 December; built the same day
(W56.0–W56.4), seen in the e2e harness with gemma and in the contract tests (§6).
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space".
Asked for by the user on 13 December. The user's words and first answers are in
`sidenotes/projects-and-shell.md` §1 and §5.

## 1. What it is for

The user moves between sessions in different folders because the folders are parts of one piece
of work, and a chat in one needs to look at another. A **project** holds several folders, and a
session in it can read and work in all of them.

Settled by the user on 13 December:

- A folder alone is a project of one. "Project" keeps its name.
- Each folder in a project can carry tags: free words the user types, told to omp as small
  prefilled context ("main", "project tooling", "utils library").
- A tag belongs to the folder's place in one project. The same folder in another project has
  its own tags there, or none.

## 2. What there is

### 2.1 In ompi

- A project is one folder (`useWorkspaces.ts`): its id comes from the path, its name is the
  folder's name and can't be changed, and its sessions are the ones omp stored for that folder.
  A git worktree's sessions list under the main checkout (W16).
- A project's settings hold the access level, a model, per-tool rules and `extraDirs`. Every
  session start already passes `extraDirs` to omp as `--add-dir` (`host.rs`), and the changed
  files already count them (`ChangedFiles.vue`). Nothing in ompi sets `extraDirs`: the wiring is
  there without a way in.
- A conversation without a project can be given a folder: ompi sends omp's `/add-dir` to the
  running session (`NoProjectNote.vue`).
- The bridge adds to the system prompt at each turn's start and sends a hidden message once: how
  a mode and the artifacts' guide reach the model (`ompi-bridge.ts`). ompi talks to the bridge
  through its `/ompi` command.
- The Git view, the branch line, the terminal and `@` mentions each work in the session's own
  folder.

### 2.2 In omp (its source and `omp --help`)

- `--add-dir <dir>`, repeatable: "a workspace directory beyond the working directory". Also a
  setting, `workspace.additionalDirectories`.
- `/add-dir` and `/remove-dir` change a running session's folders and refresh its prompt;
  `/dirs` lists them.
- A session's file keeps its folders in its header. On resume the header's folders and the
  flags' are merged; nothing is taken away.
- For each added folder omp loads its context files (`AGENTS.md`, rules) and puts it in the
  workspace tree the model sees.
- omp has no names or tags for folders.

### 2.3 To find out with a real omp (W56.0)

- What an added folder gives the tools: reading, editing, searching and commands there, and what
  the access level asks about.
- Whether `@` mentions find files in an added folder.
- What a start does with an `--add-dir` that no longer exists.
- Whether ompi can read a resumed session's folders, to remove the ones the project dropped.
- What the system prompt says about the added folders, so ompi's words don't repeat it.

## 3. Design

### 3.1 What a project is

- A project is the folder its sessions start in (its **home folder**) and the folders added to
  it (W56.D1). A project with nothing added is today's project: nothing changes for it.
- Each folder, the home folder too, has tags. The project has a name, the home folder's until
  the user gives it one.
- Stored in the project's settings beside `extraDirs`, which stays as it is: a name, and the tags
  by folder. So the tags are the project's, and the same folder in another project has others.
- A folder can be added to any number of projects, and be a project of one itself.

### 3.2 Making and changing one

- **Folders…** in a project's menu (its row in the left panel, the header's crumb, Settings ›
  Projects) opens a dialog:
  - the project's name;
  - each folder with its path, its tags (typed, Enter or a comma ends one, Backspace removes the
    last) and Remove; the home folder first, marked, without Remove;
  - **Add a folder…**, the system's picker.
- A folder that can't be found (moved, deleted, a disk not plugged in) is marked in the dialog.
  Sessions start without it and say so in a row.

### 3.3 Sessions

- Every session of the project starts with all its folders, as `extraDirs` goes to omp now.
- The project's running sessions follow a change at once: `/add-dir` for a folder added,
  `/remove-dir` for one removed (W56.D6). Each shows as a quiet row: "Folder added: …".
- A session opened again later keeps the folders in its file. One the project has dropped since
  is removed after the start, if W56.0 finds a way to read them; otherwise it stays in that
  session and the plan says so in §6.

### 3.4 Telling omp

- The bridge adds a short section to the system prompt at each turn's start, and sends it once
  as a hidden message when the session starts and when it changes, as a mode is sent:

  ```
  # Project: File drive hub

  This session works in several folders. What the user says each is:
  - /…/hub (the working folder): main
  - /…/md-editor: the Markdown editor the hub uses, source
  - /…/drive-kit: published package the hub depends on
  ```

- A folder without tags is listed with its path alone. A project of one folder with no tags
  adds nothing.
- A change to the tags reaches a running session at its next turn.

### 3.5 What shows, and at which level (`AGENTS.md`)

| What | Level | Where |
|---|---|---|
| The project's name | Reference | The left panel's row, the header's crumb, the tab's tooltip (W58) |
| Its folders and tags | Reference | The Session view, a "Folders" part: each with its tags, Show in Finder, Copy path, Open a terminal there; "Folders…" opens the dialog |
| A folder added, removed or missing during a session | In the conversation | One quiet row |
| Nothing | Live | The live line doesn't change |

### 3.6 What follows the project

| Part | Now | With several folders |
|---|---|---|
| Changed files | Counts `extraDirs` already | Unchanged |
| The Git view | The session's folder | A picker at its head when more than one folder is a repository, the home folder first (W56.D5) |
| The branch line | The session's folder | The home folder's |
| The terminal | Opens in the session's folder | Also "Open a terminal there" on a folder |
| `@` mentions | omp's own search | As W56.0 finds; if omp searches only the working folder, ompi adds the others' files |
| The access level | The project's | The project's, for every folder |
| Worktrees (W16) | The home folder's | Unchanged |

## 4. Decisions (agreed as proposed, 13 December)

| # | Question | Proposed | The other way |
|---|---|---|---|
| W56.D1 | What makes a project | Its home folder, with folders added to it. Today's projects, sessions and settings stay as they are, and `extraDirs` is already wired. Limit: two projects can't have the same home folder | A record of its own with a set of folders. Two projects could share every folder, but ompi must then remember which project each session belongs to, and a session started in a terminal has none |
| W56.D2 | Earlier sessions of a folder added to a project | Stay under that folder's own project | Listed under the project too |
| W56.D3 | Where a project's session starts | Always the home folder | Chosen per session, among the project's folders |
| W56.D4 | Whether a tag means anything to ompi | No: words for the user and omp only | "main" picks the home folder |
| W56.D5 | The Git view with several repositories | A picker in the Git view | The home folder only, the others by terminal |
| W56.D6 | A folder removed while sessions run | Taken from them at once | Stays in them until they end |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W56.0 | The questions of §2.3, with a real omp | §6 |
| W56.1 | The name, folders and tags in the project's settings; the Folders… dialog; running sessions follow a change | Tests on the settings; the harness: a folder added, omp reads a file in it; removed, and it is gone from `/dirs` |
| W56.2 | Telling omp: the bridge's section and message | The contract tests: the system prompt carries it. A model asked "which folder is the editor" answers from the tags |
| W56.3 | The Session view's Folders, the rows, the Git view's picker, a terminal in a folder, `@` mentions if needed | The harness, a project of two repositories |
| W56.4 | README, the catalog | The full checks |

**Not in W56:** tags to pick from, or to filter the left panel by; a session that starts in
another of the project's folders (W56.D3's other way); a project kept as a file to share;
dropping a folder onto a project.

## 6. Findings

**W56.0, with omp 19.6.0** (a throwaway `rpc-ui` client, then the contract tests):

- An added folder's `AGENTS.md` joins the system prompt, and omp lists the folder under
  "Additional workspace directories … Use absolute paths under these roots to
  `read`/`grep`/`glob`/`edit`". What the access level asks for an edit there wasn't tried.
- omp starts with an `--add-dir` that doesn't exist and keeps it in its list, so ompi leaves such a
  folder out at the start (`host.rs`) and says so in a row. `/add-dir` refuses one ("Directory
  does not exist").
- `/add-dir` and `/remove-dir` answer as `command_output`; the bridge does the same with the
  session manager (`addWorkspaceDirectory`, `removeWorkspaceDirectory`,
  `refreshBaseSystemPrompt`), which `project.set` uses, so a running session follows a change
  without a slash command in its conversation. The resumed session's folders are read there too:
  the ones the project dropped (`dropped` in its settings) are taken out after the start.
- omp's own `@` list searches the working folder alone; ompi's (`files.find`) now also searches
  the added folders, by their whole paths.
- omp has no names or tags for folders: the bridge adds the project's words to every system prompt
  and sends them as a hidden message, once per session and at each change. A change is a
  `custom_message` `ompi-project` with the folders added, removed and not found, which ompi draws
  as rows.

**In the e2e harness** (a real omp, gemma; the harness's folder picker gives a `library` folder
beside the workspace when a folder is added to a project):

- Folders… from the project's row: renamed it "Drive hub", added `library`, tagged the workspace
  "main" and the library "utils library", "shared strings", "published package". The sidebar, the
  header and Settings › Projects show the name; the Session view lists both folders with their
  words.
- Removing the library and adding it back while the session ran drew "Folder removed: …" and
  "Folder added: …" in the conversation.
- Asked "Which folder did I describe as main? Full path only.", gemma answered the workspace's
  path; asked which is the utils library, the library's.
- `@strings` listed the library's `strings.ts` by its whole path.
- "Open a terminal there" on the library opened a terminal named `library`; `pwd` printed its
  folder.
- With the library a repository too, the Git view showed a picker; choosing `library` showed its
  repository (one new file, no commits yet).
- With the library moved away, the dialog marked it "not found".
- Found and fixed on the way: Enter in a tag field saved the dialog (it was a form's submit); a
  "Folder added" row drew as "Moved to …"; the header's crumb wrapped a name with a space; a
  folder's name gave way to long tags in the Session view.
- **Not seen:** the native window; a session started with a missing folder (its row, from the
  contract test only); Windows.
