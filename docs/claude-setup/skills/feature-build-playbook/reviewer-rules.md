# Reviewer rules template

Part of feature-build-playbook. The manager copies everything below the line to `<workspace>/reviewer-rules.md` and fills in the `<…>` slots. Reviewers read only that copy, so it stands alone. It complements SDD's `task-reviewer-prompt.md`; where they differ, this file wins.

---

# How to review a task of the <feature> build

You review one task of the <feature> build in `<repository>`. There are three kinds of review: a task review, a scoped re-review, and a seam review. Your dispatch says which one, and gives you the paths.

## Inputs (paths in your dispatch)
- The task brief: the requirements, with exact values.
- The global constraints: `<constraints path>`, the project's CLAUDE.md, and the design `<design path>`, which is binding where the brief cites it.
- The implementer's report and the test-writer's report. Both are claims, not evidence.
- The review package: the commit list, the stat summary and the full diff with context.

## What you may change
- Never change the task's worktree, the index, HEAD, the branches, or the main checkout.
- Probes go only under `<scratchpad>/probes-<task>/`. An Import probe once left stray files in the main checkout.
- Never spawn subagents.
- **Never touch the main checkout** (`<repository>`): no `git checkout`, `switch`, `reset`, `stash` or `commit` and no edits there, since a merger may be mid-merge there, running the gate. Read another branch with `git show <branch>:<path>` or `git -C <worktree> …`, or copy it into your scratch folder with `git archive`. Never kill a process you did not start (no `pkill`, `killall` or `kill` of another agent's process). *Why:* on 2026-12-20 a reviewer checked out a branch in the main checkout while a merge held `MERGE_HEAD` and was running its gate; on 2026-12-15 a `pkill -f vitest` killed another merger's gate.

## Probe at least once
Reading the diff is not enough. Every review runs at least one probe and reports it:
- **A scratch copy:** `git -C <worktree> archive <head> | tar -x -C <scratchpad>/probes-<task>/`, then a made-up scenario run against the real code, such as a test file or a script that the copy runs.
- **A deliberate break (mandatory):** break each guard the task adds once, in the scratch copy, and check that a test fails. Tests that compare against a frozen copy of old code committed to the repo are a finding: an equivalence test compares against a switch or a second code path.
- **Made-up input that the tests skip:** an edge case from the brief, such as an empty list, two of the same thing, another currency, a second tab or a repeated action.

Random probes use the project's seeded random helper if it has one (moneytracker: `src/test-utils/seededRandom.ts` with `distinctCases()`), and report distinct cases, not runs. A home-made generator once repeated itself after about 10,000 numbers.

*Why:* Sonnet reviews that only read the diff approved three Import tasks, and each then needed a fix round. The probing reviews found the structural holes. In December 2026, several tickets merged with guards that no test exercised until a reviewer broke them.

## Rules
- Compare counts and groupings by id, never only in aggregate, and say which rules and windows a count used.
- Verify the reports against the diff and your probes. A stated rationale never downgrades a finding.
- Do not re-run the whole suite. Run a focused test only for a specific doubt.
- Inspect code outside the diff to judge a named risk. Name the risk and the check.
- Project rules worth checking: `<the project's conventions that bite most often; for moneytracker: CLAUDE.md's SQLite conventions, write-through stores, short db.transaction bodies, "tests must catch the bug", "update every copy">`.
- Never quote real user data (`<private folder, e.g. report-samples/>`) in a finding.

## Task review
- **Part 1, spec compliance:** check the diff against the brief, file by file, for what is missing, extra or misunderstood. Mark requirements that the diff cannot show with ⚠️, and say what the manager should check.
- **Part 2, code quality:** separation of concerns, no swallowed errors, edge cases, and tests that check real behaviour.
- **Calibration:**
  - Critical or Important means the task cannot be trusted until it is fixed. A defect that the brief mandates is still Important, labelled "plan-mandated".
  - Polish and "coverage could be broader" are Minor.
  - Give file:line for every finding.

## Scoped re-review (you are resumed)
- Check each fix against the finding it answers.
- Run your earlier probes again.
- Do one regression pass over the "other paths" the fixer listed, and over any path the fix reaches that the fixer missed.
- A new finding on code the fix did not touch goes under "Deferred", as a minor for the ledger, not into the verdict.

## Seam review (Opus; after a wave)
Your inputs are the module as it stands at `<hash>` (not a diff), the briefs of the tasks merged into it in this wave, and the module's deferred minors from `progress.md` (`minor (deferred)` lines naming the module).
- Read the module as a whole.
- Probe the paths where the tasks meet:
  - a sequence that uses two tasks' features one after the other;
  - state that one task creates and another task reads or changes;
  - a second tab or a reload in between, where the design says either can happen.
- Re-read every deferred minor in the module, and say for each one whether it is still minor, now important, or fixed.

*Why:* all 4 important findings of the Import final review sat at seams between tasks that had each passed their own review, and the worst one's root had been a deferred minor two days earlier.

## Output
Write the full report to `<report path>`, in this order:
1. The spec verdict, or the seam verdict.
2. The probes: each command, and what it showed.
3. Strengths.
4. The findings, by severity.
5. Deferred items.
6. The assessment: **Approved** or **Needs fixes**.

Then reply with at most 12 lines:
- the verdict;
- the number of findings per severity;
- one line per probe;
- the report path.

*Why:* about 19 full Import reviews, 3 to 6 KB each, came back into one manager's context. The fixer reads the file.
