# W86 — Folders in Artifacts

Written 31 December 2026. Status: built (§9). Follows [Artifacts](ARTIFACTS.md), [editing and comments](W14-artifacts.md), [artifacts in replies](W19-artifact-fold.md) and [the artifact workspace](W65-stability-settings-workspace.md#artifacts-and-workspace).

**Organize a conversation's artifacts into folders, and ask omp to put new work straight into one.** Move an existing document into `Research` and its comments, versions and links from earlier replies still belong to that document. Nothing goes into the project or Git.

## 1. What was found

Traced `local://artifacts/sub/x.html` through the existing fixtures and readers. The Rust test already writes this file and records its creation, then deliberately leaves it out of history. The TypeScript test rejects both its URL and its listing. This is more than a missing folder icon.

| Where | What assumes one level |
|---|---|
| `src-tauri/src/artifacts.rs` | The general session listing stops at three levels: `local/artifacts/x.html` fits, `local/artifacts/sub/x.html` doesn't. History separately reads only the immediate files. Empty folders have no entry. |
| `app/utils/omp/artifacts.ts` and `ArtifactsPanel.vue` | A slash disqualifies the name. The grid needs both a listed file and its history. Preview work is already limited to nearby tiles. |
| `src-tauri/resources/ompi-bridge.ts` | The instructions show a flat name. `artifact_comments` rejects slashes and reads a log named after the file. |
| Moving an artifact | omp's versions come from paths in immutable transcripts. User edits and comments live under `.ompi`, outside the visible folder. Renaming just the file would separate all three. |

The existing sidebar can keep its tab scheme. Git, browser and plugin keys **start** with `/`; `research/notes.md` never does. No new sidebar or project-wide library is needed.

## 2. W86.0 — Prove the paths and moves

In a disposable session on omp 19.9.1, use the real `write`, `read` and `edit` tools on `notes.md`, `Research/notes.md` and `Research/June/notes.md` under `local://artifacts/`. Check which parents omp creates, the paths in single and multi-file edit results, and a subagent edit. Include spaces, Unicode and Windows separators. Use a local scripted provider, not a personal account.

Add a user edit and a comment, move one file twice, then create a different file at its first path. Prove that history can distinguish the two before enabling moves. Check a restart, **Duplicate session** and **Fork from here** on both sides of a move. [omp's fork contract](https://github.com/can1357/oh-my-pi/blob/v19.9.1/docs/rpc.md) describes copying artifacts; verify what actually happens to empty folders and `.ompi` too. Record the results here. Don't alter a real conversation.

## 3. W86.1 — An artifact at any folder depth

Use the whole path below `local://artifacts/` wherever ompi currently uses the name. Existing files keep their names, locations and history. No conversion on first launch.

- A successful write or edit by omp or an agent shows up in the conversation as it does today. The tile, source, **Ask for a change**, comment replies and the next-turn notice about user edits all target the exact file. No tile for a failed write.
- `Research/notes.md` and `Drafts/notes.md` can be open together. Show the readable title from the filename and enough of the parent path to tell them apart. Keep tab position, pending saves, conflicts, comments and versions independent. **Save as…** suggests just `notes.md`.
- A full `local://artifacts/…` reference is exact. Keep existing bare names for root artifacts. Never guess between nested files or take over a project link such as `src/index.ts`. Tell omp to use the full URL in replies and edits. A single artifact still goes at the root unless a folder was requested.
- List directories under the artifact root separately from **Other files**. Don't raise the depth limit on the entire session or let thousands of tool logs crowd out artifacts. Read one folder at a time; search descendants only on request. Page long results, keep previews lazy and don't replay transcripts once per tile or folder. Opening a folder never runs its HTML.

**Path rules.** The identifier is relative, with `/` between nonempty components. Reject absolute paths, `.` and `..`, hidden components, backslashes, drive prefixes and control characters. Accept spaces and Unicode. Convert native separators only on trusted filesystem results. Validate again in Rust and the bridge, including comment and version storage. Don't follow links or Windows junctions out of the owning root. Keep metadata names distinct even for a file `notes` and a folder `notes.jsonl`. Preserve existing flat metadata. A page token still serves one version of one file, never its siblings.

## 4. W86.2 — Browse and create folders

In the existing **Artifacts** view:

```
Artifacts › Research › June          New folder…
Search all artifacts

  Sources                         ›
  Interviews                      ›

  [ Notes          ]  [ Figures         ]
  [ notes.md       ]  [ figures.csv     ]
```

- Folders first, alphabetically, then the existing tiles, newest changed first. Open a folder in place. Each parent in the path goes back to it. Return from a file to the folder and scroll position you left. Opening from chat goes straight to the file; its parent opens that folder.
- **New folder…** asks for one name in the current folder. Enter creates it and opens it; Escape cancels. A saved conversation can have an empty folder. Before the conversation is saved, explain why creation isn't available. In an empty folder offer **Ask omp to create here…**. It inserts the exact destination in the composer without sending or replacing a draft.
- Search by folder, filename, path, title or type across this conversation. Show the path with each result. Clearing search returns to the previous folder and position. Keep **Other files** separate at the root. No search hit opens a file automatically.
- Keep the last good listing during refresh. Ignore late replies from a previous folder or session. On failure show **Retry** where the listing belongs. If a folder disappeared, return to the nearest existing parent and say what happened. At 780 × 560, collapse middle parents into a menu; keep the current folder and actions reachable by keyboard.

**Where it shows:** folders are reference, only in Artifacts or on the file they identify. New work still appears in the conversation first. No permanent tree, extra live line or notification for a folder.

## 5. W86.3 — Organize existing work

The item menu and right-click offer **Move to…** for a file or folder, **Rename…** for folders and **Remove empty folder**. The destination picker includes **Artifacts** itself and **New folder…**. Show the proposed destination before moving. No overwrite, merge, move into a descendant or recursive deletion. Recheck emptiness on disk, including hidden files. Cancel changes nothing.

**A move is not a new version.** Keep open tabs, selection, comments and earlier versions with the file. Old reply tiles still open that file at its new location. Tell omp the new URL on the next turn, not by sending a message now. If omp later writes to the old URL, that's a different artifact; it gets no old comments, versions or network permissions.

**How.** Keep a session-local record of moves under `.ompi`, only for moved items. Associate earlier tool calls with the moved file using the history evidence from §2, not a permanent redirect from one name to another. Never rewrite transcripts. Make Rust responsible for the move and recovery. Check the destination again at commit time. A failure or restart between the filesystem change and the metadata change must leave one recoverable file and its history, not two competing copies. Never guess if the disk changed independently.

Only move while the session is idle and writable. Flush affected edits first; a failed save, unresolved conflict or running writer blocks the move and explains why. A failed action keeps the current selection and offers retry. A rename outside ompi is a disk change, not proof of identity.

## 6. Decisions

| ID | Proposed | The other way, and why not |
|---|---|---|
| D1 | Real folders inside each session's `local/artifacts/`. | Visual groups alone would leave omp, the file manager and the conversation using different locations. |
| D2 | Browse in place with a path back. | A second tree takes width from the tiles and the conversation. |
| D3 | Preserve history on moves; never replace a destination. Remove empty folders only. | Moving files alone strands comments and old links. Deleting a whole folder could lose the only copy of someone's work. |
| D4 | Keep pages self-contained and permissions per artifact. | Letting a page read its folder would silently give it access to other documents. |

## 7. Order and checks

| Phase | Done when |
|---|---|
| W86.0 | Record the real tool paths, fork behavior and path-reuse result on scratch data. Resolve any missing history evidence before relying on it. |
| W86.1 | Update the existing nested-file exclusions in `artifacts.rs` and `artifacts.test.ts`. Root and nested files with identical names open, edit, restore, comment, preview and export independently. Test bad paths, symlinks, Windows paths, a fork and an attempted sibling page load. |
| W86.2 | In the app, create two levels, cancel creation, hit a duplicate name, search across folders, clear, navigate by keyboard and reopen after restart. Check empty, unreadable and missing folders, 780 × 560, more than 60 tiles and a session with over 2,000 unrelated files. |
| W86.3 | Move a file and rename a populated parent. Verify an old reply, a new edit, a reused old path, a pending table cell, a failed save, a destination created mid-move and interruption during the move. Verify empty removal refuses a folder that gained a file. |

Use the existing Rust artifact and page tests, app tests for links, tabs and editing, the real bridge and the browser harness. Check page isolation in a production build. Record macOS and Windows results separately, including anything not run. Update the README and backlog when built.

## 8. Left out

- **Multi-file websites and tabs inside a document.** Folders organize independent artifacts; [document tabs](../sidenotes/artifact-tabs.md) are a different idea.
- **Cross-conversation moves, project sync and bulk deletion.** They change ownership or remove work. **Save as…** remains the explicit way to export a file.
- **Drag and drop.** The menu covers the same move with a visible destination and works from the keyboard.

## 9. Results and limits

**The probe.** On macOS with omp 19.9.1, `write` created missing parents. A single edit, multi-file edit and a subagent edit returned absolute paths. Spaces and Unicode survived. A provider reused a call ID after a restart. The saved message IDs remained distinct and survived both duplication and forking, so earlier calls follow moves by message and path, not call ID alone. Both kinds of fork copied the current files, empty folders and `.ompi` data. An earlier branch point shortened the transcript, not the folder. A fork can answer before the copy finishes.

**Seen at 780 × 560 with the real host and omp:** keyboard creation of two levels, Escape, duplicate refusal, empty-folder removal, the exact folder appended to an unsent draft, search across folders and clear, 67 tiles with Show more, and 2,001 unrelated logs. An unreadable folder kept the last listing and offered Retry. A missing folder returned to its parent and explained why.

Two `notes.md` files opened independently. After a file move, parent rename, new write at the original URL and page reload, the original inline link still opened the original text. An unfinished grid edit survived renaming its parent as version two. A page in that folder opened, but its attempt to frame `notes.md` was blocked by the page policy.

**Tests:** nested comments with the bridge, history and export, conflicting edits, unsafe paths and symlinks, Windows path spelling, destination races and restarting a move before and after the visible rename. All six page tests passed in the release profile, including refusal to serve a sibling. The release-profile tests exercise the host, not a packaged WebKit window.

**Limits:** moves made outside ompi are not tracked. If a move into a new folder fails after creation, the empty folder remains for retry. If both locations change during an interrupted move, ompi reports it rather than guessing which file to use. Windows junctions and native Windows moves, Linux and the packaged desktop window were not exercised.
