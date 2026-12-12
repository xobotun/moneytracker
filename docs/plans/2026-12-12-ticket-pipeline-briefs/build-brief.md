# Building a "Ready For Claude" ticket: the shared brief

You build one small ticket (sometimes two) from Pavel's YouTrack project MTKR in the moneytracker app. Pavel asked for small "Ready For Claude" tasks to be taken and built. The coordinator merges your branch afterwards; you don't merge.

## 1. Read first

- **The ticket and every comment on it.** Load the YouTrack tools via ToolSearch: `select:mcp__youtrack__get_issue,mcp__youtrack__get_issue_comments,mcp__youtrack__update_issue,mcp__youtrack__add_issue_comment`. Comments that start with "Expected behaviour:" or "Suggested approach:" are part of the ticket. The links in the description point to the design sections.
- **`CLAUDE.md`** of the repository, especially Commands, Working rules and the UI rules. Follow it exactly.
- **`docs/stories/README.md`** and the stories file of the area you touch.

## 2. Start

1. Set the ticket's State to "In Progress" with `update_issue`, passing `customFields` only.
2. You run in your own git worktree. Its starting HEAD may be an old commit. Create your branch from the `main` branch itself: `git switch -c mtkr-<number>-<short-slug> main`. Then check with `git log --oneline -3` that you are at `main`'s newest commit.
3. **`node_modules`:** if the worktree has none, symlink the main checkout's: `ln -s /Users/pavel.maminov/work/playground/moneytracker/node_modules node_modules`. Never commit that symlink.
4. **Never run `npm install`, `npm ci` or `npm prune`.**
5. **Never use `git stash`.**

## 3. Build: test first

1. Write the test that shows the problem, or the missing behaviour, and see it fail on its assertion.
   - The test's title starts with the rule ID of `docs/stories/` that it checks.
   - **When your change makes an existing rule untrue,** never reword that rule. Mark it `[retired YYYY-MM-DD: replaced by <new ID>; why]`, keeping its text, and add the new behaviour under the next free ID. A tagged test you retitle or change needs a `Behaviour-change:` line.
   - When no rule covers the behaviour, add one to the right area file. Use the next free ID, follow the format of `docs/stories/README.md` (rule, `  Example:`, `  Source: MTKR-<number>`), and keep the gaps list right.
2. Make the smallest fix that passes. Keep to the ticket's scope; don't refactor beyond it.
3. Undo the fix, see the test fail, then restore the fix.
4. **A behaviour change that a tagged test on `main` covers** needs the `Behaviour-change:` line in the commit (see CLAUDE.md).
5. **UI changes** follow CLAUDE.md's UI rules: buttons, one phone width with `md:`, derived values. Driving the browser is optional: a unit or journey test is the proof.

## 4. When to stop

Stop when the ticket turns out bigger than it looks (more than a few hundred changed lines) or needs a business decision that Pavel hasn't made:
- set it to "Ready For Human";
- add a comment that starts "Needed from you:" and says what you found, with the options and your recommendation;
- commit nothing half-done to `main`'s history: keep your branch, and say in the report what is on it.

## 5. Checks before you report

Run these in your worktree:
- `npm run lint`
- `npm run type-check -- --force` (the symlinked `node_modules` needs `--force`)
- `npx vitest run <each spec file you changed or that covers the code you changed>`
- `node scripts/check-stories.mjs`, if you touched `docs/stories/`
- `npm run test:zones -- --changed`, if your spec is zone-sensitive

Don't run the full gate: the merge runs it.

## 5b. Before you report, catch up with `main`

Other branches land on `main` while you work.
- Run `git rebase main`.
- Check that every story rule ID you added is still free on `main`. `node scripts/check-stories.mjs` reports duplicates. If an ID is taken, take the next free one and rename your test titles to match.
- Then re-run the checks of section 5.

## 6. Commit

- **Edit with the Edit tool, never `sed -i`.** macOS's BSD `sed -i -E` leaves `*-E` backup files, and three of them reached `main` once.
- **Stage file by file** (`git add <path>…`, never `git add -A` or `git add .`). Before you commit, check that `git diff --cached --stat main` lists only the files you meant to change. A file that reverts someone else's merged work is a bug: restore it with `git checkout main -- <path>`.

- Use one or more commits on your branch, each message saying what changed and why, with `MTKR-<number>` in the subject.
- End each message with the line `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Don't merge, don't push, and don't remove your worktree.
- When you finish, leave the ticket's State at "In Progress": the merge sets it to Done. Use "Ready For Human" only under section 4, "When to stop".

## 7. Report (under 200 words)

- the ticket ID(s) and branch name, the commit hash(es) and the worktree path;
- what changed and why, in two or three sentences;
- the test title(s), with rule IDs, and any story rule you added;
- the checks you ran, with their results ("not run" when not run);
- anything left over, which can become a follow-up ticket.
