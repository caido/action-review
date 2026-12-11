#!/usr/bin/env bash
# A public repository cannot download the private branch-name action.
# This step applies the same Linear branch-name rule.
set -euo pipefail

branch="${BRANCH:-}"
teams="${TEAMS:-ENG,MAN,SUP}"

if [[ -z "$branch" ]]; then
  echo "::error::No branch name provided."
  exit 1
fi

case "$branch" in
renovate/* | release/* | backmerge-* | main | dev)
  echo "Branch '${branch}' is exempt."
  exit 0
  ;;
esac

team_pattern=""
IFS=',' read -r -a team_list <<<"$teams"
for team in "${team_list[@]}"; do
  team="${team#"${team%%[![:space:]]*}"}"
  team="${team%"${team##*[![:space:]]}"}"
  if [[ -z "$team" ]]; then
    continue
  fi
  escaped=$(printf '%s' "$team" | sed 's/[][(){}.+*?^$|\\]/\\&/g')
  if [[ -z "$team_pattern" ]]; then
    team_pattern="$escaped"
  else
    team_pattern="${team_pattern}|${escaped}"
  fi
done

shopt -s nocasematch
pattern="^[A-Za-z0-9._-]+/(${team_pattern})-[0-9]+-[A-Za-z0-9._-]+$"
if [[ "$branch" =~ $pattern ]]; then
  echo "Branch '${branch}' follows the Linear naming convention."
  exit 0
fi

echo "::error::Branch '${branch}' does not follow the required naming convention."
echo
echo "Expected format: name/TEAM-NUMBER-description"
echo "  - name: your identifier (e.g. username)"
echo "  - TEAM: one of ${teams}"
echo "  - NUMBER: the Linear issue number"
echo "  - description: a short kebab-case description"
echo
echo "Examples:"
echo "  chris/ENG-123-fix-login-bug"
echo "  alex/SUP-42-add-export-feature"
exit 1
