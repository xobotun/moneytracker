#!/usr/bin/env bash
# Tests the PreToolUse hooks in this folder by piping sample hook JSON into them.
# Usage: scripts/hooks/test-hooks.sh   (exit 0 when every case behaves, 1 otherwise)
# It builds throwaway git repositories in a temp folder and removes them afterwards.
set -uo pipefail

here=$(cd "$(dirname "$0")" && pwd)
npm_hook="$here/guard-npm-install.sh"
stash_hook="$here/guard-git-stash.sh"

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t

# plain: no worktrees, real node_modules. linked: node_modules is a symlink.
# withwt: real node_modules, but a worktree under .claude/worktrees/.
real_modules="$tmp/real-modules"
mkdir -p "$real_modules"
for name in plain linked withwt; do
  git init -q -b main "$tmp/$name"
  git -C "$tmp/$name" commit -q --allow-empty -m init
done
mkdir "$tmp/plain/node_modules" "$tmp/withwt/node_modules"
ln -s "$real_modules" "$tmp/linked/node_modules"
mkdir -p "$tmp/withwt/.claude"
git -C "$tmp/withwt" worktree add -q -b wt "$tmp/withwt/.claude/worktrees/wt"
# many: real node_modules and 80 worktrees, so `git worktree list` output is long enough that
# `grep -q` exits before git finishes writing (SIGPIPE under pipefail).
git init -q -b main "$tmp/many"
git -C "$tmp/many" commit -q --allow-empty -m init
mkdir "$tmp/many/node_modules"
for n in $(seq 1 80); do
  git -C "$tmp/many" worktree add -q -b "w$n" "$tmp/many/.claude/worktrees/with-a-fairly-long-worktree-name-number-$n"
done
mkdir "$tmp/plain/sub"
mkdir "$tmp/plain/sublinked"
ln -s "$real_modules" "$tmp/plain/sublinked/node_modules"

failures=0
cases=0

# check <hook> <expect: deny|allow> <cwd> <command>
check() {
  local hook=$1 expect=$2 cwd=$3 command=$4 json out got
  json=$(jq -n --arg c "$command" --arg d "$cwd" '{tool_name: "Bash", cwd: $d, tool_input: {command: $c}}')
  out=$(printf '%s' "$json" | bash "$hook")
  local rc=$?
  cases=$((cases + 1))
  if [ -z "$out" ]; then
    got=allow
  elif printf '%s' "$out" | jq -e '.hookSpecificOutput.hookEventName == "PreToolUse" and .hookSpecificOutput.permissionDecision == "deny" and (.hookSpecificOutput.permissionDecisionReason | length > 0)' >/dev/null 2>&1; then
    got=deny
  else
    got="malformed: $out"
  fi
  if [ "$got" != "$expect" ] || [ "$rc" -ne 0 ]; then
    failures=$((failures + 1))
    echo "FAIL ($(basename "$hook")): expected $expect, got $got (exit $rc): [$cwd] $command"
  fi
}

# ---- guard-npm-install: node_modules is a symlink ----
for c in 'npm install' 'npm i' 'npm ci' 'npm prune' 'npm install --save-dev x' 'npm i -D x' \
  'npm -g install x' 'npm --prefix web ci' 'CI=1 npm ci' 'env CI=1 npm ci' 'FOO=a BAR=b npm install' \
  'npm run build && npm install' 'npm run lint; npm ci' 'echo hi || npm i' 'git pull && npm ci && npm test' \
  $'echo a\nnpm install' '(npm ci)' 'npm add x'; do
  check "$npm_hook" deny "$tmp/linked" "$c"
done
for c in 'npm run build' 'npm test' 'npm run type-check -- --force' 'npm ls --all' 'npm run ci' \
  'npm run install-hooks' 'npm view vue version' 'echo "npm install"' 'git commit -m "never run npm install"' \
  'npm outdated' 'ls node_modules' 'pnpm install'; do
  check "$npm_hook" allow "$tmp/linked" "$c"
done

# only a mention: quoted arguments and heredoc bodies are not a run
for c in 'grep -rn "npm ci" docs/' "rg 'npm i' src" 'echo "run npm install later"' \
  'git commit -m "docs: never npm install in a worktree"' 'echo "a; npm ci"' "echo 'x && npm install'" \
  $'git commit -m "first line\nnpm install"' $'cat <<\'EOF\'\nnpm install\nEOF' \
  $'cat <<-EOF\n\tnpm ci\n\tEOF' $'cat <<EOF | grep x\nnpm ci\nEOF'; do
  check "$npm_hook" allow "$tmp/linked" "$c"
done
# a command after a heredoc is still a command
check "$npm_hook" deny "$tmp/linked" $'cat <<EOF\nhello\nEOF\nnpm ci'
for c in 'cd x && npm ci' 'npm ci && echo ok' 'FOO=1 npm install' 'sudo npm i' 'echo "a" && npm ci'; do
  check "$npm_hook" deny "$tmp/linked" "$c"
done

