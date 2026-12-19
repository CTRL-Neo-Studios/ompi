# Projects, a better branch dropdown, a new shell and a living composer

Written 13 December 2026 from the user's words and two pictures. The words are kept whole in §5,
with the answers the user gave the same day to the first questions.

Status: all four are built: W58, W56, W59 and W57 (`plans/W58-shell.md`, `plans/W56-projects.md`,
`plans/W59-living-composer.md`, `plans/W57-branch-dropdown.md`); W59's Technical part is left.
§1's reading was wrong in one thing the user corrected on 14 December: a project is something the
user makes, with at least one folder, not a folder by itself (`plans/W63-projects-as-records.md`).
How each view names a project's folders and places a file among them is W66
(`plans/W66-multi-folder.md`).
§1–§4 are how the words were read; where the reading is a guess, it is under "To settle", and a
plan's decisions take over from there.

## 1. Projects (W56)

**The idea.** The user often moves between sessions in different folders, because the folders are
parts of one larger piece of work and a chat in one needs to look at another. A **project** holds
several folders. A session in a project can read and work in all of them, not one.

- Each folder in a project can carry **tags** that say what it is there for.
- The user's example: a self-hostable Nuxt file-drive hub. It uses the user's own Markdown editor,
  whose source is in another folder, and depends on a third folder that publishes a package. Three
  folders, one project, each tagged with its part.

**Where ompi stands.**

- Today "project" means one folder: the sidebar groups sessions by the folder they run in, and
  "No project" holds the ones without (W23).
- omp starts in one folder. `omp --help` lists `--add-dir`, "Add a workspace directory beyond the
  working directory (repeatable)". Not tried yet; what it gives a session is the first thing a plan
  finds out.

**Settled by the user, 13 December.**

- A folder becomes a project of one. "Project" keeps its name.
- Tags are free words the user types, and omp is told them: "small prefilled context". The user's
  example: a Unity repository tagged "main", another that holds its tooling tagged "project
  tooling" or "utils library".
- A tag belongs to the folder's place in one project, not to the folder. The same utils library in
  another project starts there without the tags it has in the Unity project. So one folder can be
  in several projects.

**To settle.**

- Which folder a session starts in, and whose rules, skills and context files it loads. Whether a
  tag such as "main" decides that, or tags are only words.
- How omp is told the tags: once when the session starts, and again when they change.
- What follows the project in ompi: the Git view, changed files, `@` mentions, the terminal, the
  branch line. Each is about one folder now.
- Access levels and remembered approvals: per folder or per project.

## 2. A better branch dropdown (W57)

