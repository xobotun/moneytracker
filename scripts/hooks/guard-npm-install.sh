#!/usr/bin/env bash
# PreToolUse hook on Bash (registered in .claude/settings.json). Reads the hook's JSON on stdin
# and denies `npm install`, `npm i`, `npm ci` and `npm prune` (and their aliases `add`,
# `install-test`, `clean-install`) when
#   - the node_modules of the cwd (or of the target of a `cd` in the same command) is a symlink, or
#   - any worktree under .claude/worktrees/ exists (`git worktree list`):
# worktrees share the main checkout's node_modules through a symlink, and an install rewrites
# the shared tree (on 2026-11-29 `acorn-jsx` went missing and ESLint crashed on the gate).
# Chained commands (`&&`, `||`, `;`, `|`, newlines) and env prefixes (`CI=1 npm ci`) are seen.
# A deny prints the PreToolUse deny JSON and exits 0; an allow prints nothing.
# Prefixes `sudo`, `time`, `nohup`, `env` and VAR=value are stripped. The command is split into
# segments by `segments.awk` (quote- and heredoc-aware): only a segment that starts with the npm
# command counts, so a mention in a quoted argument or a heredoc body (grep "npm ci", a commit
# message) is not a false alarm; a heredoc fed to a shell (bash <<EOF) and `$(...)` inside double
# quotes are read as commands. Known gaps: an install behind `xargs`, inside `bash -c "..."` or
# `cat <<EOF | bash`.
# Fails open: if awk, jq or segments.awk breaks, the command is allowed. This is a guard against
# agents' accidental mistakes, not a security boundary, and a broken guard must not block every
# Bash call.
set -uo pipefail

input=$(cat)
command=$(printf '%s' "$input" | jq -r '.tool_input.command // empty' 2>/dev/null) || exit 0
cwd=$(printf '%s' "$input" | jq -r '.cwd // empty' 2>/dev/null) || exit 0
[ -n "$command" ] || exit 0
[ -n "$cwd" ] || cwd=$PWD

alias_re='(install|i|in|ins|inst|insta|instal|add|ci|clean-install|ic|prune|install-test|it|install-ci-test|cit)'
npm_re="^npm( +-[^ ]+( +[^- ][^ ]*)?)* +${alias_re}( |\$)"

installs=0
cd_targets=()
while IFS= read -r segment; do
  # Strip leading blanks, `VAR=value ` assignments, `env ` and `command `.
  segment=$(printf '%s' "$segment" | sed -E 's/^[[:space:]]+//')
  while [[ "$segment" =~ ^([A-Za-z_][A-Za-z0-9_]*=[^[:space:]]*|env|command|sudo|time|nohup)[[:space:]]+ ]]; do
    segment=${segment#"${BASH_REMATCH[0]}"}
  done
  if [[ "$segment" =~ $npm_re ]]; then
    installs=1
  elif [[ "$segment" =~ ^cd[[:space:]]+([^[:space:]]+) ]]; then
    target=${BASH_REMATCH[1]}
    target=${target#[\"\']}
    target=${target%[\"\']}
    cd_targets+=("$target")
  fi
done < <(printf '%s' "$command" | awk -f "$(dirname "$0")/segments.awk" 2>/dev/null)

[ "$installs" -eq 1 ] || exit 0

reason=""
dirs=("$cwd")
for t in ${cd_targets[@]+"${cd_targets[@]}"}; do
  case "$t" in
    /*) dirs+=("$t") ;;
    "~"*) dirs+=("$HOME${t#"~"}") ;;
    *) dirs+=("$cwd/$t") ;;
  esac
done
for d in "${dirs[@]}"; do
  if [ -L "$d/node_modules" ]; then
    reason="node_modules in $d is a symlink to another checkout's"
    break
  fi
done
if [ -z "$reason" ]; then
  # Into a variable first: under pipefail, grep -q exiting early makes git die of SIGPIPE (141)
  # and the pipeline reads false, at random, when there are many worktrees.
  worktrees=$(git -C "$cwd" worktree list --porcelain 2>/dev/null) || worktrees=""
  if grep -q '^worktree .*/\.claude/worktrees/' <<<"$worktrees"; then
    reason="agent worktrees under .claude/worktrees/ exist, and they share the main checkout's node_modules"
  fi
fi
[ -n "$reason" ] || exit 0

msg="Blocked: npm install, i, ci and prune rewrite a node_modules that worktrees share ($reason); on 2026-11-29 an install in a worktree removed acorn-jsx and ESLint crashed. Install in the main checkout, once no agent is working (git worktree list shows none under .claude/worktrees/), and check npm ls --all afterwards."
jq -n --arg r "$msg" '{hookSpecificOutput: {hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: $r}}'
exit 0
