# Glossary

## Stage

A stage is the configured `bots` list, or one group in `.github/action-review.yml`. When `bots` lists one or more bot logins, that list is stage 0. Stage 0 finishes when every bot in `bots`, other than the pull request author, has an `APPROVED` review on the head commit. The groups are the later stages, from the lowest priority number to the highest. The action requests the next stage after the current stage finishes. When `bots` is empty or omitted, the lowest-priority group is the first stage.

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

A code owner is a username in the highest-priority group. The `action-review` commit status is `success` when a code owner, other than the pull request author, has an `APPROVED` review on the head commit, every bot has an `APPROVED` review on that commit, and no later changes request or dismissal has cleared those approvals. The `action-review` commit status is `pending` while those approvals are missing.

When the author is the only code owner, the next lower-priority group that has another member gives that human approval. A configuration with no bots requires only the human approval.

When the author is a trusted bot, the `action-review` commit status is `success` without a human approval and without a bot approval.

When the author is the only configured username, the `action-review` commit status requires only the configured bots on the head commit.

When `groups` is empty, the configuration has no code owner. The `action-review` commit status requires only the configured bots on the head commit, unless the author is a trusted bot.

## Bot

A bot is a login in the configuration's `bots` list. A bot login ends in `[bot]` and is not a username.
_Avoid_: username

## Trusted bot

A trusted bot is a login in the configuration's `trusted-bots` list. An unset `trusted-bots` list and an empty `trusted-bots` list trust no author. When the pull request author is a trusted bot, the action requests no username, and the `action-review` commit status is `success` without a human approval and without a bot approval.
_Avoid_: trusted username

## Head commit

The head commit is the current tip commit of the pull request.
_Avoid_: latest SHA
