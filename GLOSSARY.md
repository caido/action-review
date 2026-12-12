# Glossary

## Stage

A stage is one group in `.github/action-review.yml`. Stages run from the lowest priority number to the highest. The action requests the next stage after the current stage finishes.

## Group

A group is an ordered list of GitHub usernames. The action requests one of them for a pull request.

## Priority

`priority` is a positive integer on a group. A lower number is requested first. The highest number is the code owners. Each number is used once.

## Code owner

A code owner is a username in the highest-priority group. The `action-review` check passes when a code owner, other than the pull request author, has an approval that no later changes request or dismissal has cleared.
