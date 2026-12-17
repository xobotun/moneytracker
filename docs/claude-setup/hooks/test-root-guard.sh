#!/bin/bash
# Tests root-guard.sh (or the script given as $1) by feeding hook JSON in.
HOOK=${1:-$(dirname "$0")/root-guard.sh}
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
mkdir -p "$T/coord" "$T/plain"
echo '{"customTitle":"x-manager-1"}' > "$T/coord/custom-title.json"
echo '{"customTitle":"budget-feature"}' > "$T/plain/custom-title.json"
: > "$T/coord.jsonl"; : > "$T/plain.jsonl"
pass=0; fail=0
run() { # expect session(coord|plain) agent(0|1) command
  local exp=$1 sess=$2 ag=$3 cmd=$4 j out got
  j=$(jq -n --arg c "$cmd" --arg tp "$T/$sess.jsonl" --argjson ag "$ag" \
    '{tool_input:{command:$c},transcript_path:$tp} + (if $ag==1 then {agent_id:"a1"} else {} end)')
  out=$(printf '%s' "$j" | bash "$HOOK")
  case "$out" in *'"ask"'*) got=ask ;; *) got=allow ;; esac
  if [ "$got" = "$exp" ]; then pass=$((pass+1)); else fail=$((fail+1)); echo "FAIL expected $exp got $got: [$sess agent=$ag] $cmd"; fi
}
for c in 'npm run lint' 'cd x && npm run build' 'npx vitest run a.spec.ts' 'FOO=1 npm test' 'npm run gate -- --keep-going'; do run ask coord 0 "$c"; done
for c in 'grep -rn vitest src' 'cat playwright.config.ts' 'git commit -m "docs: run npm run lint first"' 'ls node_modules/.bin/tsc' 'npm run dev' 'npm ls' 'git status' $'cat <<EOF\nnpm run lint\nEOF'; do run allow coord 0 "$c"; done
run allow coord 1 'npm run lint'; run allow coord 1 'npx vitest run'
run allow plain 0 'npm run lint'; run allow plain 0 'cd x && npm run build'
echo "pass=$pass fail=$fail"
[ "$fail" -eq 0 ]
