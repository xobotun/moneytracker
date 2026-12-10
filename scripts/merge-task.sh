#!/usr/bin/env bash
# Merge a task branch into main behind the gate, one merge at a time.
# Run it from the main checkout, on main, with a clean working tree:
#
#   scripts/merge-task.sh <branch> [--trailer "<line>"]... [-m "<subject>"]
#
# It takes a lock (a directory, .git/merge-task.lock, holding the PID; a lock
# whose process is gone is stale and is taken over), starts
# `git merge --no-ff --no-commit <branch>`, runs the gate (`npm run gate`, or
# $GATE_CMD, which tests use) with the --trailer lines exported as MT_TRAILERS
# (one per line), and on success commits "Merge <branch>: <subject>" (subject:
# -m, else the branch's last commit subject), then removes the branch's
# worktree (the branch stays). The commit's message is the subject, a blank
# line, then the --trailer lines and every `Behaviour-change:` line of the
# branch's commits (`git log HEAD..MERGE_HEAD`), each once, so the records land
# on main's first-parent history. On a failure the merge is aborted; when unit
# tests failed, each failing spec file is first re-run alone on the merged
# tree, and the summary says per file whether it passes alone (then it is
# flaky under load).
#
# --trailer may be given more than once. The gate's `behaviour` step
# (scripts/check-behaviour-change.mjs) needs a `Behaviour-change: <ID>[, <ID>…]
# <what changed> (<the decision behind it>)` line, in a commit of the branch or
# a --trailer, for each rule ID of a tagged test the branch changed. Known
# limit: helpers and fixture files outside spec files are not traced, so a
# changed helper that changes what a tagged test means is not caught; review
# must catch it (docs/plans/2026-12-10-stories-build-design.md §3.4).
#
# Exit codes: 0 merged (or nothing to merge), 1 refused or failed, 2 bad use.

BRANCH=""
TRAILERS=()
SUBJECT=""
while [ $# -gt 0 ]; do
  case "$1" in
    --trailer) TRAILERS+=("${2:?--trailer needs a line}"); shift 2 ;;
    -m) SUBJECT="${2:?-m needs a subject}"; shift 2 ;;
    -*) echo "merge-task: unknown option $1" >&2; exit 2 ;;
    *)
      if [ -n "$BRANCH" ]; then echo "merge-task: one branch only" >&2; exit 2; fi
      BRANCH="$1"; shift ;;
  esac
done
if [ -z "$BRANCH" ]; then
  echo "usage: scripts/merge-task.sh <branch> [--trailer \"<line>\"]... [-m \"<subject>\"]" >&2
  exit 2
fi

TOP=$(git rev-parse --show-toplevel) || exit 2
cd "$TOP" || exit 2
GIT_COMMON=$(cd "$(git rev-parse --git-common-dir)" && pwd)
LOCK="$GIT_COMMON/merge-task.lock"

die() { echo "merge-task: $*" >&2; exit 1; }

# --- checks that need no lock
[ "$(git rev-parse --abbrev-ref HEAD)" = "main" ] || die "not on main (on $(git rev-parse --abbrev-ref HEAD)); run it from the main checkout"
git rev-parse --verify --quiet "refs/heads/$BRANCH" >/dev/null || die "no local branch $BRANCH"

