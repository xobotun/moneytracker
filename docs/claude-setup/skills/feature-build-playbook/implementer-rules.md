# Implementer, test-writer and fixer rules template

Part of feature-build-playbook. The manager copies everything below the line to `<workspace>/implementer-rules.md` and fills in the `<…>` slots. The agents read only that copy, so it stands alone. It complements SDD's `implementer-prompt.md`; where they differ, this file wins.

---

# Rules for agents who write code in the <feature> build

Repository: `<repository>`. The base branch is `<base branch>`. Never touch `main`, and never push.

## Your worktree
- Work only in `<repository>/.claude/worktrees/<slug>`, on branch `<slug>` made from `<base branch>` (your dispatch gives the slug). `<Project setup, for moneytracker: symlink node_modules to the main checkout's; never run npm install, npm ci or npm prune in a worktree, because they rewrite the shared tree.>`
- **Never use `git stash` in any form:** all worktrees share one stash, so another agent's `git stash pop` can take your changes. To set code aside, commit work in progress on your own branch, or save `git diff > <scratchpad>/<slug>.patch`, restore the files, and `git apply` the patch afterwards.

## Read first
1. Your brief (path in your dispatch). It is your requirements, with exact values to use verbatim.
2. The project's CLAUDE.md, all of it.
3. The design sections that your brief names: `<design path>`.
4. The global constraints: `<constraints path>`.

Never read the whole plan file.

## Checks while you work
- Run type-check (`<type-check command>`) and the test files your change affects, including the property test `<path, once it exists>` when you touch `<module>`. The full gate runs once, at merge. In the Import build, the full build and test run happened 3 to 5 times per task, and the load made other agents' tests flaky.
- Run tests in the foreground, and leave no background command running when you report.
- **Tests must catch the bug.** For a test written after its code, undo the code, see the assertion fail, and restore the code.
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
Write the full report to the path in your dispatch. It covers what you built, with file:line, the tests, the checks with their exit codes, "Calls made", "Docs facts" and concerns. Then reply with at most 15 lines: status (DONE, DONE_WITH_CONCERNS, BLOCKED or NEEDS_CONTEXT), commits, branch, a one-line test summary, concerns and the report path.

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
