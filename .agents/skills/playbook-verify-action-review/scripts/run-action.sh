#!/usr/bin/env bash
# Run the built action once and record its output and exit code.

set -euo pipefail

usage() {
  printf 'Usage: run-action.sh --api-url <url> --workspace <dir> --evidence <dir> --label <name>\n' >&2
}

api_url=""
workspace=""
evidence=""
label=""
while [ "$#" -gt 0 ]; do
  case "$1" in
  --api-url)
    shift
    api_url="${1:-}"
    ;;
  --workspace)
    shift
    workspace="${1:-}"
    ;;
  --evidence)
    shift
    evidence="${1:-}"
    ;;
  --label)
    shift
    label="${1:-}"
    ;;
  *)
    usage
    exit 1
    ;;
  esac
  if [ "$#" -gt 0 ]; then
    shift
  fi
done

if [ -z "${api_url}" ] || [ -z "${workspace}" ] || [ -z "${evidence}" ] || [ -z "${label}" ]; then
  usage
  exit 1
fi

root="$(git rev-parse --show-toplevel)"
cd "${root}"
mkdir -p "${evidence}"

export GITHUB_TOKEN="verification-token"
export GITHUB_REPOSITORY="acme/widgets"
export GITHUB_EVENT_NAME="pull_request"
export GITHUB_EVENT_PATH="${workspace}/event.json"
export GITHUB_WORKSPACE="${workspace}"
export GITHUB_API_URL="${api_url}"
export INPUT_CONFIGURATION_PATH=".github/action-review.yml"

node_bin="$(mise which node)"
set +e
"${node_bin}" dist/index.js >"${evidence}/${label}.stdout" 2>"${evidence}/${label}.stderr"
status="$?"
set -e
printf '%s\n' "${status}" >"${evidence}/${label}.exit"
