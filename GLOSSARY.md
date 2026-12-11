# Glossary

## Stage

A stage is one group in `.github/action-review.yml`. Stages run in list order. The action requests the next stage after the current stage finishes.

## Group

A group is an ordered list of GitHub usernames. The action requests one of them for a pull request.

## Code owner

A code owner is a username in the last group. The `action-review` check passes when a code owner with `approve: true`, other than the pull request author, has an approval that no later changes request or dismissal has cleared.

## Approve

`approve` is a required boolean on each username. The action requests a username with `approve` set to true. That username's approval finishes the stage. A later comment does not clear it.
