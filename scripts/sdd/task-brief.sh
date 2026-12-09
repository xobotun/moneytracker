#!/usr/bin/env bash
# Extracts one task's text from an implementation plan into a file the implementer reads in
# one call. Wraps the idea of the superpowers plugin's task-brief helper, with two changes:
#   - the brief stops at the end of the task's own section: the next heading of the same or a
#     higher level (a "## Wave" or "## Calls made while planning/building" heading) ends it, so
#     the last task never runs on into the plan's calls sections;
#   - the ledger's ROUTE lines for the task (progress.md lines containing "ROUTE" and the task
#     id) are appended, so what earlier tasks routed to this one reaches its implementer.
#
# Usage: scripts/sdd/task-brief.sh [-l LEDGER] PLAN_FILE TASK_ID [OUTFILE]
#   TASK_ID is what follows "Task" in the heading ("22", "P14", "6b"). A ledger names a task
#   "T22" or "Task 22" when the id is a number, and "P14" when it has a letter.
#   LEDGER defaults to <workspace>/progress.md. OUTFILE defaults to <workspace>/task-<id>-brief.md.
# The workspace is <main checkout>/.superpowers/sdd/<plan-basename>/, the main checkout being the
# one `git rev-parse --git-common-dir` names, also when run inside a worktree. SDD_ROOT overrides
# the main checkout (tests use it).
set -euo pipefail

ledger=""
if [ "${1:-}" = "-l" ]; then
  ledger=${2:-}
  shift 2 || { echo "-l needs a file" >&2; exit 2; }
fi
if [ $# -lt 2 ] || [ $# -gt 3 ]; then
  echo "usage: task-brief.sh [-l LEDGER] PLAN_FILE TASK_ID [OUTFILE]" >&2
  exit 2
fi
plan=$1
id=$2
[ -f "$plan" ] || { echo "no such plan file: $plan" >&2; exit 2; }

workspace() {
  local root common
  if [ -n "${SDD_ROOT:-}" ]; then
    root=$SDD_ROOT
  else
    common=$(git rev-parse --path-format=absolute --git-common-dir) || {
      echo "not inside a git working tree" >&2
      exit 2
    }
    root=$(dirname "$common")
  fi
  local dir="$root/.superpowers/sdd/$(basename "$plan" .md)"
  mkdir -p "$dir"
  printf '%s\n' "$dir"
}

if [ $# -eq 3 ]; then
  out=$3
else
  out="$(workspace)/task-${id}-brief.md"
fi
if [ -z "$ledger" ]; then
  if [ $# -eq 3 ]; then ledger=/dev/null; else ledger="$(workspace)/progress.md"; fi
fi

# The task's section: from its "Task <id>" heading to the next heading of the same or a higher
# level that is not a deeper sub-task (id plus a letter or dot). Fences hide headings.
TASK_ID="$id" awk '
  BEGIN { id = ENVIRON["TASK_ID"] }
  /^```/ { infence = !infence; if (intask) print; next }
  infence { if (intask) print; next }
  /^#+[ \t]+/ {
    match($0, /^#+/)
    depth = RLENGTH
    title = $0
    sub(/^#+[ \t]+/, "", title)
    if (title ~ /^Task[ \t]+[A-Za-z0-9]/) {
      tid = title
      sub(/^Task[ \t]+/, "", tid)
      match(tid, /^[A-Za-z0-9]+(\.[A-Za-z0-9]+)*/)
      tid = substr(tid, 1, RLENGTH)
      if (tid == id) { intask = 1; level = depth; found = 1; print; next }
      sub_of = intask && depth > level && substr(tid, 1, length(id)) == id && substr(tid, length(id) + 1, 1) ~ /[A-Za-z.]/
      if (sub_of) { print; next }
    }
    if (intask && depth <= level) { intask = 0 }
  }
  intask { print }
  END { if (!found) exit 3 }
' "$plan" > "$out" || {
  rc=$?
  rm -f "$out"
  [ "$rc" -eq 3 ] && echo "task ${id} not found in ${plan}" >&2
  exit "$rc"
}

# ROUTE lines for this task from the ledger.
if [ -f "$ledger" ]; then
  case "$id" in
    *[!0-9]*) pattern="(^|[^A-Za-z0-9])${id}([^A-Za-z0-9]|$)" ;;
    *) pattern="(^|[^A-Za-z0-9])(T|Task )${id}([^A-Za-z0-9]|$)" ;;
  esac
  routes=$(grep -E "ROUTE" "$ledger" | grep -E "$pattern" || true)
  if [ -n "$routes" ]; then
    {
      printf '\n## ROUTE lines from the ledger for task %s\n\n' "$id"
      printf '%s\n' "$routes"
    } >> "$out"
  fi
fi

echo "wrote ${out}: $(wc -l < "$out" | tr -d ' ') lines"
