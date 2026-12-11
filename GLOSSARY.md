# Glossary

## Stage

A stage is one group in `.github/action-review.yml`. Stages run in list order. The action requests the next stage after the current stage finishes.

## Group

A group is an ordered list of GitHub usernames. The action requests one of them for a pull request.

## Code owner

A code owner is a username in the last group. The `action-review` check passes when a code owner with `approve: true`, other than the pull request author, has an approved latest review.

## Approve

`approve` is a required boolean on each username. A stage finishes when the requested reviewer has `approve: true` and their latest review is approved.
