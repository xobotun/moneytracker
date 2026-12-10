#!/usr/bin/env bash
# The local merge gate: lint, the behaviour-change check (after lint, which may
# reformat), the story catalogue's format check, type-check, unit tests, the
# zone-sensitive spec files the branch changed under four time zones, build
# (with its postbuild check), the undefined-Tailwind-classes check, and the
# samples check when there is something to read. Each step's whole output goes
# to .gate/<step>.log; nothing is piped. Exit code is non-zero when any step
# failed.
#
#   bash scripts/gate.sh [--keep-going]
#   GATE_ONLY=lint,type-check bash scripts/gate.sh     # a subset
#
# Steps: lint, behaviour, stories, type-check, test-unit, test-zones-changed,
# build, classes, test-samples.
#   behaviour           node scripts/check-behaviour-change.mjs: a tagged test the
#                       branch changed needs a `Behaviour-change:` line (a commit of
#                       the branch, or merge-task.sh --trailer, via MT_TRAILERS)
#   stories             node scripts/check-stories.mjs
#   test-zones-changed  node scripts/test-zones.mjs --changed

cd "$(dirname "$0")/.." || exit 2

KEEP_GOING=0
for arg in "$@"; do
  case "$arg" in
    --keep-going) KEEP_GOING=1 ;;
    *) echo "gate: unknown argument $arg" >&2; exit 2 ;;
  esac
done

LOG_DIR=.gate
mkdir -p "$LOG_DIR"
ONLY="${GATE_ONLY:-}"

# In a worktree whose node_modules is a symlink, vue-tsc's build info is shared.
TC_FORCE=()
if [ -L node_modules ]; then TC_FORCE=(-- --force); fi

SUMMARY=()
FAILED=0
STOP=0

wanted() {
  [ -z "$ONLY" ] && return 0
  case ",$ONLY," in *",$1,"*) return 0 ;; esac
  return 1
}

# key_count <step> <log>: a short fact from the log
key_count() {
  case "$1" in
    lint)
      grep -Eh 'Found [0-9]+ warnings? and [0-9]+ errors?|[0-9]+ problems? \([0-9]+ errors?, [0-9]+ warnings?\)' "$2" | tr '\n' ' '
      ;;
    test-unit | test-samples)
      sed $'s/\033\\[[0-9;]*m//g' "$2" | grep -E '^ *(Tests|Test Files) ' | sed 's/^ *//' | tr '\n' ' '
      ;;
    classes) grep -E '^classes:' "$2" | tail -1 ;;
    behaviour) grep -E '^behaviour:' "$2" | tail -1 ;;
    stories) grep -E '^total:' "$2" | tail -1 ;;
    test-zones-changed) grep -E '^test-zones:' "$2" | tail -1 ;;
    build) grep -E 'built in|precache' "$2" | tail -1 ;;
    *) echo "" ;;
  esac
}

run_step() {
  local name="$1"
  shift
  wanted "$name" || return 0
  if [ "$STOP" = 1 ]; then
    SUMMARY+=("$(printf '%-18s %-8s %6s  %s' "$name" "not run" "-" "an earlier step failed")")
    return 0
  fi
  local log="$LOG_DIR/$name.log" start end code status
  echo "gate: $name ..."
  start=$(date +%s)
  "$@" >"$log" 2>&1
  code=$?
  end=$(date +%s)
  local key
  key=$(key_count "$name" "$log")
  status="ok"
  if [ "$code" -ne 0 ]; then
    status="FAIL"
    FAILED=1
    if [ "$KEEP_GOING" = 0 ]; then STOP=1; fi
  elif [[ "$key" =~ ^[a-z-]+:\ skipped ]]; then
    # the step's script said it had nothing to do (behaviour, test-zones-changed)
    status="skipped"
  fi
  SUMMARY+=("$(printf '%-18s %-8s %5ss  exit %s  %s' "$name" "$status" "$((end - start))" "$code" "$key")")
}

skip_step() {
  wanted "$1" || return 0
  SUMMARY+=("$(printf '%-18s %-8s %6s  %s' "$1" "skipped" "-" "$2")")
}

STEPS="lint,behaviour,stories,type-check,test-unit,test-zones-changed,build,classes,test-samples"
if [ -n "$ONLY" ]; then
  matched=0
  for name in ${STEPS//,/ }; do wanted "$name" && matched=1; done
  if [ "$matched" = 0 ]; then
    echo "gate: no step matched GATE_ONLY=$ONLY; valid steps: $STEPS" >&2
    exit 2
  fi
fi

run_step lint npm run lint
run_step behaviour node scripts/check-behaviour-change.mjs
run_step stories node scripts/check-stories.mjs
run_step type-check npm run type-check "${TC_FORCE[@]}"
run_step test-unit npm run test:unit -- --run
run_step test-zones-changed node scripts/test-zones.mjs --changed
run_step build npm run build
run_step classes node scripts/check-tailwind-classes.mjs
if [ -d report-samples ] || [ -n "${MT_SAMPLES_DIR:-}" ]; then
  run_step test-samples npm run test:samples
else
  skip_step test-samples "no report-samples/ and no MT_SAMPLES_DIR"
fi

echo
echo "gate summary (logs in $LOG_DIR/)"
for line in "${SUMMARY[@]}"; do echo "  $line"; done
if [ "$FAILED" = 1 ]; then
  echo "gate: FAILED"
  exit 1
fi
echo "gate: passed"
