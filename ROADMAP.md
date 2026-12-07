# Roadmap

The order of work, and the only place it is kept. "Continue" means the top of **Next**.

- **Backlog:** everything not built, unordered, without IDs: `sidenotes/missing-features.md`.
- **Item:** a piece of work agreed on. It gets the next `W` number when it is agreed, including
  requests that arrive mid-stream; the number is never reused or changed.
- **Parts of an item** carry its ID: `W5.1` is its first phase, `W5.D2` its second decision.
- **Plan:** the write-up of an item too big for one line, `plans/W<n>-<name>.md`.
- **Commits** for an item name its ID.

## Now

| ID | Item | Plan |
|---|---|---|
| W5 | What a project loads: context files, skills, rules, MCP servers and extensions, where each comes from, and switches (omp's `/extensions`) | [plans/W5-project-inventory.md](plans/W5-project-inventory.md); W5.0–W5.1 done, W5.2 next |

## Next

| ID | Item |
|---|---|
| W6 | Mark `/schedule`, `/local` and `/subagents` as TUI-only, so they stop going to omp as ordinary messages |
| W7 | Try the two possible approval bugs for real (backlog §7.9): a user's own "ask and remember" mode, and two choices both labelled "Allow for this session" |

## Later

| ID | Item |
|---|---|
| W8 | Accounts and signing in |
| W9 | Memory |
| W10 | The git view |

## Done

| ID | Item | Where |
|---|---|---|
| W1 | ompi updates itself; releases are published from `main` | README, "Release" |
| W2 | Running jobs and the to-do list | [plans/JOBS-TODOS.md](plans/JOBS-TODOS.md); its P0–P3 are W2.0–W2.3 |
| W3 | Update channel setting (stable, beta, alpha) | README, "Release" |
| W4 | Pictures that tools return, and saved pictures after a reload | backlog §7.1 |

## Before the roadmap

Plans written before items had IDs keep their names: `plans/PLAN.md`, `FUNCTIONAL.md`,
`UI-OVERHAUL.md`, `UI-POLISH.md`, `ARTIFACTS.md`, `QOL1.md`, `QOL1-PATCH1.md`, `PERFORMANCE.md`,
`PERFORMANCE-2.md`.
