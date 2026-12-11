#!/usr/bin/env bash
# Report whether a pull request changes files matching a regex.

set -euo pipefail

name="${1:?output name}"
pattern="${2:?pattern}"

if [ -z "${BASE_SHA:-}" ]; then
  printf 'BASE_SHA is required.\n' >&2
  exit 1
fi

git cat-file -e "${BASE_SHA}^{commit}"

files="$(git diff --name-only "${BASE_SHA}...HEAD")"
affected=false
if printf '%s\n' "${files}" | grep -Eq "${pattern}"; then
  affected=true
fi

if [ -n "${GITHUB_OUTPUT:-}" ]; then
  printf '%s=%s\n' "${name}" "${affected}" >>"${GITHUB_OUTPUT}"
else
  printf '%s=%s\n' "${name}" "${affected}"
fi
