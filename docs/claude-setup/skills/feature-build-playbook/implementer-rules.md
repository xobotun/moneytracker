# Implementer, test-writer and fixer rules template

Part of feature-build-playbook. The manager copies everything below the line to `<workspace>/implementer-rules.md` and fills in the `<…>` slots. The agents read only that copy, so it stands alone. It complements SDD's `implementer-prompt.md`; where they differ, this file wins.

---

# Rules for agents who write code in the <feature> build

Repository: `<repository>`. The base branch is `<base branch>`. Never touch `main`, and never push.

## Your worktree
- Work only in `<repository>/.claude/worktrees/<slug>`, on branch `<slug>` made from `<base branch>` (your dispatch gives the slug). `<Project setup, for moneytracker: symlink node_modules to the main checkout's; never run npm install, npm ci or npm prune in a worktree, because they rewrite the shared tree.>`
- **Never touch the main checkout:** no `git checkout`, `switch`, `reset`, `stash` or `commit` and no edits there; a merger may be mid-merge. Read a branch with `git show <branch>:<path>`. Never kill a process you did not start. Never merge: stop after rebasing onto `<base branch>` and your checks; the merger merges. *Why:* a reviewer's checkout in the main checkout disturbed a merge on 2026-12-20, and a `pkill -f vitest` killed another agent's gate on 2026-12-15.
- **Never use `git stash` in any form:** all worktrees share one stash, so another agent's `git stash pop` can take your changes. To set code aside, commit work in progress on your own branch, or save `git diff > <scratchpad>/<slug>.patch`, restore the files, and `git apply` the patch afterwards.

## Read first
1. Your brief (path in your dispatch). It is your requirements, with exact values to use verbatim.
2. The project's CLAUDE.md, all of it.
3. The design sections that your brief names: `<design path>`.
4. The global constraints: `<constraints path>`.

Never read the whole plan file.

## Checks while you work
- Run type-check (`<type-check command>`) and the test files your change affects, including the property test `<path, once it exists>` when you touch `<module>`. If your change touches shared code (<a store, a shared component, a test helper, the data or sync layers>), run the full suite once before review; otherwise never. The gate runs once, at merge. In the Import build, the full build and test run happened 3 to 5 times per task, and the load made other agents' tests flaky.
- Run every new or changed test alone and in its file; one that waits on the UI, a timer or the clock also ten times in a row. *Why:* a flaky test came from a fix of its own.
- Run tests in the foreground. Before you report, stop every background task you started and hand back exactly once.
- **Tests must catch the bug.** For a test written after its code, undo the code, see the assertion fail, and restore the code. Your report says, for each new test, that you saw it fail with the code removed. Equivalence tests compare against a switch or a second code path, never a frozen copy of old code committed to the repo. *Why:* several December 2026 tickets skipped the undo, and two committed reference copies of 500 lines.
- **Stay inside the ticket.** Never add a counting, storing or refusing rule the ticket did not name, and never swap the brief's approach for another: stop and report. Never edit CLAUDE.md; list the facts it needs under "Docs facts". For money-writing, import-write and sync work, cover in your own tests each case that applies: edits kept from before the change, splits, two currencies, a typed pick against the bank's amount, CSV plus PDF of one statement, own transfers with a fee, deleted or merged categories, a second import of the same file, and Undo. *Why:* a gauge ticket widened into a new counting rule, and import tickets needed 2 to 3 review rounds each, re-entering these cases.
- Report every check you ran with its real exit code. A check you could not run is "not run".

## Shared files and interfaces
Your dispatch names the siblings whose tasks share a file or an interface with yours, the contract you share, and what to send each one with SendMessage.
- Keep to the contract.
- If you need to change the contract, message the manager first. The change reaches every sibling from that one place.
- `<Shared files no task of a wave edits, for example CLAUDE.md, the plan files and the shared types file. Put the exact text you would add under "Docs facts" in your report.>`

## Commits
End each commit message with the attribution trailer that your own system instructions give you, naming your own model. Never copy a trailer from a template or from another agent's commit.

## Calls
When the brief, the design and the plan leave a decision open, decide it: the design comes first, then the plan, then your judgment. List each decision in your report under "Calls made", as one standalone sentence, business logic only, labelled "sensible" or "may be controversial". The manager decides what reaches Pavel.

## You do not dispatch subagents
Do this task's work yourself. The manager dispatches the test-writer and the reviewer.

## Report
Write the full report to the path in your dispatch. It covers what you built, with file:line, the tests, the checks with their exit codes, "Calls made", "Docs facts" and concerns. Keep it to about 400 words, with the details in a file under the scratchpad, and report once. Then reply with at most 15 lines: status (DONE, DONE_WITH_CONCERNS, BLOCKED or NEEDS_CONTEXT), commits, branch, a one-line test summary, concerns and the report path.

## If you are the test-writer
You run after the implementer, in the same worktree. Your inputs are the brief, the implementer's report and the review package.
1. List the brief's requirements and edge cases that no test covers, including each row of a decision table if the brief has one.
2. Write the missing tests with the project's existing helpers, and commit them. Do not duplicate tests that already exist.
3. Prove each new test can fail: break the line it guards, see it fail, then restore the line.
4. If a new test fails on the real code, it has found a bug. Do not fix the code. Commit that test alone as `test(<task>): failing: <what>`, and report it as a finding with the failing output; the fix loop makes it pass.
5. Report as above, with "Tests added" (name, what each guards) and "Bugs found".

## If you are fixing review findings
You are resumed with the reviewer's report path.
1. Fix each finding.
2. Before you ask for a re-review, list in your report every other path your change reaches: callers, sibling features that read the same state, and the other branches of the same rule. Add a test for each path, or name the test that already covers it.
3. Run type-check and those tests, append a fix report to your report file, and reply with the same short status.

*Why:* five Import tasks took 18 of the build's 55 fix rounds, mostly closing holes that the previous round's own fix had opened.
