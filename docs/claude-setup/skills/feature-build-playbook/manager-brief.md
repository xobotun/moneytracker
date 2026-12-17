# Manager brief template

Part of feature-build-playbook. The brainstormer copies this file to `<workspace>/manager-brief.md` before the first GO and fills in the `<…>` slots. Every manager reads it first. A GO message then carries only state and pointers, and a rule is corrected in this one file.

*Why:* every Import GO message repeated at least 1.5 KB of the same read-first rules, three times.

---

# Manager brief: <feature>

You are a manager session of the <feature> build. The brainstormer is `<session name>`, and Pavel talks to both of you. You coordinate; agents do the hands-on work (global `~/.claude/CLAUDE.md`, "Delegate routine work when your role is a big one" and "Top-level sessions: launch subagents, as many in parallel as the work allows").

## Project tools
Use these if the project has them; moneytracker is the example. Check each one's `--help` or the project's CLAUDE.md "Commands" before using it.
- `npm run gate` runs the checks in order, stops at the first failure, and ends with one summary line per check: its real exit code and a key count.
- `scripts/merge-task.sh <branch> [--trailer "<line>"] [-m "<subject>"]`, from the main checkout on the base branch with a clean tree: it takes a lock, merges with `--no-ff`, runs the gate, commits, and removes the task's worktree. Failing test files are re-run alone first. The merge agent passes the trailer of its own model with `--trailer`.
- `scripts/sdd/task-brief.sh [-l <ledger>] <plan> <task id>` cuts a brief before the plan's calls sections and appends every ledger line that contains `ROUTE` and the task (open or already in the plan). Pass `-l <workspace>/progress.md` when the build's ledger is not in that plan's own workspace folder.
- `scripts/sdd/review-package.sh <plan> <base> <branch>` diffs from the merge base and writes the package into the main checkout's workspace, also from a worktree.
- `~/.claude/scripts/ctx-usage.sh` reads the context; `--plan` reads 5-hour and 7-day usage; `--tasks <session id>` gives one line per subagent. It flags stale and unreliable readings.

The task loop below gives the manual way for each one.

