# Glossary

## Stage

A stage is one group in `.github/action-review.yml`. Stages run from the lowest priority number to the highest. The action requests the next stage after the current stage finishes.

## Group

A group is an ordered list of GitHub usernames. The action requests one of them for a pull request. The `groups` list may be empty.

## Username

A username is the GitHub login of a person.
_Avoid_: bot login

## Login

A login is a GitHub account name. A username is a login. A bot login, such as `renovate[bot]`, is a login and not a username.
_Avoid_: handle

## Priority

`priority` is a positive integer on a group. A lower number is requested first. The highest number is the code owners. Each number is used once.

## Code owner

A code owner is a username in the highest-priority group. The `action-review` job passes when a code owner, other than the pull request author, has an `APPROVED` review on the head commit, every bot has an `APPROVED` review on that commit, and no later changes request or dismissal has cleared those approvals. When the author is the only code owner, the next lower-priority group that has another member gives that human approval. A configuration with no bots requires only the human approval.

When the author is the only configured username, the job requires only the configured bots on the head commit.

When `groups` is empty, the configuration has no code owner. The job requires only the configured bots on the head commit, regardless of who opened the pull request.

## Bot

A bot is a login in the configuration's `bots` list. A bot login ends in `[bot]` and is not a username.
_Avoid_: username

## Head commit

The head commit is the current tip commit of the pull request.
_Avoid_: latest SHA