**The idea.** The branch dropdown should do what the one in the picture does
([the picture](ui-ux/screenshots/shell-branch-dropdown-reference.png), a JetBrains IDE's):

- One field that searches **branches and actions**.
- Actions at the top: commit, push, new branch, new worktree, check out a tag or revision.
- Branches in groups that fold: Recent, Local, Remote.
- Each row shows the branch it follows (`origin/dev`), marks the current one and favourites, and
  shows when there is something to pull.
- Each row opens a menu to the side: check out, new branch from it, check out and rebase, check out
  and update, compare with the current branch, show the diff with the working tree, rebase, merge,
  new worktree from it, update, push, the branch it follows, rename, delete.

**Where ompi stands.** The Git view's branch name opens a list with "Find a branch"
(`GitBranches.vue`). A branch's menu has: switch to it, new branch from it, merge into the current
one, rebase the current one onto it, compare, push, rename, delete, show its history. Fetch, pull
and push sit on a separate button (`GitHead.vue`).

**To settle.**

- Where it opens from: only the Git view as now, or also the header, as in the picture.
- Which of the picture's parts are wanted: all of them, or the search over actions, the groups and
  the side menu.
- Favourites: a new thing ompi would have to remember per repository.

## 3. A new shell (W58)

The user's answer to the tabs idea left open in [tabs.md](tabs.md) (its shape A).

**The window has four parts.**

| Part | What it is | How it looks |
|---|---|---|
| Top | Tabs, "your usual" | No borders. The strip fades out towards its left and right ends. It must not take attention from the middle |
| Middle: the **Contents Panel** | The conversation, the composer, the details | The only panel with a foreground colour. The focus stays here |
| Left: an **Informational Panel** | Projects and sessions, as now | In the background: no panel colour of its own |
| Right: an **Informational Panel** | The views and the open tabs | In the background, like the left |

**The right strip.** A narrow column of icons at the right edge of the right panel
([the picture](ui-ux/screenshots/shell-right-strip-reference.png)).

- No border. It always shows (settled 13 December; first asked for as absent when empty).
- Above a separator: the switchers for what the right panel shows (the Git view, the Session view
  and the rest). They replace the view dropdown, which goes (settled 13 December).
- A button folds the right sidebar (settled 13 December).
- Below the separator: the open tabs, one icon each.
- Hovering a tab's icon shows a small label to its left with the tab's title and one action, an
  **X** that closes it (settled 13 December). Other actions only where a tab needs them.

**Where ompi stands.**

- ompi began with a tab strip and removed it (`plans/UI-OVERHAUL.md`, D1). Up to eight views stay
  mounted and the tab keys still work (`useTabs.ts`); only the strip is missing.
- The right sidebar's tabs (W20) are what the strip's lower half would hold: artifacts, omp's
  browser tabs, pull requests, commits, files, issues.
- W12 has the side panel show one view at a time. The strip keeps that; it changes how one is
  chosen.

**Settled by the user, 13 December.** A top tab is an open session, Home or Settings (tabs.md's
shape A).

**To settle.**

- Whether the top strip shows with one tab, or only once there are two.
- Where the fold button sits. Folding hides the panel and leaves the strip (settled 13 December).
- Marks on a tab's icon when it waits on the user, as W20's tabs have now.
- The left panel's width and whether it still folds away.

## 4. A living composer (W59)

**The idea.** As the tabs get quieter, the composer gets more interesting. It should react to the
user as if it knows they are there: "an entity that gets excited when I type, when I use it, and
plays with itself and waits around when it's waiting for omp, and respond to me when omp gives it a
result." It is alive, and it invites use.

What it shows is a dot-matrix animation in the composer, a different one for each state:

| When | The matrix |
|---|---|
| Idle | Breathes |
| The caret is in the composer | Sits at the caret's place along the line and follows it |
| Text is selected | Spreads across the selected span |
| The user types | Gets excited |
| omp is running | Its own animation, playing by itself while it waits |
| A run finished | An animation for that |
| A run failed | An animation for that |
| The user stopped a run | An animation for that |
| The mouse is near or in the composer | Gets interested and plays around the pointer. **Heavily experimental and optional** |

The model selector could react in the same way.

**Where ompi stands.**

- The thinking indicator is a 4×4 dot matrix stepping through 32 frames, shown only while omp
  works; settled, there is none, because a still one read as a stalled spinner
  (`ThinkingIndicator.vue`). The Minimal layout shows no matrix.
- `AGENTS.md` puts live things in "one quiet line by the composer, only while it is true". A
  composer that breathes when idle is always moving. The user set that rule and asks for this, so
  the plan says how the two fit.

**To settle.**

- How much it moves at rest, and that it stops under the system's "reduce motion".
- Whether Minimal has it at all, and a switch for it in Settings › Appearance.
- Where the matrix sits: behind the text, under the line, or along the composer's edge.
- What "excited" looks like, and that it never hides or moves the text being typed.
- What is built first. The states (idle, running, finished, failed, stopped) and the caret are the
  core; the pointer play is the optional part.

## 5. The user's words, as written

Kept as sent on 13 December 2026. `[picture 1]` is the branch dropdown, `[picture 2]` the strip.

> New thought for roadmap for upcoming feature: I often find myself swapping between sessions and
> chats of different folders. One reason is because, sometimes, these folders are often a part of a
> larger ongoing project. In some chats I often need to cross reference them. So, introducing:
> Projects. It's like the current sessions, but instead of a session only holding context/access of
> one folder, in a project it can hold multiple. You can also assign tags for folders in projects
> to indicate certain things. For example: I have a self-hostable nuxt file-drive hub project that
> uses a markdown editor of mine that has the source code folder at X, and also depends on a folder
> of mine that has published a package of sorts.
>
> UI/UX Improvements:
> - better branch dropdown. [picture 1]
>
> I think I have a solution for the backlogged tabs idea.
> The top is tabs. your usual. borderless, left and right nearing the edges faded out. The tabs
> must not grab the attention from the middle panel, and the composer's "interesting-ness" needs to
> increase. Like a different matrix animation playing in the composer, when the omp agent is
> running, and an animation for failed attempt, finished run, or a user-stopped run. they need to
> feel dynamic in a way. When it's idle, it is breathing. When my cursor is on the composer, the
> matrix's general position should follow the X-axis of my caret; when I select the text, the
> matrix should be around the span of my selected text; when my mouse is around, or in the
> composer, it should be interested and try to "play" around the cursor. (this is HEAVILY
> EXPERIMENTAL AND OPTIONAL.) In simple words, the composer should react to me like I'm there, like
> it's acknowledging me, as if it is an entity that gets excited when I type, when I use it, and
> plays with itself and waits around when it's waiting for omp, and respond to me when omp gives it
> a result. (can you also record this into a separate sidenote? like both the regular sidenote note
> and my raw ramblings.) It's alive and it encourages whoever is using it to use it more. The
> reaction could go for the same as the model selector...
> The window is essentially 4 parts: top, right panel, middle panel, and left panel. Middle panel
> is what we call the Contents Panel -- displays the conversation you're in, has the composer,
> details, etc. The left and right panel, in the background (not foreground and no foreground panel
> color like the middle panel), are Informational Panels. These serve as assistive panels -- but
> the main focus reserves on the Contents Panel.
>
> Left displays the projects and stuff, like the default. The right is different. The right panel,
> has a right strip, borderless and non-existent when empty. However, when a tab is opened, the
> right strip appears. [picture 2]
>
> The top of the strip are the right panel content switchers, like the git view, session view, etc.
> Below the separator are the tabs, in one icon: when my mouse is hovering on it, it shows a
> tooltip like thing left of it, showing the title, and an "X" for closing the tab, or other
> customizable options you need to add. Usually it is just one.

The user's answers, the same day, to five questions: what a top tab is; whether a view or only a
tab brings the strip; what "usually it is just one" counts; the word "project"; what tags are.

> 1. Yes. 2. Cancel the view dropdown (but add a fold-right-sidebar button) and opt for the strip
> to switch views instead. Strip now always shows. 3. One action, the X. 4. A folder becomes a
> project of one. 5. Free words, and omp is told them. e.g. I can mark a unity repo as "main",
> another repo that holds tooling or utils for my unity repo as "project tooling" or "utils
> library". Small prefilled context. This doesn't carry over to other projects that has the same
> folder though -- If I have the same utils library in another project, that project doesn't keep
> the folder tags that I have in my unity project with repo and stuff folders.