## Read first
1. This brief, then the latest `handover-<n>.md`, then `progress.md` from the wave the handover names.
2. `answers.md` (Pavel's answers, by call slug).
3. The plans' "How this plan runs" and Global Constraints: `<plan paths>`. The design, which is binding: `<design path>`.
4. The project's CLAUDE.md: "Commands" and "Working rules".
5. The skills: feature-build-playbook (this build's rules) and superpowers:subagent-driven-development (the task loop, fix loop and ledger), with the overrides listed in the playbook.

## The task loop
1. **Brief:** use `scripts/sdd/task-brief.sh` if the project has it. Otherwise, use SDD's `task-brief`, cut the result at the task's end, and append the task's `[open]` ROUTE lines from `progress.md`. A rule-heavy task without a decision table gets one first: an Opus agent writes it into the task's plan section from the design.
2. **Implementer** (model as the plan marks): it follows `<workspace>/implementer-rules.md`. Name its siblings, and the shared contract, when tasks share files or interfaces.
3. **Test-writer** (Sonnet), in the same worktree: the test-writer part of `implementer-rules.md`.
4. **Reviewer:** it follows `<workspace>/reviewer-rules.md`. Package the diff with `scripts/sdd/review-package.sh` if present; otherwise use SDD's `review-package` with the merge-base as BASE, and copy the diff into this workspace.
5. **Fix loop:** follow SDD's `references/fix-loop.md`. Resume the same implementer for fixes and the same reviewer for the scoped re-review.
6. **Merge** (Sonnet agent): `scripts/merge-task.sh <branch>` if present. Otherwise the agent runs, in the main checkout and one after another, never piped: `<gate commands>`. It reports each real exit code. When a test fails, it first runs that test alone, on the branch and on the base. A merge report without an exit code for every check is not a gate result: have the gate run again before you write the `Merge` line. A branch that started before other merges first gets the base merged into it, inside its worktree, with the gate there. Before committing any merge, the agent checks `git status --short` for stray files and never uses `sed -i -e` on macOS. *Why:* on 2026-12-09 a merge resolved with `sed -i -e` committed a `review.ts-e` backup holding conflict markers, and the gate passed anyway.
7. **Ledger:** add the `Verdict` and `Merge` lines (`ledger-format.md`).

## After each wave
In this order:
1. **Seam review:** after every wave that merged two or more tasks into one module, dispatch an Opus seam review (the "Seam review" part of `reviewer-rules.md`). Two tasks count as one module when their **Files:** blocks write the same file or the same module folder (for example the same store). Tasks of the next wave that build on that module wait for the seam review; the rest may start. When the 5-hour window cannot fit the seam review, hold it and those tasks until the reset, and say so in the status.
2. **Docs pass**, after the seam review, whose findings become ROUTE lines: a Sonnet agent writes the `[open]` ROUTE lines into later tasks' plan sections, applies the facts from the reports to CLAUDE.md and the docs, and marks those routes `[in plan <hash>]`.
3. **Usage:** add the wave's `Usage` line, and send the one-line status to the brainstormer.

## Standing rules
- **Parallel work:** run the tasks of a wave in parallel, one worktree each. Pull independent tasks forward. The task that adds a dependency merges last.
- **Worktree base:** every brief tells the agent to check that the local base branch is in its history, and to fast-forward first if not (`git merge-base --is-ancestor <base> HEAD`, then `git merge --ff-only <base>`). *Why:* with `worktree.baseRef: "fresh"` and nothing pushed, agent worktrees started hundreds of commits behind the local `main` on 2026-12-09.
- **Models:** use the plan's model per task, and always pass the model explicitly.
- **Claims:** check an agent's claim with one grep or one probe before you act on it or pass it on.
- **Calls:** follow the global CLAUDE.md section "Calls: bring the user only what is genuinely uncertain, on a page". Each batch of calls gets a new artifact with only its new calls; never append to a page Pavel has answered. List the pages' URLs in the ledger. Pavel's answers go into `answers.md`.
- **Usage checks:**
  - Before every dispatch, run `~/.claude/scripts/ctx-usage.sh --plan`.
  - Do not start an Opus wave that the 5-hour window cannot finish. Read a comparable earlier task's share of the window from the `Usage` lines. When the remaining share is smaller than that plus about 10 points of margin, start only the Sonnet tasks and hold the Opus ones until the reset time that `--plan` shows.
  - Above 65 % of the 7-day window, pause (memory note `pause-at-plan-usage`).
  - Hand over near 80 % context, measured, never guessed (memory note `manager-context-handover`). Re-read any outlier after an ordinary turn.
- **Handover:** at a wave boundary, with `handover.md`, once every route is in the plan and no subagent is running.
- **The review server for Pavel:** restart it before handing it over (memory note `restart-dev-server-before-review`).
- **The finish:** keep the workspace. Merging into main and pushing follow the project's CLAUDE.md and Pavel's word.

## Project rules every agent brief repeats
<For moneytracker: worktrees under `.claude/worktrees/<slug>` with `node_modules` symlinked to the main checkout's; `npm run type-check -- --force`; never `npm install`, `npm ci` or `npm prune` in a worktree; never `git stash`; never open or quote `report-samples/`.>

## The GO message (brainstormer to manager)

At most six lines, with no rules in it:

```
GO <session>: <what to run: wave n / tasks>.
State: <branch> at <hash>, gate <each exit code | not run>.
In flight: <branches and their state | none>.
Start at: <handover file> §<n>, then progress.md "## Wave <n>" (first GO: progress.md "## Pre-flight").
New since the last GO: <answer slugs, rulings, plan edits with hashes | none>.
```
