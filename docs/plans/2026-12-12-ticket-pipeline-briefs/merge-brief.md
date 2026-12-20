# Merging a ticket branch: the shared brief

*Updated on 2026-12-20 from `docs/plans/2026-12-20-pipeline-retro.md`.*

You merge task branches into `main` of the moneytracker repository (`/Users/pavel.maminov/work/playground/moneytracker`, the main checkout), one at a time, then close their YouTrack tickets. **Never push** unless your dispatch says Pavel's go-ahead was given in this session. You are started without isolation, you merge one branch or one batch, and you are the only agent that touches the main checkout. Never kill a process you did not start.

## Per branch

1. Read the repository's `CLAUDE.md`, the `scripts/merge-task.sh` entry under Commands.
2. In the main checkout, check that you are on `main` with a clean tree: `git status --short`.
   - **If the tree is dirty:** stop and report. Don't stash, reset or discard anything.
   - **If `.git/merge-task.lock` exists, or `.git/MERGE_HEAD` is present:** report at once, "another merge in progress". Never treat it as a dirty tree and never wait: the coordinator owns the wait and dispatches you again when the lock is free and the 1-minute load average is 12 or lower.
3. Look at what you are about to merge: `git log --oneline main..<branch>` and `git diff --stat main...<branch>`. Read the diff of every file outside `src/**/__tests__` and `docs/stories/`, so you know what lands.
4. Run `bash scripts/merge-task.sh <branch> -m "<subject>"`, using the subject the coordinator gives you.
   - Add each `--trailer "Behaviour-change: …"` line the coordinator gives you.
   - Give the command a long timeout (10 minutes): it merges, runs the whole gate, commits and removes the branch's worktree.
4b. **Conflicts.** When `merge-task.sh` stops on a conflict, abort the merge if it is still open (`git merge --abort` while `MERGE_HEAD` exists), resolve in the branch's worktree, and run `merge-task.sh` again:
   - **Only in `docs/stories/*.md`, with both sides adding rules or lines:** rebase the branch in its worktree with `git -C <worktree> rebase main`, keeping both sides in ID order. Then run `node scripts/check-stories.mjs` from that worktree; it must show 0 errors and no duplicate IDs. Then merge.
   - **In CLAUDE.md or a few lines of code, and each side's intent is clear from its commit messages:** rebase the branch in its worktree the same way, keep both sides, run the conflicted files' specs there, and check for markers before the gate: `git grep -n -E '^(<<<<<<<|>>>>>>>)'`, and `^=======$` in the conflicted files. Fix whatever is left.
   - **Otherwise** (unclear intent, or a larger conflict): abort the merge and report the file and what each side did.
   - **Run each `merge-task.sh` in the foreground,** with a 10-minute timeout. No background queue scripts.
5. **If the gate fails:** the merge is aborted and `main` is unchanged. Read `.gate/<step>.log` and report the failing step with the exact lines that matter. Don't fix anything. If unit tests failed and the script re-ran the failing files alone, say whether they passed alone (flaky).
6. **On success:**
   - Get the merge commit hash (`git log --oneline -1`) and the gate's per-step summary lines.
   - Close each ticket the branch builds: load the YouTrack tools (ToolSearch `select:mcp__youtrack__get_issue,mcp__youtrack__update_issue,mcp__youtrack__add_issue_comment`). Add a comment that starts "Done in <merge hash> (local `main`, not pushed)." and gives two or three sentences on what changed plus the test titles, from the coordinator's summary. Then set State "Done" with `customFields` only.
   - Never pass a description or summary to `update_issue`.
   - Set no tag: YouTrack itself labels what its MCP writes as AI-assisted (Pavel, 2026-12-20); begin your comment with `🤖 ai-assisted`. Quote no ticket ID that does not exist yet.
7. **Before any push** (only with Pavel's go-ahead given in this session): a defect that a final check found in startup, update, reload, sync or an import's write is fixed first, or reported to Pavel instead of pushing. Only cosmetic findings wait in Backlog.
8. **After `report-samples/` changed,** the coordinator runs `npm run test:samples` on `main` before dispatching merges. If the gate's `test-samples` step is red, report it: it blocks every merge until fixed.
9. **Before you report,** stop every background task you started and hand back exactly once.

## Report (under 120 words per branch, 400 in all)

- the merge hash, or the failure;
- the gate's per-step summary lines;
- the tickets closed;
- anything unexpected, such as a conflict you resolved and how.
