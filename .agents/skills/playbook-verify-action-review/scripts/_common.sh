#!/usr/bin/env bash
# Shared process and database-target helpers for the verification scripts.
# Bash 3.2 (macOS) and Linux bash. No /proc, flock, or GNU-only tools.

trim() {
  local value="$1"
  value="${value#"${value%%[![:space:]]*}"}"
  value="${value%"${value##*[![:space:]]}"}"
  printf '%s' "$value"
}

is_positive_int() {
  case "$1" in
  "" | *[!0-9]* | 0*) return 1 ;;
  esac
}

get_process_lstart() {
  local pid="$1"
  local value
  value="$(LC_ALL=C ps -p "$pid" -o lstart= 2>/dev/null)" || return 1
  value="$(trim "$value")"
  [ -n "$value" ] || return 1
  printf '%s\n' "$value"
}

get_process_args() {
  local pid="$1"
  local value
  value="$(LC_ALL=C ps -ww -p "$pid" -o args= 2>/dev/null)" || return 1
  value="$(trim "$value")"
  [ -n "$value" ] || return 1
  printf '%s\n' "$value"
}

get_process_exe() {
  local pid="$1"
  local output=""
  local status=0
  local line
  local path=""
  if ! command -v lsof >/dev/null 2>&1; then
    return 1
  fi
  output="$(lsof -a -p "$pid" -d txt -Fn 2>/dev/null)" || status=$?
  if [ "$status" -gt 1 ]; then
    return 1
  fi
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
    n/*)
      path="${line#n}"
      break
      ;;
    esac
  done <<EOF
$output
EOF
  [ -n "$path" ] || return 1
  printf '%s\n' "$path"
}

to_hex() {
  printf '%s' "$1" | od -An -tx1 | tr -d ' \n'
}

parse_hex() {
  local hex="$1"
  local rest="$hex"
  local out=""
  local byte
  case "$hex" in
  *[!0-9a-fA-F]*) return 1 ;;
  esac
  if [ $((${#hex} % 2)) -ne 0 ]; then
    return 1
  fi
  while [ -n "$rest" ]; do
    byte="${rest:0:2}"
    rest="${rest:2}"
    out="${out}$(printf '%b' "\\x${byte}")"
  done
  printf '%s' "$out"
}

write_state_file() {
  local file="$1"
  local pid="$2"
  local lstart="$3"
  local exe="$4"
  local args="$5"
  local tmp
  tmp="$(mktemp "${file}.XXXXXX")" || return 1
  {
    printf 'verify_run_pid %s\n' "$(to_hex "$pid")"
    printf 'verify_run_lstart %s\n' "$(to_hex "$lstart")"
    printf 'verify_run_exe %s\n' "$(to_hex "$exe")"
    printf 'verify_run_args %s\n' "$(to_hex "$args")"
  } >"$tmp" || return 1
  mv "$tmp" "$file" || return 1
}

# 0 same run, 1 a live process that is not the recorded run, 2 not running.
get_run_status() {
  local pid="$1"
  local lstart="$2"
  local exe="$3"
  local live_lstart=""
  local live_exe=""
  local stat=""
  if ! kill -0 "$pid" 2>/dev/null; then
    return 2
  fi
  if ! live_lstart="$(get_process_lstart "$pid")" || ! live_exe="$(get_process_exe "$pid")"; then
    if ! kill -0 "$pid" 2>/dev/null; then
      return 2
    fi
    stat="$(LC_ALL=C ps -p "$pid" -o stat= 2>/dev/null || true)"
    stat="$(trim "$stat")"
    case "$stat" in
    "" | Z* | z*) return 2 ;;
    esac
    return 1
  fi
  if [ "$live_lstart" = "$lstart" ] && [ "$live_exe" = "$exe" ]; then
    return 0
  fi
  return 1
}

parse_state_file() {
  local file="$1"
  local line
  local key
  local hex
  local pid_hex=""
  local lstart_hex=""
  local exe_hex=""
  local args_hex=""
  verify_run_pid=""
  verify_run_lstart=""
  verify_run_exe=""
  verify_run_args=""
  [ -f "$file" ] || return 1
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
    *" "*) ;;
    *) return 1 ;;
    esac
    key="${line%% *}"
    hex="${line#* }"
    case "$hex" in
    *[!0-9a-fA-F]* | "") return 1 ;;
    esac
    case "$key" in
    verify_run_pid) pid_hex="$hex" ;;
    verify_run_lstart) lstart_hex="$hex" ;;
    verify_run_exe) exe_hex="$hex" ;;
    verify_run_args) args_hex="$hex" ;;
    *) return 1 ;;
    esac
  done <"$file"
  [ -n "$pid_hex" ] && [ -n "$lstart_hex" ] && [ -n "$exe_hex" ] && [ -n "$args_hex" ] || return 1
  verify_run_pid="$(parse_hex "$pid_hex")" || return 1
  verify_run_lstart="$(parse_hex "$lstart_hex")" || return 1
  verify_run_exe="$(parse_hex "$exe_hex")" || return 1
  verify_run_args="$(parse_hex "$args_hex")" || return 1
  case "$verify_run_pid" in
  "" | *[!0-9]* | 0*) return 1 ;;
  esac
  [ -n "$verify_run_lstart" ] && [ -n "$verify_run_exe" ] && [ -n "$verify_run_args" ]
}

get_group_pids() {
  local pgid="$1"
  local line
  local pid
  local group
  local stat
  local rest
  while IFS= read -r line || [ -n "$line" ]; do
    line="$(trim "$line")"
    [ -n "$line" ] || continue
    pid="${line%% *}"
    rest="${line#*"${pid}"}"
    rest="$(trim "$rest")"
    group="${rest%% *}"
    stat="$(trim "${rest#*"${group}"}")"
    case "$stat" in
    Z* | z*) continue ;;
    esac
    if [ "$group" = "$pgid" ]; then
      printf '%s\n' "$pid"
    fi
  done <<EOF
$(LC_ALL=C ps -A -o pid= -o pgid= -o stat= 2>/dev/null || true)
EOF
}

signal_process_group() {
  local signal="$1"
  local pid="$2"
  kill "-${signal}" -"$pid" 2>/dev/null || kill "-${signal}" "$pid" 2>/dev/null
}

is_descendant_of() {
  local pid="$1"
  local root="$2"
  local seen=" "
  local ppid=""
  while [ -n "$pid" ] && [ "$pid" != "0" ]; do
    if [ "$pid" = "$root" ]; then
      return 0
    fi
    case "$seen" in
    *" ${pid} "*) return 1 ;;
    esac
    seen="${seen}${pid} "
    ppid="$(LC_ALL=C ps -p "$pid" -o ppid= 2>/dev/null)" || return 1
    ppid="$(trim "$ppid")"
    case "$ppid" in
    "" | *[!0-9]*) return 1 ;;
    esac
    if [ "$ppid" = "0" ] || [ "$ppid" = "1" ]; then
      return 1
    fi
    pid="$ppid"
  done
  return 1
}

get_listener_pids() {
  local port="$1"
  local output=""
  local status=0
  local line
  local pid
  if ! command -v lsof >/dev/null 2>&1; then
    return 1
  fi
  output="$(lsof -nP -iTCP:"$port" -sTCP:LISTEN -Fp 2>/dev/null)" || status=$?
  if [ "$status" -gt 1 ]; then
    return 1
  fi
  while IFS= read -r line || [ -n "$line" ]; do
    [ -n "$line" ] || continue
    case "$line" in
    p[0-9]*)
      pid="${line#p}"
      case "$pid" in
      *[!0-9]*) return 1 ;;
      esac
      printf '%s\n' "$pid"
      ;;
    *) return 1 ;;
    esac
  done <<EOF
$output
EOF
}

parse_percent_encoding() {
  local rest="$1"
  local out=""
  local hex
  while [ -n "$rest" ]; do
    case "$rest" in
    %??*)
      hex="${rest:1:2}"
      case "$hex" in
      [0-9a-fA-F][0-9a-fA-F])
        # Reject controls before command substitution can strip a trailing newline.
        case "$hex" in
        [01][0-9a-fA-F] | 7[fF]) return 1 ;;
        esac
        out="${out}$(printf '%b' "\\x${hex}")"
        rest="${rest:3}"
        ;;
      *) return 1 ;;
      esac
      ;;
    %*) return 1 ;;
    *)
      out="${out}${rest:0:1}"
      rest="${rest:1}"
      ;;
    esac
  done
  printf '%s' "$out"
}

is_octet() {
  case "$1" in
  "" | *[!0-9]*) return 1 ;;
  esac
  [ "$((10#$1))" -le 255 ]
}

is_loopback_v4() {
  local host="$1"
  local o1=""
  local o2=""
  local o3=""
  local o4=""
  local extra=""
  IFS=. read -r o1 o2 o3 o4 extra <<EOF
$host
EOF
  [ -z "${extra:-}" ] || return 1
  [ "${o1:-}" = "127" ] || return 1
  is_octet "${o2:-}" && is_octet "${o3:-}" && is_octet "${o4:-}"
}

is_local_host() {
  local host="$1"
  case "$host" in
  "" | localhost | ::1 | 0:0:0:0:0:0:0:1) return 0 ;;
  /*)
    case "$host" in
    *..*) return 1 ;;
    *) return 0 ;;
    esac
    ;;
  esac
  is_loopback_v4 "$host"
}

parse_database_url() {
  local url="$1"
  local scheme=""
  local rest=""
  local authority=""
  local query=""
  local host=""
  local port=""
  local part=""
  local key=""
  database_scheme=""
  database_name=""
  case "$url" in
  *[[:space:]]* | *[[:cntrl:]]*)
    printf 'database URL contains whitespace or a control character\n' >&2
    return 1
    ;;
  *://*) ;;
  *)
    printf 'database URL has no scheme\n' >&2
    return 1
    ;;
  esac
  scheme="${url%%://*}"
  rest="${url#*://}"
  scheme="$(printf '%s' "$scheme" | tr '[:upper:]' '[:lower:]')"
  case "$scheme" in
  postgres | postgresql | redis | rediss | mysql | mysqls) ;;
  *)
    printf 'database scheme %s is not supported\n' "$scheme" >&2
    return 1
    ;;
  esac
  rest="${rest%%#*}"
  case "$rest" in
  *\?*)
    query="${rest#*\?}"
    rest="${rest%%\?*}"
    ;;
  esac
  authority="${rest%%/*}"
  case "$authority" in
  *@*) authority="${authority##*@}" ;;
  esac
  case "$authority" in
  *,* | *%2[Cc]*)
    printf 'database URL lists more than one host\n' >&2
    return 1
    ;;
  esac
  case "$authority" in
  \[*\]:*)
    host="${authority#\[}"
    host="${host%%\]*}"
    port="${authority##*:}"
    ;;
  \[*\])
    host="${authority#\[}"
    host="${host%\]}"
    port=""
    ;;
  *:*)
    host="${authority%%:*}"
    port="${authority##*:}"
    case "$host" in
    *:*)
      printf 'bracket an IPv6 database host\n' >&2
      return 1
      ;;
    esac
    ;;
  *)
    host="$authority"
    port=""
    ;;
  esac
  host="$(parse_percent_encoding "$host")" || {
    printf 'database host could not be decoded\n' >&2
    return 1
  }
  host="$(printf '%s' "$host" | tr '[:upper:]' '[:lower:]')"
  case "$host" in
  *[[:cntrl:]]*)
    printf 'database host could not be decoded\n' >&2
    return 1
    ;;
  *,*)
    printf 'database URL lists more than one host\n' >&2
    return 1
    ;;
  esac
  if [ -n "$port" ]; then
    case "$port" in
    "" | *[!0-9]* | 0*)
      printf 'database port is not a positive integer\n' >&2
      return 1
      ;;
    esac
    if [ "$port" -gt 65535 ]; then
      printf 'database port is not a positive integer\n' >&2
      return 1
    fi
  fi
  if ! is_local_host "$host"; then
    printf 'database host %s is not local\n' "$host" >&2
    return 1
  fi
  if [ -n "$query" ]; then
    while [ -n "$query" ]; do
      part="${query%%&*}"
      case "$query" in
      *\&*) query="${query#*&}" ;;
      *) query="" ;;
      esac
      [ -n "$part" ] || continue
      key="${part%%=*}"
      key="$(parse_percent_encoding "$key")" || {
        printf 'database URL query could not be decoded\n' >&2
        return 1
      }
      key="$(printf '%s' "$key" | tr '[:upper:]' '[:lower:]')"
      case "$key" in
      host | hostaddr | port | dbname | service)
        printf 'database URL query %s overrides the URL authority\n' "$key" >&2
        return 1
        ;;
      esac
    done
  fi
  case "$rest" in
  */*)
    database_name="${rest#*/}"
    database_name="$(parse_percent_encoding "$database_name")" || {
      printf 'database name could not be decoded\n' >&2
      return 1
    }
    ;;
  esac
  case "$database_name" in
  *[[:cntrl:]]*)
    printf 'database name could not be decoded\n' >&2
    return 1
    ;;
  esac
  # Read by reset-guard.sh after this function returns.
  # shellcheck disable=SC2034
  database_host="$host"
  # shellcheck disable=SC2034
  database_port="$port"
  # shellcheck disable=SC2034
  database_scheme="$scheme"
}

get_pg_override() {
  local name
  for name in PGHOSTADDR PGSERVICE; do
    if [ -n "${!name+x}" ]; then
      printf '%s\n' "$name"
      return 0
    fi
  done
  return 1
}
