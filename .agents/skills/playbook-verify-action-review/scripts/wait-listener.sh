#!/usr/bin/env bash
# Wait until the recorded run is listening on a TCP port.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=SCRIPTDIR/_common.sh
source "${SCRIPT_DIR}/_common.sh"

usage() {
  printf 'Usage: wait-listener.sh --state <file> --port <port> --timeout <seconds>\n' >&2
}

state=""
port=""
timeout=""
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
  --port)
    shift
    if [ "$#" -eq 0 ]; then
      usage
      exit 1
    fi
    port="$1"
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

if [ -z "$state" ] || [ -z "$port" ] || [ -z "$timeout" ]; then
  usage
  exit 1
fi
if ! is_positive_int "$port" || [ "$port" -gt 65535 ]; then
  printf 'wait-listener: port must be a positive integer\n' >&2
  exit 1
fi
if ! is_positive_int "$timeout"; then
  printf 'wait-listener: timeout must be a positive integer\n' >&2
  exit 1
fi
if ! parse_state_file "$state"; then
  printf 'wait-listener: state file %s is not a recorded run\n' "$state" >&2
  exit 1
fi

pid="$verify_run_pid"
lstart="$verify_run_lstart"
exe="$verify_run_exe"
started="$SECONDS"

while [ $((SECONDS - started)) -le "$timeout" ]; do
  same_status=0
  get_run_status "$pid" "$lstart" "$exe" || same_status=$?
  if [ "$same_status" -ne 0 ]; then
    printf 'wait-listener: pid %s is not the recorded run\n' "$pid" >&2
    exit 1
  fi

  listeners=""
  listener_status=0
  listeners="$(get_listener_pids "$port")" || listener_status=$?
  if [ "$listener_status" -ne 0 ]; then
    printf 'wait-listener: could not identify the listener on port %s\n' "$port" >&2
    exit 1
  fi
  if [ -z "$listeners" ]; then
    sleep 0.2
    continue
  fi

  foreign=""
  ours=""
  listener=""
  while IFS= read -r listener || [ -n "$listener" ]; do
    [ -n "$listener" ] || continue
    if is_descendant_of "$listener" "$pid"; then
      ours="1"
    else
      foreign="$listener"
    fi
  done <<EOF
$listeners
EOF
  if [ -n "$foreign" ]; then
    printf 'wait-listener: port %s is held by pid %s, which is not the recorded run\n' "$port" "$foreign" >&2
    exit 1
  fi
  if [ -n "$ours" ]; then
    exit 0
  fi
  sleep 0.2
done

printf 'wait-listener: timed out after %ss waiting for the recorded run on port %s\n' "$timeout" "$port" >&2
exit 1
