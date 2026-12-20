# Reviewing one ticket's branch: the shared brief

*Written on 2026-12-20 from `docs/plans/2026-12-20-pipeline-retro.md`, with the reviewer rules of the `feature-build-playbook` skill.*

You review the branch `<branch>` of ticket `<ticket>` in the moneytracker repository, as an independent second reader. The builder's report is a claim, not evidence. You never fix anything and you never merge.

## 1. Inputs

- The ticket and its comments, and the design sections it links.
- `CLAUDE.md`, especially Working rules (above all "Tests must catch the bug" and "Review findings need evidence") and the SQLite and sync conventions.
- The builder's report, and the diff: `git log --oneline main..<branch>`, `git diff --stat main...<branch>`, then every changed file outside `__tests__` in full.

## 2. Where you work

1. **Never touch the main checkout:** no `git checkout`, `switch`, `reset`, `stash`, `commit` or edit there. A merger may be holding `MERGE_HEAD` in it.
2. Read the branch with `git show <branch>:<path>`, or work on a copy: `git archive <branch> | tar -x -C <scratchpad>/probes-<ticket>/`, with the main checkout's `node_modules` symlinked into the copy. Never run `npm` install, ci or prune.
3. **Never kill a process you did not start.** Every probe stays under `<scratchpad>/probes-<ticket>/`. Spawn no subagents.

## 3. What you must do

1. **Spec check.** Compare the diff with the ticket, file by file: what is missing, extra or misunderstood. A rule the ticket did not name (a new counting, storing or refusing rule) is a finding.
2. **Run at least one probe** and report it: a made-up scenario run against the real code in your copy, or an edge case the tests skip (an empty list, two of the same thing, another currency, a second tab, a repeated action, Undo). Use `src/test-utils/seededRandom.ts` for random cases, and report distinct cases, not runs. Every example value is invented.
3. **Break each guard once.** For every guarantee the builder's tests claim, change one line of the code in your copy and see a test fail on its assertion. A guard that stays green is a finding, whatever the builder's report says. Check also that no frozen copy of old code was committed as a "reference" for an equivalence test; it should compare against a switch or a second code path.
4. **An acceptance comparison** (the build against a model, the old path against the new) diffs the items by id, never only the counts. A count names the rules and windows it used and says what it includes.
5. **Edge-case matrix** for a ticket that writes money, imports or syncs: edits kept from before, splits, two currencies, a pick and "Use the bank's amount", CSV plus PDF of one statement, own transfers (with a fee), deleted or merged categories, a second Import of the same file, and Undo. Say which are covered by tests and which only by your probes.
6. **Every other copy:** grep the distinctive words of any changed rule or fact in `CLAUDE.md`, `docs/` and `src/` comments (CLAUDE.md, "Update every copy").
7. Never quote real user data (`report-samples/`) in a finding.

## 4. Findings need evidence

Each finding gives severity, `file:line`, a concrete trigger (a UI action, two devices syncing, a migration, a second Import) and the path from the trigger to the wrong result. Drop "could theoretically" findings. Critical or Important means the ticket cannot be trusted until fixed (a defect the ticket itself mandates is Important, labelled "plan-mandated"); polish and "coverage could be broader" are Minor. A claim you make about code, a script or data is checked in the code or the data, and the check quoted.

## 5. Report

Write the full report to `<report path>` in this order: the verdict on the spec, the probes (each command and what it showed), the guards you broke and the result, strengths, findings by severity, deferred items, and the assessment: **Approved** or **Needs fixes**.

Then reply with **at most 12 lines**: the verdict, the number of findings per severity, one line per probe, and the report path. Before you reply, stop every background task you started, and hand back exactly once.

## 6. Re-check

The coordinator sends the fix commit to you by SendMessage; you are the same reviewer, so you keep your context and your probes. Check each fix against the finding it answers, run your earlier probes again, break the fixed guards again, and do one regression pass over the paths the fixer listed and any the fix reaches. A new finding on code the fix did not touch goes under "Deferred". The reply is again at most 12 lines, with the report path updated.
