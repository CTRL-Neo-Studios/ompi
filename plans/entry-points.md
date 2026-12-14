# Home, Search and New session

Status: exploration, not scheduled. A small redesign of three existing surfaces, not a new navigation layer. See [workspace refinements](workspace-refinements.md), [the top row](W60-top-row-and-notifications.md) and [projects](W63-projects-as-records.md).

| Entry point | Intent | First useful thing |
|---|---|---|
| Search | I remember something about it. | A match with enough context to recognize it. |
| New session | I want to start something. | The real composer, focused, with the destination visible. |
| Home | I want to pick up where I left off. | A specific conversation I can resume, or a clear first step. |

![Home, Search, the centered new-session composer and the destination picker](mockups/entry-points.svg)

**Suggested first pass: New session.** Try the centered composer in a project and in No project, including the transition into a conversation. Reuse the same project identity and destination picker on Home and in the top row. Search stays one overlay, whether opened from Home, the magnifying glass or the keyboard.

## Search: recognize a result before opening it

Keep the existing search overlay and keyboard shortcuts. Search already finds text inside conversations and jumps to the matching message. The opportunity is to make that capability obvious, and to keep actions from competing with history.

- With an empty query, show a handful of open or recent conversations, then common actions. Put the project name beside each title. Don't make people enter “Open session…” to see titles.
- Put **All projects** at the right of the search field. Pick any project to narrow the results, or clear that choice to search everywhere again. Below the field, offer **All · Sessions · Messages · Projects · Actions**. Switching either filter preserves the query and focus. Keep in-conversation Find separate.
- Put exact title matches first, then strong content matches. Group repeated hits under their session with “More matches”. A message result shows its title, project, age, speaker and a short excerpt with the matching words emphasized. An action looks like a verb with its shortcut, not another conversation. Don't reorder a result under the user's keyboard selection as slower matches arrive.
- Example: search **gaussian**. A row reads “Composer polish · ompi · Yesterday” and “You: Maybe we can change matrix dots into **Gaussian** blobs instead.” Open at that line with a brief highlight. Back restores the query, filter and selected row. Prefer switching to an existing tab over opening a copy.
- Show title and project results immediately. Keep the current debounced history lookup; below its three-character minimum, explain the threshold only in Messages. Distinguish searching, no matches and unavailable history. Apply scope before limiting results. No transcript rendering or model requests for previews.
- Show the selected row with a soft highlight. **More matches** expands that thread's other excerpts in place. The footer hints at ↑/↓ to navigate, Enter to open and Escape to close. Every destination and filter is also clickable.
- Keep files, artifacts and Git history out of the first pass. Consider them later only if the core results stay fast and easy to scan.

## New session: start with the draft

The current project start already shows a title, activity, three recent threads and shortcut hints. Rebalance it rather than adding more suggestions.

1. **Ready to write.** Center the actual focused composer in the usable space, with “What are we working on?” as the default prompt. Keep specific prompts such as Plan mode. Just above it, put the project icon, name and dropdown on the left; the folder count and relevant branch on the right. Clicking the count reveals the folders in order and identifies the main one. Keep model, reasoning and access controls in the composer, not in a second header.
2. **Before the first edit.** Below the composer, show “Continue in ompi” with up to three recent conversations in this project. Use titles and relative times; add a prompt excerpt only when it helps tell threads apart. Move the activity chart, long path and session count to the project overview. Leave shortcut hints in the controls' tooltips.
3. **Writing.** Fade the recent rows out when text or an attachment arrives. Don't recenter the remaining elements under the pointer. If the draft is cleared, bring the rows back. Give a growing draft room before showing suggestions.
4. **First send.** Once the send is accepted, the conversation appears above the same composer as it settles into its bottom position. Preserve editor focus, the Gaussian blobs' positions and the send ripple. Don't remount the editor or replay the message. If sending fails, keep the draft available. With reduced motion or little vertical room, use the normal docked position from the start.

### No project

Keep just the composer, a small **No project** selector and a short explanation of the one-off folder, access and memory defaults. No project activity or unrelated history. The selector offers a way to choose a project before writing.

### Where the plus leads

| Starting point | Result |
|---|---|
| Top-row + in a project session | Start immediately in that project. |
| Top-row + in No project | Start another isolated one-off. |
| Top-row + on Home or Settings | Open the destination picker. Never silently pick the first project. |
| A project's own + | Start there directly, even on Home. |

Use the same rule for the New session shortcut and palette action. Anchor the picker to the plus, or to the project selector when changing an empty session's destination. Focus **Choose a project…**. List recent projects with their icons, names and folder counts; typing searches all projects. Keep **No project · One-off conversation** and **New project…** below the list, even if there are no matches. Creating a project requires at least one folder. Dismissing the picker returns focus without opening an empty tab or starting a session.

**Changing scope:** this is not just changing a label. Before sending, a destination change must not silently carry file references, attachments or permissions into another project. If the draft is nonempty, keep it in its original tab and offer to start separately. Continuing an older thread also leaves the draft intact.

## Home: lead with a return path

Keep Home free of a composer. Today the whole project grid and older out-of-project folders precede Recent. A large collection pushes the most likely destination below the fold.

- **Returning user:** a compact greeting and a wide “Search projects, conversations, messages…” field with the platform shortcut. Focus or type to open Search with the first keystroke intact. This is a launcher, not a second search engine or a prompt box.
- **Continue comes before Projects.** Show three to five recent conversations across projects, including intentional one-offs. Each row pairs a project mark with a title and one useful line of context; align the project name and relative time at the right. Prefer an outstanding request to a generic excerpt. Avoid duplicates and generated summaries.
- **Compact cards:** project mark, name and visible + above a short “3 folders · 28 sessions” line. Move activity heatmaps to the project overview. Use a **New project…** tile and a quiet **No project · Start a one-off conversation** link. On narrow windows stack the cards and keep both starting paths easy to reach.
- **All projects** opens the full collection with the existing name/folder filter. The cards on Home are only the most recently used projects, not a limit on what the user can open.
- **Be explicit about where a click goes.** A conversation resumes it. A project name opens its overview with its folders and sessions. Its plus starts fresh. Until an overview exists, label any shortcut to the last session with that session's title instead of surprising the user.
- **First use:** lead with **New project…** and **No project**, with a one-line explanation of each. No empty sections, onboarding checklist or activity chart. If older history exists, keep it available below.
- **Older history:** keep **Not in a project** collapsed at the foot. This means older sessions on disk without a project, not intentional No project conversations. Retain the existing project-creation path before resuming unassigned history.

## What earns space and how to check it

Home and search results are **reference**, visible only when opened. A pending question points to the actual request in the conversation. **Live** status uses the [same small mark as a tab](tab-refinements.md), never a second work feed. No background indexing on opening Home, no extra process just to preview a result.

Try a fresh install, a user with only one-offs, a project with several folders, two projects sharing a folder, a long project list, identical session titles and a search hit deep in an old thread. Check that the user can tell where a message will go before sending, return from a wrong result without retyping, and keep a rich draft and its attachments intact. Verify narrow windows, keyboard navigation, reduced motion and a slow or failed history lookup.
