# W63 — Projects the user makes — plan

Written 14 December 2026. Status: built.
Direction: interface first, commands second (`AGENTS.md`), and its rule "What earns space".
Asked for by the user on 14 December, correcting W56:

> Okay, I think you got my idea of a project wrong.
>
> In order to start working, people have to create a project -- and the project needs to select
> at least one folder to start. Otherwise use the No Project thing for one-off stuff. Sidebar shows
> projects instead of folders -- and projects can be edited to include more folders and etc.
> Corresponding "@"s and context and etc. will also include the projects' folders.

## 1. What it is for

A project is something the user makes, not something a folder is. It has a name and at least one
folder, and more can be added. The sidebar lists projects. Work happens in a project, or, for
one-off things, in No project.

## 2. What there is (after W56)

- **A project is a folder** (`useWorkspaces.ts`, W56.D1): every folder omp has a session in shows
  as a project by itself, plus the folders opened with "Open a folder…". Its id comes from the
  path (`workspaceId`), its settings (access level, model, rules, added folders, tags, name) are
  stored by the path. Folders added with Folders… are `extraDirs` of that folder's project.
- **Sessions are sorted by folder**: omp keeps sessions by their working folder; a session lists
  under the project whose folder it started in (a git worktree's under its main checkout, W16).
- **What a session of a project gets** (W56): every folder as `--add-dir`, the folders' tags in
  omp's prompt, `@` searching every folder, the Git view picking among them, a terminal in any.
  These stay; what changes is where a project comes from and which sessions are its.
- **No project** (W23): a conversation in an empty folder of its own. Unchanged.
- The ways a folder becomes a project today: "Open a folder…" (the sidebar's foot, Home, the
  header's project list), dropping a folder on the sidebar, and simply having a session there.

## 3. Design

### 3.1 A project

- A **record** ompi keeps: an id of its own, a name, its folders in order (each with its tags),
  and the settings a project has now (access level, model, rules).
- **At least one folder.** The first is the **main folder**: sessions start there, and its
  `AGENTS.md`, rules and skills are the session's own; the others are added (`--add-dir`), as W56
  did. Folders can be reordered, so any can become the main one.
- The same folder can be in several projects, with other tags in each (W56's settled rule).

### 3.2 Making one

- **New project…**: a dialog with the name (filled with the first folder's name until typed),
  the folders (Add a folder…, the system's picker, more than one at once; tags; Remove; drag to
  reorder), and Create, which needs a name and a folder.
- Where: the sidebar's foot (in place of "Open a folder…"), Home (in place of its "Open a
  folder…"), the header's project list, the palette. Dropping folders onto the sidebar opens the
  dialog with them in it.
- **Editing**: the same dialog, as "Project settings…" in the project's menu (sidebar row,
  header, Settings › Projects, the Session view); W56's Folders… becomes it. Deleting a project
  leaves its sessions on disk and their folders as they are.

### 3.3 Which sessions are a project's

- A session ompi starts in a project is **recorded as that project's** (its session file, kept by
  ompi), so a folder in two projects doesn't mix their sessions.
- A session ompi didn't start (from omp in a terminal, or before W63) is the project's whose
  **main folder** it ran in; if several, the most recently used; else one whose added folder it
  ran in (W63.D2).
- Sessions in folders of no project are **not in the sidebar**. Home lists those folders under
  "Not in a project", each with its count of sessions, "Make a project…" (the dialog, the folder in
  it) and "Open its sessions" (W63.D3).

### 3.4 The sidebar and Home

- The sidebar: projects by name, most recently used first, each with its sessions as now; No
  project at the end; "New project…" at the foot. No folder paths: a project's row says its name;
  its folders are in its tooltip and its settings.
- Home: the projects as cards (name, its folders' names, activity), New project… by the filter,
  then "Not in a project" (§3.3), then Recent.

### 3.5 What doesn't change

`@` and the file search over every folder, the tags in omp's prompt and the row when they change,
the Git view's picker, "Open a terminal there", the access level per project, worktrees under the
project of their checkout, No project.

### 3.6 Moving over (W63.D1)

Previously opened, configured or hidden projects keep their names, folders, tags, settings and
visibility. History alone doesn't create a project. Sessions outside those projects stay on disk,
available on Home under "Not in a project".

### 3.7 What shows, and at which level (`AGENTS.md`)

| What | Level | Where |
|---|---|---|
| Projects and their sessions | Reference | The sidebar, Home |
| A project's folders and tags | Reference | Its settings dialog, its tooltip, the Session view |
| Folders outside every project | Reference | Home, "Not in a project" |
| A folder of the project missing | In the conversation | One row, as W56 |

## 4. Decisions

| # | Question | Choice | The other way |
|---|---|---|---|
| W63.D1 | Today's projects | Keep explicit choices (§3.6); history alone goes to "Not in a project" | Make a project for every folder with history |
| W63.D2 | A session ompi didn't start, in a folder of two projects | The project whose main folder it is, then the most recently used | Asked once per folder, "Which project are these sessions in?" |
| W63.D3 | Sessions in folders of no project | Not in the sidebar; Home lists the folders with "Make a project…" | A sidebar group "Other folders" at the end |
| W63.D4 | Where a session starts | Always the project's main folder; reorder to change | Picked per session among the project's folders |
| W63.D5 | A project's name | Required, filled with the first folder's name until typed | Optional, the first folder's name shown when there is none |

## 5. Phases

| Phase | Work | Check |
|---|---|---|
| W63.1 | The records: stored, made from today's projects once, a session's project recorded and found (§3.3); everything that asks "which project" (`byPath`, the tabs, the overlays, `projectFor`) going through them | Tests on the moving over and on which project a session is (main folder, two projects, none, worktree) |
| W63.2 | The New project… and Project settings… dialog; the sidebar, Home, the header, the palette, Settings › Projects | The harness: a project of two folders made, a session started, `@` finding a file in the second folder, the project renamed and a folder removed |
| W63.3 | "Not in a project" on Home | The harness |
| W63.4 | README, the catalog, the sidenote | The full checks |

**Not in W63:** a project shared as a file; folders on another machine; a session moved from one
project to another.

## 6. Folder search

When folders share a subdirectory like `src/`, `@src/` looks inside each of them. To narrow the
search to an added folder, start with its name, for example `@library/strings`.
