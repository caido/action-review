#!/usr/bin/env bash
# Run a reset command only after every database URL is a local target.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=SCRIPTDIR/_common.sh
source "${SCRIPT_DIR}/_common.sh"

usage() {
  printf 'Usage: reset-guard.sh --url <url> [--url <url>...] -- <command> [args...]\n' >&2
}

seen_url="0"
postgres_url=""
postgres_database=""
postgres_host=""
postgres_port=""
redis_url=""
redis_host=""
redis_port=""
mysql_url=""
mysql_host=""
mysql_port=""
while [ "$#" -gt 0 ]; do
  case "$1" in
  --url)
    shift
    if [ "$#" -eq 0 ]; then
      usage
      exit 1
    fi
    parse_database_url "$1" || exit 1
    seen_url="1"
    case "$database_scheme" in
    postgres | postgresql)
      if [ -n "$postgres_url" ]; then
        printf 'reset-guard: more than one Postgres URL\n' >&2
        exit 1
      fi
      if [ -z "$database_name" ]; then
        printf 'reset-guard: Postgres URL has no database name\n' >&2
        exit 1
      fi
      postgres_url="$1"
      postgres_database="$database_name"
      postgres_host="$database_host"
      postgres_port="$database_port"
      ;;
    redis | rediss)
      if [ -n "$redis_url" ]; then
        printf 'reset-guard: more than one Redis URL\n' >&2
        exit 1
      fi
      redis_url="$1"
      redis_host="$database_host"
      redis_port="$database_port"
      ;;
    mysql | mysqls)
      if [ -n "$mysql_url" ]; then
        printf 'reset-guard: more than one MySQL URL\n' >&2
        exit 1
      fi
      mysql_url="$1"
      mysql_host="$database_host"
      mysql_port="$database_port"
      ;;
    esac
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

if [ "$seen_url" != "1" ] || [ "$#" -eq 0 ]; then
  usage
  exit 1
fi
if [ -n "$postgres_url" ] && [ -n "$mysql_url" ]; then
  printf 'reset-guard: Postgres and MySQL URLs both use DATABASE_URL\n' >&2
  exit 1
fi
if [ -n "$postgres_url" ]; then
  override=""
  if override="$(get_pg_override)"; then
    printf 'reset-guard: %s is set and can override the database URL\n' "$override" >&2
    exit 1
  fi
  export DATABASE_URL="$postgres_url"
  export PGDATABASE="$postgres_database"
  if [ -n "$postgres_host" ]; then
    export PGHOST="$postgres_host"
  else
    unset PGHOST
  fi
  if [ -n "$postgres_port" ]; then
    export PGPORT="$postgres_port"
  else
    unset PGPORT
  fi
elif [ -n "$mysql_url" ]; then
  export DATABASE_URL="$mysql_url"
  export MYSQL_HOST="$mysql_host"
  if [ -n "$mysql_port" ]; then
    export MYSQL_TCP_PORT="$mysql_port"
  else
    unset MYSQL_TCP_PORT
  fi
  unset MYSQL_UNIX_PORT
elif [ -n "${DATABASE_URL+x}" ]; then
  printf 'reset-guard: DATABASE_URL is set and is not a validated URL\n' >&2
  exit 1
fi
if [ -n "$redis_url" ]; then
  export REDIS_URL="$redis_url"
  export REDIS_HOST="$redis_host"
  if [ -n "$redis_port" ]; then
    export REDIS_PORT="$redis_port"
  else
    unset REDIS_PORT
  fi
fi

exec "$@"
