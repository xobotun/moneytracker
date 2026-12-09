#!/usr/bin/env bash
# Writes a review package for a task branch: the commit list, the stat summary and the net diff
# with extended context, into one file the reviewer reads in one call. Wraps the idea of the
# superpowers plugin's review-package helper, with two changes:
#   - the range starts at `git merge-base BASE BRANCH`, never at the head of BASE at dispatch
#     time, so work merged into BASE since the branch started is not shown as the branch's own
#     deletions, and the head you pass is the branch, not whatever is checked out;
#   - the package goes into the main checkout's .superpowers/sdd/<plan-basename>/, found through
#     `git rev-parse --git-common-dir`, also when run inside a worktree.
#
# Usage: scripts/sdd/review-package.sh PLAN_FILE BASE BRANCH [OUTFILE]
#   BASE and BRANCH are any refs (a branch name or a commit). Default OUTFILE:
#   <main checkout>/.superpowers/sdd/<plan-basename>/review-<mergebase7>..<branch7>.diff
# SDD_ROOT overrides the main checkout (tests use it). Exit 3: BRANCH has no commit past the
# merge base.
set -euo pipefail

if [ $# -lt 3 ] || [ $# -gt 4 ]; then
  echo "usage: review-package.sh PLAN_FILE BASE BRANCH [OUTFILE]" >&2
  exit 2
fi
plan=$1
base=$2
branch=$3
[ -f "$plan" ] || { echo "no such plan file: $plan" >&2; exit 2; }

git rev-parse --verify --quiet "${base}^{commit}" >/dev/null || { echo "bad BASE: $base" >&2; exit 2; }
git rev-parse --verify --quiet "${branch}^{commit}" >/dev/null || { echo "bad BRANCH: $branch" >&2; exit 2; }
mb=$(git merge-base "$base" "$branch") || { echo "no merge base for ${base} and ${branch}" >&2; exit 3; }
[ "$(git rev-list --count "${mb}..${branch}")" -gt 0 ] || { echo "empty commit range: ${mb}..${branch}" >&2; exit 3; }

if [ $# -eq 4 ]; then
  out=$4
else
  if [ -n "${SDD_ROOT:-}" ]; then
    root=$SDD_ROOT
  else
    root=$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")
  fi
  dir="$root/.superpowers/sdd/$(basename "$plan" .md)"
  mkdir -p "$dir"
  out="$dir/review-$(git rev-parse --short "$mb")..$(git rev-parse --short "$branch").diff"
fi

{
  echo "# Review package: ${mb}..${branch} (merge base of ${base} and ${branch})"
  echo
  echo "## Commits"
  git log --oneline "${mb}..${branch}"
  echo
  echo "## Files changed"
  git diff --stat "${mb}..${branch}"
  echo
  echo "## Diff"
  git diff -U10 "${mb}..${branch}"
} > "$out"

echo "wrote ${out}: $(git rev-list --count "${mb}..${branch}") commit(s), $(wc -c < "$out" | tr -d ' ') bytes"
