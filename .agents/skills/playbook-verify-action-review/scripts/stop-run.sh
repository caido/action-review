#!/usr/bin/env bash
# Stop the process recorded by start-run.sh when it is still that same run.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=SCRIPTDIR/_common.sh
source "${SCRIPT_DIR}/_common.sh"

usage() {
  printf 'Usage: stop-run.sh --state <file> [--timeout <seconds>]\n' >&2
}

state=""
timeout="2"
while [ "$#" -gt 0 ]; do
  case "$1" in
  --state)
    shift
    if [ "$#" -eq 0 ]; then
      usage
      exit 1
    fi
    state="$1"
    shift
    ;;
  --timeout)
    shift
    if [ "$#" -eq 0 ]; then
      usage
      exit 1
    fi
    timeout="$1"
    shift
    ;;
  *)
    usage
    exit 1
    ;;
  esac
done

if [ -z "$state" ]; then
  usage
  exit 1
fi
if ! is_positive_int "$timeout"; then
  printf 'stop-run: timeout must be a positive integer\n' >&2
  exit 1
fi
if [ ! -f "$state" ]; then
  printf 'stop-run: no state at %s\n' "$state" >&2
  exit 0
fi
if ! parse_state_file "$state"; then
  printf 'stop-run: state file %s is not a recorded run\n' "$state" >&2
  exit 1
fi

pid="$verify_run_pid"
lstart="$verify_run_lstart"
exe="$verify_run_exe"

# A reused pid is not this run, so it is never signaled. A dead leader can
# leave children in the recorded process group; those children are still this run.
run_status=0
get_run_status "$pid" "$lstart" "$exe" || run_status=$?
if [ "$run_status" -eq 1 ]; then
  printf 'stop-run: pid %s is not the recorded run\n' "$pid" >&2
  exit 1
fi

group_is_clear() {
  local members
  members="$(get_group_pids "$pid")"
  [ -z "$members" ]
}

if [ "$run_status" -eq 2 ] && group_is_clear; then
  exit 0
fi

refuse_reused_pid() {
  run_status=0
  get_run_status "$pid" "$lstart" "$exe" || run_status=$?
  if [ "$run_status" -eq 1 ]; then
    printf 'stop-run: pid %s is not the recorded run\n' "$pid" >&2
    exit 1
  fi
}

wait_for_group() {
  local started="$SECONDS"
  while [ $((SECONDS - started)) -le "$timeout" ]; do
    refuse_reused_pid
    if group_is_clear; then
      exit 0
    fi
    sleep 0.1
  done
}

signal_process_group TERM "$pid" || true
wait_for_group
refuse_reused_pid
signal_process_group KILL "$pid" || true
wait_for_group

printf 'stop-run: pid %s is still running\n' "$pid" >&2
exit 1
