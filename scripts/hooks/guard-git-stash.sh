#!/usr/bin/env bash
# PreToolUse hook on Bash (registered in .claude/settings.json). Reads the hook's JSON on stdin
# and denies any `git stash` except `git stash list` and `git stash show` when the cwd (or the
# target of a `cd` in the same command) is under .claude/worktrees/: every worktree shares one
# stash, so a stash or pop in one can take another session's work.
# A deny prints the PreToolUse deny JSON and exits 0; an allow prints nothing.
# Commands are split by `segments.awk` (quote- and heredoc-aware), so a mention inside quotes or a
# heredoc body is not a run (a heredoc fed to a shell and `$(...)` in double quotes are read as
# commands). Fails open: if awk, jq or segments.awk breaks, the command is allowed. This is a guard
# against agents' accidental mistakes, not a security boundary, and a broken guard must not block
# every Bash call. Chained commands and prefixes (`sudo`, `time`, `nohup`, `env`, VAR=value) are seen; `xargs` and
# `bash -c '...'` are known gaps; `git -C dir stash` is read with its dir.
set -uo pipefail

input=$(cat)
command=$(printf '%s' "$input" | jq -r '.tool_input.command // empty' 2>/dev/null) || exit 0
cwd=$(printf '%s' "$input" | jq -r '.cwd // empty' 2>/dev/null) || exit 0
[ -n "$command" ] || exit 0
[ -n "$cwd" ] || cwd=$PWD

in_worktree() {
  case "$1" in */.claude/worktrees/* | */.claude/worktrees) return 0 ;; esac
  return 1
}

stash_re='^git( +-[^ ]+( +[^- ][^ ]*)?)* +stash( +([^ ]+))?'
stashing=0
where_in=0
in_worktree "$cwd" && where_in=1
while IFS= read -r segment; do
  segment=$(printf '%s' "$segment" | sed -E 's/^[[:space:]]+//')
  while [[ "$segment" =~ ^([A-Za-z_][A-Za-z0-9_]*=[^[:space:]]*|env|command|sudo|time|nohup)[[:space:]]+ ]]; do
    segment=${segment#"${BASH_REMATCH[0]}"}
  done
  if [[ "$segment" =~ ^cd[[:space:]]+([^[:space:]]+) ]]; then
    t=${BASH_REMATCH[1]}
    t=${t#[\"\']}
    t=${t%[\"\']}
    case "$t" in /*) abs=$t ;; "~"*) abs="$HOME${t#"~"}" ;; *) abs="$cwd/$t" ;; esac
    in_worktree "$abs" && where_in=1
  elif [[ "$segment" =~ $stash_re ]]; then
    sub=${BASH_REMATCH[4]:-}
    # git -C <dir> stash: the directory decides.
    if [[ "$segment" =~ ^git[[:space:]]+-C[[:space:]]+([^[:space:]]+) ]]; then
      c=${BASH_REMATCH[1]}
      case "$c" in /*) abs=$c ;; *) abs="$cwd/$c" ;; esac
      in_worktree "$abs" && where_in=1
    fi
    case "$sub" in
      list | show) ;;
      *) stashing=1 ;;
    esac
  fi
done < <(printf '%s' "$command" | awk -f "$(dirname "$0")/segments.awk" 2>/dev/null)

[ "$stashing" -eq 1 ] && [ "$where_in" -eq 1 ] || exit 0

msg="Blocked: git stash in a worktree under .claude/worktrees/. All worktrees share one stash, so a stash or pop can take another session's work. Set work aside with a work-in-progress commit on your own branch, or save a patch file (git diff > file.patch). Git has no \"shelve\"; that is a JetBrains IDE feature. Only git stash list and git stash show are allowed."
jq -n --arg r "$msg" '{hookSpecificOutput: {hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: $r}}'
exit 0
