#!/usr/bin/env bash
# Start a command and record its pid, start time, and command line.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=SCRIPTDIR/_common.sh
source "${SCRIPT_DIR}/_common.sh"

usage() {
  printf 'Usage: start-run.sh --state <file> -- <command> [args...]\n' >&2
}

state=""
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
  --)
    shift
    break
    ;;
  *)
    usage
    exit 1
    ;;
  esac
done

if [ -z "$state" ] || [ "$#" -eq 0 ]; then
  usage
  exit 1
fi

state_dir="$(dirname "$state")"
if [ ! -d "$state_dir" ]; then
  printf 'start-run: state directory %s does not exist\n' "$state_dir" >&2
  exit 1
fi

if [ -f "$state" ]; then
  if parse_state_file "$state"; then
    old_status=0
    get_run_status "$verify_run_pid" "$verify_run_lstart" "$verify_run_exe" || old_status=$?
    # Status 1 is a reused pid, not this run. stop-run.sh will not signal it.
    if [ "$old_status" -eq 0 ] || { [ "$old_status" -eq 2 ] && [ -n "$(get_group_pids "$verify_run_pid")" ]; }; then
      printf 'start-run: %s records a run that is still active; run stop-run.sh first\n' "$state" >&2
      exit 1
    fi
  else
    printf 'start-run: state file %s is not a recorded run\n' "$state" >&2
    exit 1
  fi
fi

recorded="0"
pid=""
stop_unrecorded_group() {
  local status=$?
  trap - EXIT INT TERM
  if [ "$recorded" != "1" ] && [ -n "$pid" ]; then
    kill -KILL -"$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
    if [ "$status" -eq 0 ]; then
      status=1
    fi
  fi
  exit "$status"
}

set -m
"$@" &
pid="$!"
trap stop_unrecorded_group EXIT INT TERM
sleep 0.1

if ! kill -0 "$pid" 2>/dev/null; then
  kill -KILL -"$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
  printf 'start-run: command exited before it was recorded\n' >&2
  exit 1
fi

lstart="$(get_process_lstart "$pid")" || {
  signal_process_group KILL "$pid" || true
  printf 'start-run: could not read the start time of pid %s\n' "$pid" >&2
  exit 1
}
exe="$(get_process_exe "$pid")" || {
  signal_process_group KILL "$pid" || true
  printf 'start-run: could not read the executable of pid %s\n' "$pid" >&2
  exit 1
}
args="$(get_process_args "$pid")" || {
  signal_process_group KILL "$pid" || true
  printf 'start-run: could not read the command line of pid %s\n' "$pid" >&2
  exit 1
}

if ! write_state_file "$state" "$pid" "$lstart" "$exe" "$args"; then
  signal_process_group KILL "$pid" || true
  wait "$pid" 2>/dev/null || true
  printf 'start-run: could not write the state file %s\n' "$state" >&2
  exit 1
fi

if ! kill -0 "$pid" 2>/dev/null; then
  kill -KILL -"$pid" 2>/dev/null || true
  rm -f "$state"
  wait "$pid" 2>/dev/null || true
  printf 'start-run: command exited before it was recorded\n' >&2
  exit 1
fi

recorded="1"
disown "$pid"
