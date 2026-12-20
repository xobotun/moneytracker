# Claude setup for this repo (copy taken 2026-12-20)

A copy of everything outside the repo that shapes how Claude works here, so the work can move to another laptop or Claude account. The live files are the source of truth until the move; re-copy before you rely on this.

## What applies to this project

| Copy here | Live location | Restore to |
|---|---|---|
| `global-CLAUDE.md` | `~/.claude/CLAUDE.md` | `~/.claude/CLAUDE.md` (all of it applies: delegation, calls page, web search before profiling) |
| `memory/` (29 notes + `MEMORY.md`) | `~/.claude/projects/<path-slug>/memory/` | the same folder on the new machine. The slug is the project's absolute path with `/` and `.` turned into `-`, so a different checkout path means a different slug: rename the folder to match |
| `skills/feature-build-playbook/` | `~/.claude/skills/` | `~/.claude/skills/` (the global CLAUDE.md names it) |
| `scripts/ctx-usage.sh` | `~/.claude/scripts/` | `~/.claude/scripts/` (memory and the playbook call it) |
| `hooks/` (`root-guard.sh`, `segments.awk`, `test-root-guard.sh`) | `~/.claude/hooks/` | `~/.claude/hooks/`, then register `root-guard.sh` as a `PreToolUse` hook with matcher `Bash` in `~/.claude/settings.json`; run `test-root-guard.sh`. Needs `jq` and `awk` |

Already in the repo, nothing to restore: `CLAUDE.md`, `.claude/settings.json` (permissions allowlist, the `guard-npm-install` and `guard-git-stash` hooks, `claudeMdExcludes` for `**/work/CLAUDE.md`), `.claude/skills/ux-consistency-review`.

## What does not transfer by copying

- `~/work/CLAUDE.md` (the workspace rules of another folder) is excluded from this repo on purpose; do not copy it. The exclude in `.claude/settings.json` keeps it out wherever it exists.
- The YouTrack MCP server lives in `~/.claude.json` (local scope) and its token in the macOS Keychain. Re-create both by hand (see `memory/youtrack-mcp.md`) and never copy a token into a file.
- Other MCP servers and plugins (playwright, context7, superpowers, code-review, commit-commands, feature-dev, pr-review-toolkit, security-guidance, …) are enabled in `~/.claude/settings.json`; enable them again on the new account.
- `~/.claude/settings.json` user-level choices not copied: `defaultMode: auto`, model `opus`, `worktree.baseRef: fresh`, env `MCP_TOOL_TIMEOUT=180000`, `SECURITY_REVIEW_MODEL` and `SG_AGENTIC_MODEL` (`claude-sonnet-5-5`), the iTerm status hooks (machine-specific). Decide each on the new machine.
- Playwright MCP: use a headless Edge server (`memory/playwright-edge-extension-browser.md`).

## Security and quality parity checklist

1. `security-guidance` plugin enabled and the two `SECURITY_REVIEW_MODEL` / `SG_AGENTIC_MODEL` variables set.
2. The repo's own hooks work: `bash scripts/hooks/test-hooks.sh`.
3. `root-guard.sh` registered and `test-root-guard.sh` passes.
4. `report-samples/` (real statements) and `.env.test.local` stay off git; recreate `.git/info/exclude` with `report-samples` on the new clone, since that file is not cloned.
5. After the first session, ask Claude which CLAUDE.md files it loaded: the global one and the repo's, not `~/work/CLAUDE.md`.
6. `npm install` once in the new main checkout, then `npm run gate`.

## Keeping the copy in sync

Compare (live on the left, copy on the right); the memory slug is this checkout's absolute path with `/` and `.` turned into `-`:

```sh
S=docs/claude-setup; M=~/.claude/projects/<slug>/memory
diff -u ~/.claude/CLAUDE.md $S/global-CLAUDE.md
diff -ru $M $S/memory
diff -ru ~/.claude/skills/feature-build-playbook $S/skills/feature-build-playbook
diff -u ~/.claude/scripts/ctx-usage.sh $S/scripts/ctx-usage.sh
for f in root-guard.sh segments.awk test-root-guard.sh; do diff -u ~/.claude/hooks/$f $S/hooks/$f; done
```

Expected differences: the scrubbed lines (below). The copy must never hold: employer or company names, work user names, internal host names, tokens or keys, other people's data, or anything from `~/work/CLAUDE.md`. Scrub as the copy was first made: replace such a value with a neutral placeholder, or drop a note that is only about it. The newer side wins; copy into the live files only what came from the other laptop.