# a heredoc fed to a shell or interpreter is run; one fed to a reader of text is not
for c in $'bash <<EOF\nnpm install\nEOF' $'sh <<\'EOF\'\nnpm ci\nEOF' $'sudo bash <<-EOF\n\tnpm i\n\tEOF' \
  $'ssh host <<EOF\nnpm install\nEOF' $'python3 - <<EOF\nnpm ci\nEOF' $'env X=1 bash <<EOF\necho hi\nnpm ci\nEOF'; do
  check "$npm_hook" deny "$tmp/linked" "$c"
done
check "$npm_hook" allow "$tmp/linked" $'cat <<EOF\nnpm install\nEOF'
check "$npm_hook" allow "$tmp/linked" $'bash <<EOF\necho hi\nEOF'
# command substitution inside double quotes is run; single quotes are literal
for c in 'echo "$(npm install)"' 'echo "`npm ci`"' 'echo "a $(echo "b $(npm ci)") c"' 'echo "x $(cd y && npm i)"'; do
  check "$npm_hook" deny "$tmp/linked" "$c"
done
for c in 'echo "price: $5"' "echo '\$(npm install)'" 'echo "$(date) npm ci"' 'echo "$(date)"; npm run build'; do
  check "$npm_hook" allow "$tmp/linked" "$c"
done

# ---- guard-npm-install: a worktree exists, node_modules is real ----
check "$npm_hook" deny "$tmp/withwt" 'npm install'
check "$npm_hook" deny "$tmp/withwt" 'cd src && npm ci'
check "$npm_hook" allow "$tmp/withwt" 'npm run build'

# many worktrees: the answer must not depend on timing, so ask 30 times
for _ in $(seq 1 30); do
  check "$npm_hook" deny "$tmp/many" 'npm install'
done
# prefixes before npm
for c in 'sudo npm ci' 'time npm install' 'nohup npm i' 'sudo env CI=1 npm ci' 'time sudo npm prune'; do
  check "$npm_hook" deny "$tmp/linked" "$c"
done

# ---- guard-npm-install: nothing to protect ----
check "$npm_hook" allow "$tmp/plain" 'npm install'
check "$npm_hook" allow "$tmp/plain" 'npm ci && npm run build'
# a cd into a folder whose node_modules is a symlink counts
check "$npm_hook" deny "$tmp/plain" 'cd sublinked && npm install'
check "$npm_hook" deny "$tmp/plain" "cd $tmp/plain/sublinked; npm ci"
check "$npm_hook" allow "$tmp/plain" 'cd sub && npm install'
# an empty or odd payload is an allow
check "$npm_hook" allow "$tmp/linked" ''

# ---- guard-git-stash ----
wt=/repo/.claude/worktrees/agent-x
for c in 'git stash' 'git stash pop' 'git stash push -u -m tag' 'git stash drop' 'git stash apply' \
  'git stash save x' 'git stash -u' 'git stash clear' 'git add . && git stash' 'git status; git stash pop' \
  'GIT_PAGER=cat git stash' 'git -c core.x=1 stash' 'git stash branch x' 'git stash create'; do
  check "$stash_hook" deny "$wt" "$c"
done
for c in 'git stash list' 'git stash show' 'git stash show -p stash@{0}' 'git stash list --format=%H' \
  'git status' 'git log --stash' 'echo "git stash"' 'git commit -m "wip instead of git stash"' 'git diff > x.patch'; do
  check "$stash_hook" allow "$wt" "$c"
done
for c in "rg 'git stash' src" 'grep -rn "git stash" docs/' 'git commit -m "never git stash here"' \
  $'cat <<\'EOF\'\ngit stash\nEOF' 'echo "x; git stash pop"'; do
  check "$stash_hook" allow "$wt" "$c"
done
for c in $'bash <<EOF\ngit stash\nEOF' 'echo "$(git stash)"' 'echo "`git stash pop`"'; do
  check "$stash_hook" deny "$wt" "$c"
done
for c in $'cat <<EOF\ngit stash\nEOF' $'git commit -F - <<EOF\ngit stash\nEOF' 'echo "price: $5"'; do
  check "$stash_hook" allow "$wt" "$c"
done
for c in 'cd x && git stash' 'git stash && echo ok' 'FOO=1 git stash pop' 'sudo git stash'; do
  check "$stash_hook" deny "$wt" "$c"
done
for c in 'sudo git stash' 'time git stash pop' 'nohup git stash' 'sudo env X=1 git stash'; do
  check "$stash_hook" deny "$wt" "$c"
done
check "$stash_hook" allow /repo 'git stash'
check "$stash_hook" allow /repo 'git stash pop'
check "$stash_hook" deny /repo 'cd .claude/worktrees/agent-x && git stash'
check "$stash_hook" deny /repo 'git -C /repo/.claude/worktrees/agent-x stash pop'
check "$stash_hook" allow /repo 'git -C /repo/other stash list'
check "$stash_hook" deny "$wt/src" 'git stash'

echo "$cases cases, $failures failed"
[ "$failures" -eq 0 ]
