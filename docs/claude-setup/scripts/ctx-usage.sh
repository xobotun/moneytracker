#!/bin/bash
# ctx-usage.sh - print how much of a Claude Code session's context window is used.
# Same number as the status line (~/.claude/statusline-command.sh): tokens of the last
# API call = input_tokens + cache_creation_input_tokens + cache_read_input_tokens
# (output_tokens excluded), divided by the context window size.
#
# Usage:
#   ctx-usage.sh <session-id>        transcript ~/.claude/projects/*/<session-id>.jsonl
#   ctx-usage.sh <transcript.jsonl>  use the file directly
#   ctx-usage.sh                     newest transcript of the project folder for $PWD
# A session finds its own id from its scratchpad path:
#   /private/tmp/claude-501/<project>/<session-id>/scratchpad
# Window size is NOT in the transcript. Default: 1M for claude-opus-5*/claude-fable*,
# else 200k; bumped to 1M if usage exceeds it. Override: CTX_WINDOW=<tokens>.
# Flags: --plan prints only the plan-usage line (see plan_line below).
#   --max-age <min>  a cached plan figure older than this is not printed (default 10):
#                    "stale (N min old)" instead. Env: CTX_PLAN_MAX_AGE.
#   --tasks <session-id|transcript>  one line per subagent of that session (see tasks_report).
# The ctx line ends with "as of <time of the transcript record> (N min ago)". It is flagged
# "unreliable: ..." (second line) when over 100 %, when the last record included an advisor
# call, or when it jumped more than 30 points since the previous reading.
# Advisor calls: the record's top-level usage SUMS its iterations (the main model's calls plus
# the reviewer's "advisor_message" with the reviewer's own context), so it overstates the
# context. When usage.iterations exists, the reading uses the last iteration of type "message".
# Prints only token counts, percentage, ids and model name; never message content.
# --plan: print only plan usage (5h / 7d windows). Claude Code exposes these only in the
# status line's stdin JSON (rate_limits.five_hour / seven_day: used_percentage, resets_at);
# nothing local holds them. This reads ~/.claude/cache/statusline-rate-limits.json IF the
# status line writes it (not set up by default); otherwise it says "unavailable".
plan_line() {
  local c="$HOME/.claude/cache/statusline-rate-limits.json"
  [ -f "$c" ] || { echo "plan usage unavailable (only in status-line stdin JSON; no cache file $c)"; return 1; }
  local age=$(( $(date +%s) - $(stat -f %m "$c" 2>/dev/null || stat -c %Y "$c") ))
  local max=${PLAN_MAX_AGE:-${CTX_PLAN_MAX_AGE:-10}}
  if [ "$age" -gt $(( max * 60 )) ]; then
    echo "plan usage stale ($(( (age + 30) / 60 )) min old, limit ${max} min; the status line writes the cache only while a session redraws it)"; return 0
  fi
  local ago; if [ "$age" -lt 90 ]; then ago="${age}s"; elif [ "$age" -lt 5400 ]; then ago="$(( (age + 30) / 60 )) min"; else ago="$(( (age + 1800) / 3600 )) h"; fi
  jq -r --arg ago "$ago" '
    def w($x): if $x == null then "n/a"
      elif ($x.resets_at|tonumber) <= now then "reset since cache"
      else "\($x.used_percentage|round)% (resets \($x.resets_at|tonumber|strflocaltime("%a %H:%M")))" end;
    "plan 5h \(w(.five_hour)) · 7d \(w(.seven_day)) (cached \($ago) ago)"' "$c"
}
tasks_report() {
  local sess="$1" d
  d="$(dirname "$tf")/$(basename "$tf" .jsonl)/subagents"
  [ -d "$d" ] || { echo "no subagents folder $d" >&2; return 1; }
  local rows=""
  for jf in "$d"/agent-*.jsonl; do
    [ -f "$jf" ] || continue
    local mf="${jf%.jsonl}.meta.json" desc="" mdl=""
    [ -f "$mf" ] && desc=$(jq -r '.description // "?"' "$mf") && mdl=$(jq -r '.model // ""' "$mf")
    jq -r --arg desc "$desc" --arg mm "$mdl" --arg id "$(basename "$jf" .jsonl)" -s '
      [ .[] | select(.message.usage != null and ((.message.model // "") != "<synthetic>")) ]
      | group_by(.message.id // .uuid)
      | map({ts: (map(.timestamp) | min), te: (map(.timestamp) | max), model: .[0].message.model,
             u: (max_by(.message.usage.output_tokens // 0) | .message.usage)}) as $m
      | if ($m|length) == 0 then empty else
        [ $desc, ($mm | if . == "" then "-" else . end), ($m[0].model // "?"), $id,
          ([$m[].u.input_tokens // 0] | add), ([$m[].u.cache_read_input_tokens // 0] | add),
          ([$m[].u.cache_creation_input_tokens // 0] | add), ([$m[].u.output_tokens // 0] | add),
          ($m|length), ([$m[].ts]|min), ([$m[].te]|max) ] | @tsv end' "$jf"
  done > "$TMPROWS"
  [ -s "$TMPROWS" ] || { echo "no subagent usage in $d" >&2; return 1; }
  awk -F'\t' -v sid="${sid:0:8}" '
    function k(n){ return sprintf("%.0fk", n/1000) }
    { n++; d[n]=$1; mm[n]=$2; mo[n]=$3; fi[n]=$5; cr[n]=$6; cc[n]=$7; o[n]=$8; c[n]=$9; t0[n]=substr($10,6,11); t1[n]=substr($11,6,11); gsub("T"," ",t0[n]); gsub("T"," ",t1[n]);
      key=$3; ti[key]+=$5; tr[key]+=$6; tc[key]+=$7; to[key]+=$8; tn[key]++; tcalls[key]+=$9 }
    END {
      # sort indexes by output tokens descending
      for (i=1;i<=n;i++) idx[i]=i
      for (i=1;i<=n;i++) for (j=i+1;j<=n;j++) if (o[idx[j]]>o[idx[i]]) { x=idx[i]; idx[i]=idx[j]; idx[j]=x }
      printf "tasks of session %s: %d subagents (fresh-in = uncached input; times UTC, MM-DD HH:MM)\n", sid, n
      for (q=1;q<=n;q++) { i=idx[q]
        printf "  out %6s | fresh-in %5s | cache-read %8s | cache-created %7s | %3d calls | %-15s | %s..%s | %s\n", k(o[i]), k(fi[i]), k(cr[i]), k(cc[i]), c[i], mo[i], t0[i], t1[i], d[i] }
      print "totals per model:"
      for (m in tn) printf "  %-22s %3d agents | fresh in %7s | cache read %8s | cache created %7s | out %7s\n", m, tn[m], k(ti[m]), k(tr[m]), k(tc[m]), k(to[m])
    }' "$TMPROWS"
}
PLAN_ONLY=0; MODE=""; arg=""
while [ $# -gt 0 ]; do
  case "$1" in
    --plan) PLAN_ONLY=1;;
    --max-age) PLAN_MAX_AGE="$2"; shift;;
    --tasks) MODE=tasks;;
    *) arg="$1";;
  esac; shift
done
if [ "$PLAN_ONLY" = 1 ]; then plan_line; exit $?; fi
if [ -z "$arg" ]; then
  dir="$HOME/.claude/projects/$(pwd | sed 's/[\/.]/-/g')"
  f=$(ls -t "$dir"/*.jsonl 2>/dev/null | head -1)
  [ -z "$f" ] && { echo "no transcript in $dir" >&2; exit 1; }
elif [ -f "$arg" ]; then f="$arg"
else
  f=$(ls -t "$HOME"/.claude/projects/*/"$arg".jsonl 2>/dev/null | head -1)
  [ -z "$f" ] && { echo "no transcript for session $arg" >&2; exit 1; }
fi
sid=$(basename "$f" .jsonl)
if [ "$MODE" = tasks ]; then
  tf="$f"; TMPROWS=$(mktemp); trap 'rm -f "$TMPROWS"' EXIT
  tasks_report; exit $?
fi
# One TSV row per distinct assistant message of the main thread: id, time, tokens, model, advisor flag
# (tokens = last "message" iteration when iterations exist, else the record's own usage).
rows=$(jq -r 'select(.message.usage != null and (.isSidechain != true) and ((.message.model // "") != "<synthetic>"))
  | .message as $m | $m.usage as $u
  | ($u.iterations // []) as $it
  | ([$it[] | select(.type == "message")] | last) as $last
  | ($last // $u) as $x
  | [$m.id // "", .timestamp // "", (($x.input_tokens // 0) + ($x.cache_creation_input_tokens // 0) + ($x.cache_read_input_tokens // 0)),
     ($m.model // "unknown"), (if ([$it[] | select(.type == "advisor_message")] | length) > 0 then 1 else 0 end),
     (($u.input_tokens // 0) + ($u.cache_creation_input_tokens // 0) + ($u.cache_read_input_tokens // 0))] | @tsv' "$f" 2>/dev/null | awk -F'\t' '$3 > 0')
[ -z "$rows" ] && { echo "no usage entry in $f" >&2; exit 1; }
last=$(printf '%s\n' "$rows" | tail -1)
IFS=$'\t' read -r lid lts tokens model adv rawtokens <<<"$last"
prev=$(printf '%s\n' "$rows" | awk -F'\t' -v id="$lid" '$1 != id' | tail -1)
ptokens=$(printf '%s' "$prev" | cut -f3)
win=${CTX_WINDOW:-}
if [ -z "$win" ]; then
  case "$model" in claude-opus-5*|claude-fable*) win=1000000;; *) win=200000;; esac
  [ "$tokens" -gt "$win" ] && win=1000000
fi
pct=$(( (tokens * 100 + win / 2) / win ))
k() { echo $(( ($1 + 500) / 1000 )); }
w=$(k "$win"); [ "$win" -ge 1000000 ] && [ $((win % 1000000)) -eq 0 ] && w="$((win/1000000))M" || w="${w}k"
rec_epoch=$(date -j -u -f "%Y-%m-%dT%H:%M:%S" "${lts%%.*}" +%s 2>/dev/null || date -u -d "${lts%%.*}Z" +%s 2>/dev/null)
rec_local=$(date -r "$rec_epoch" +%H:%M 2>/dev/null || date -d "@$rec_epoch" +%H:%M)
ageSec=$(( $(date +%s) - rec_epoch )); ageMin=$(( (ageSec + 30) / 60 ))
echo "ctx ${pct}% ($(k "$tokens")k/${w}) session ${sid:0:8} model $model (file $f) as of ${rec_local} (${ageMin} min ago)"
reasons=""
if [ "$pct" -gt 100 ]; then reasons="over 100 %"; fi
if [ "$adv" = 1 ]; then
  rawpct=$(( (rawtokens * 100 + win / 2) / win ))
  reasons="${reasons:+$reasons; }taken right after an advisor call (record sums the reviewer's context too: raw ${rawpct}%; shown figure is the main model's last call)"
fi
if [ -n "$ptokens" ]; then
  diffpts=$(( (tokens - ptokens) * 100 / win ))
  [ "${diffpts#-}" -gt 30 ] && reasons="${reasons:+$reasons; }jump of ${diffpts} points since the previous reading (compaction or clear also does this)"
fi
[ -n "$reasons" ] && echo "unreliable: ${reasons}; read again after your next normal turn"
plan_line 2>/dev/null
exit 0
