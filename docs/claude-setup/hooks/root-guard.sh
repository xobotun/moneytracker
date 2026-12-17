#!/bin/bash
# PreToolUse hook (matcher Bash): a coordinating session is asked before it runs checks itself.
# Subagent calls (input has agent_id, or a transcript under /subagents/) are never stopped.
# A check counts only when it is the command word of a segment (after && || ; | newline and the
# prefixes cd, env, VAR=value, sudo, time, nohup); mentions in arguments, quotes or heredoc
# bodies do not. Segments come from segments.awk (copied from the moneytracker repo's hooks).
# Fails open: a missing or failing jq or awk allows the command.
input=$(cat)
agent_id=$(printf '%s' "$input" | jq -r '.agent_id // empty' 2>/dev/null) || exit 0
[ -n "$agent_id" ] && exit 0
tp=$(printf '%s' "$input" | jq -r '.transcript_path // empty' 2>/dev/null) || exit 0
case "$tp" in */subagents/*) exit 0 ;; esac
cmd=$(printf '%s' "$input" | jq -r '.tool_input.command // empty' 2>/dev/null) || exit 0
[ -n "$cmd" ] || exit 0

npm_re='^npm( +-[^ ]+)* +(run|run-script) +(lint|type-check|test[^ ]*|build|gate)( |$)|^npm( +-[^ ]+)* +(test|t)( |$)'
npx_re='^npx( +-[^ ]+)* +(vitest|eslint|playwright|vue-tsc|tsc|oxlint|vite +build)( |$)'
bare_re='^(vitest|eslint|oxlint|tsc|vue-tsc|playwright)( |$)|^vite +build( |$)'

found=0
while IFS= read -r seg; do
  seg=$(printf '%s' "$seg" | sed -E 's/^[[:space:]]+//')
  while [[ "$seg" =~ ^([A-Za-z_][A-Za-z0-9_]*=[^[:space:]]*|env|sudo|time|nohup)[[:space:]]+ ]]; do
    seg=${seg#"${BASH_REMATCH[0]}"}
  done
  # a path before the command word (./node_modules/.bin/vitest) counts by its basename
  first=${seg%% *}; rest=${seg#"$first"}
  case "$first" in */*) seg="${first##*/}$rest" ;; esac
  if [[ "$seg" =~ $npm_re || "$seg" =~ $npx_re || "$seg" =~ $bare_re ]]; then found=1; break; fi
done < <(printf '%s' "$cmd" | awk -f "$(dirname "$0")/segments.awk" 2>/dev/null)
[ "$found" -eq 1 ] || exit 0

title=""
dir="${tp%.jsonl}"
if [ -f "$dir/custom-title.json" ]; then
  title=$(jq -r '.customTitle // empty' "$dir/custom-title.json" 2>/dev/null | tail -1)
fi
if [ -z "$title" ] && [ -f "$tp" ]; then
  title=$(grep -o '"customTitle":"[^"]*"' "$tp" | tail -1 | sed 's/.*:"//;s/"$//')
fi
[ -z "$title" ] && exit 0
printf '%s' "$title" | grep -Eqi 'manager|brainstorm|lead|orchestrator|analyzer' || exit 0
echo '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"This session coordinates: hand checks to a Sonnet agent (global CLAUDE.md)."}}'
exit 0
