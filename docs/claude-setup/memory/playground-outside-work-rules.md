---
name: playground-outside-work-rules
description: ~/work/playground projects are personal; ~/work/CLAUDE.md (workspace rules) must not apply there — excluded via claudeMdExcludes
metadata:
  node_type: memory
  type: feedback
  originSessionId: 59e7b50c-aaa7-4f33-b4da-c3aa473a7a1f
  modified: 2026-11-10T17:06:44.777Z
---

Pavel, 2026-11-10: "~/work/playground shouldn't be affected by the global ~/work rules." The workspace file `~/work/CLAUDE.md` (approval gate, plans only in the scratchpad, IntelliJ index first, ai-index, Jira) is excluded from every playground repo with `"claudeMdExcludes": ["**/work/CLAUDE.md"]`: committed in moneytracker's `.claude/settings.json` (so worktrees get it too), and in `.claude/settings.local.json` (kept out of git through `.git/info/exclude`) in exchange-rates and rytp.

**Why:** that file's rules contradict playground practice (moneytracker commits its plans to `docs/plans/`; Pavel hands features over with "decide and let me flag" — [[proceed-and-let-user-flag]]), and it costs ~9 KB of context per session for nothing.

**How to apply:** when a new repo appears under `~/work/playground`, give it the same exclude. Check with a headless `claude -p "Which CLAUDE.md files were loaded…" --model haiku --no-session-persistence` run from the repo (prefix `ENABLE_CODE_SECURITY_REVIEW=0` so the security plugin doesn't review the diff). Settings are not inherited from parent directories, so a `~/work/playground/.claude/settings.json` would not do it.