# --- the lock
acquire_lock() {
  local tries=0 waits=0 pid age mtime
  while ! mkdir "$LOCK" 2>/dev/null; do
    pid=$(cat "$LOCK/pid" 2>/dev/null)
    if [ -n "$pid" ]; then
      if kill -0 "$pid" 2>/dev/null; then
        die "another merge is running (pid $pid, $LOCK)"
      fi
    else
      # no pid yet: a run may be between its mkdir and writing the pid; only an
      # old empty lock directory is stale
      mtime=$(stat -f %m "$LOCK" 2>/dev/null || stat -c %Y "$LOCK" 2>/dev/null || echo 0)
      age=$(($(date +%s) - mtime))
      if [ "$age" -lt 5 ]; then
        waits=$((waits + 1))
        [ "$waits" -le 3 ] || die "another merge is starting ($LOCK is fresh and empty)"
        sleep 1
        continue
      fi
    fi
    tries=$((tries + 1))
    [ "$tries" -le 3 ] || die "cannot take $LOCK"
    echo "merge-task: removing stale lock (pid ${pid:-none})"
    rm -rf "$LOCK"
  done
  echo $$ >"$LOCK/pid.tmp" && mv "$LOCK/pid.tmp" "$LOCK/pid"
}
acquire_lock
MERGING=0
cleanup() {
  if [ "$MERGING" = 1 ]; then git merge --abort >/dev/null 2>&1; fi
  rm -rf "$LOCK"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# --- clean tree (ignored files such as .gate/ do not count)
if [ -n "$(git status --porcelain)" ]; then
  git status --short >&2
  die "working tree is dirty; commit or remove the changes first"
fi

[ -n "$SUBJECT" ] || SUBJECT=$(git log -1 --format=%s "$BRANCH")
BEFORE=$(git rev-parse HEAD)

echo "merge-task: merging $BRANCH into main"
if ! git merge --no-ff --no-commit "$BRANCH"; then
  MERGING=1
  echo "merge-task: the merge has conflicts; aborting. Conflicting files:" >&2
  git diff --name-only --diff-filter=U >&2
  die "FAILED: conflicts (merge aborted, main untouched)"
fi
if [ ! -f "$GIT_COMMON/MERGE_HEAD" ] && ! git rev-parse -q --verify MERGE_HEAD >/dev/null; then
  echo "merge-task: nothing to merge, $BRANCH is already in main"
  exit 0
fi
MERGING=1

# logs of an earlier run must not be read as this run's
rm -f .gate/*.log 2>/dev/null
GATE_CMD="${GATE_CMD:-npm run gate}"
MT_TRAILERS=""
if [ "${#TRAILERS[@]}" -gt 0 ]; then MT_TRAILERS=$(printf '%s\n' "${TRAILERS[@]}"); fi
export MT_TRAILERS
echo "merge-task: running the gate: $GATE_CMD"
$GATE_CMD
GATE_CODE=$?

REPORT=()
if [ "$GATE_CODE" -eq 0 ] && [ -n "$(git diff --name-only)" ]; then
  echo "merge-task: the gate changed files (lint --fix?):" >&2
  git diff --name-only >&2
  REPORT+=("the gate passed but modified tracked files; commit those fixes on $BRANCH and merge again")
  GATE_CODE=1
fi

if [ "$GATE_CODE" -ne 0 ]; then
  # re-run each failing spec file alone, on the merged tree, before aborting
  LOG=.gate/test-unit.log
  if [ -f "$LOG" ] && grep -qE '^ *(FAIL|×) ' "$LOG" 2>/dev/null; then
    FILES=$(grep -Eo '(FAIL|×) +[^ ]+\.(spec|test)\.[tj]sx?' "$LOG" | sed -E 's/^(FAIL|×) +//' | sort -u)
    for f in $FILES; do
      if [ -f "$f" ] && npx vitest run "$f" >".gate/rerun.log" 2>&1; then
        REPORT+=("$f: fails in the full run, PASSES alone: flaky under load, run the merge again")
      else
        REPORT+=("$f: fails alone too: a real failure")
      fi
    done
  fi
  git merge --abort >/dev/null 2>&1
  MERGING=0
  echo
  echo "merge-task: FAILED (gate exit $GATE_CODE); merge aborted, main is at $(git rev-parse --short HEAD)"
  for line in "${REPORT[@]}"; do echo "  $line"; done
  exit 1
fi

# the --trailer lines, then the branch's Behaviour-change lines; each line once
RECORD_LINES=$(
  {
    if [ "${#TRAILERS[@]}" -gt 0 ]; then printf '%s\n' "${TRAILERS[@]}"; fi
    git log --format=%B HEAD..MERGE_HEAD | grep -E '^Behaviour-change:'
  } | sed -e 's/[[:space:]]*$//' -e '/^$/d' | awk '!seen[$0]++'
)
MSG="Merge $BRANCH: $SUBJECT"
if [ -n "$RECORD_LINES" ]; then
  MSG="$MSG

$RECORD_LINES"
fi
if ! git commit -q -m "$MSG"; then
  die "the commit failed (merge left for you to inspect)"
fi
MERGING=0
HASH=$(git rev-parse --short HEAD)

# --- remove the branch's worktree, keep the branch
WT_NOTE="no worktree"
WT=$(git worktree list --porcelain | awk -v b="refs/heads/$BRANCH" '/^worktree /{p=substr($0,10)} $0=="branch " b {print p}')
if [ -n "$WT" ] && [ "$WT" != "$TOP" ]; then
  if git worktree remove "$WT" 2>/dev/null; then
    WT_NOTE="removed worktree $WT"
  else
    WT_NOTE="worktree $WT kept (git refused to remove it: uncommitted or untracked files)"
  fi
fi

echo
echo "merge-task: merged $BRANCH into main"
echo "  commit:   $HASH ($(git log -1 --format=%s))"
echo "  files:    $(git diff --shortstat "$BEFORE" HEAD)"
echo "  gate:     passed ($GATE_CMD)"
echo "  worktree: $WT_NOTE"
echo "  branch:   $BRANCH kept"
echo "  not pushed: push only when Pavel asks"
exit 0
