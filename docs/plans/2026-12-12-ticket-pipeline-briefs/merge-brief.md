# Merging a ticket branch: the shared brief

You merge task branches into `main` of the moneytracker repository (`/Users/pavel.maminov/work/playground/moneytracker`, the main checkout), one at a time, then close their YouTrack tickets. **Never push.**

## Per branch

1. Read the repository's `CLAUDE.md`, the `scripts/merge-task.sh` entry under Commands.
2. In the main checkout, check that you are on `main` with a clean tree: `git status --short`.
   - **If the tree is dirty:** stop and report. Don't stash, reset or discard anything.
   - **If `.git/merge-task.lock` exists and its PID is alive:** wait and retry (check every 30 s, up to 10 minutes).
3. Look at what you are about to merge: `git log --oneline main..<branch>` and `git diff --stat main...<branch>`. Read the diff of every file outside `src/**/__tests__` and `docs/stories/`, so you know what lands.
4. Run `bash scripts/merge-task.sh <branch> -m "<subject>"`, using the subject the coordinator gives you.
   - Add each `--trailer "Behaviour-change: …"` line the coordinator gives you.
   - Give the command a long timeout (10 minutes): it merges, runs the whole gate, commits and removes the branch's worktree.
4b. **Conflicts.**
   - **Only in `docs/stories/*.md`, with both sides adding rules or lines:** rebase the branch in its worktree with `git -C <worktree> rebase main`, keeping both sides in ID order. Then run `node scripts/check-stories.mjs` from that worktree; it must show 0 errors and no duplicate IDs. Then merge.
   - **Anywhere else:** skip the branch and report the file.
   - **Run each `merge-task.sh` in the foreground,** with a 10-minute timeout. No background queue scripts.
5. **If the gate fails:** the merge is aborted and `main` is unchanged. Read `.gate/<step>.log` and report the failing step with the exact lines that matter. Don't fix anything. If unit tests failed and the script re-ran the failing files alone, say whether they passed alone (flaky).
6. **On success:**
   - Get the merge commit hash (`git log --oneline -1`) and the gate's per-step summary lines.
   - Close each ticket the branch builds: load the YouTrack tools (ToolSearch `select:mcp__youtrack__get_issue,mcp__youtrack__update_issue,mcp__youtrack__add_issue_comment`). Add a comment that starts "Done in <merge hash> (local `main`, not pushed)." and gives two or three sentences on what changed plus the test titles, from the coordinator's summary. Then set State "Done" with `customFields` only.
   - Never pass a description or summary to `update_issue`.

## Report (under 120 words per branch)

- the merge hash, or the failure;
- the gate's per-step summary lines;
- the tickets closed;
- anything unexpected.
