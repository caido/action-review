# Glossary

## Stage

A stage is one group in `.github/action-review.yml`. Stages run from the lowest priority number to the highest. The action requests the next stage after the current stage finishes.

## Group

A group is an ordered list of GitHub usernames. The action requests one of them for a pull request.

## Username

A username is the GitHub login of a person.
_Avoid_: bot login

## Login

A login is a GitHub account name. A username is a login. A bot login, such as `renovate[bot]`, is a login and not a username.
_Avoid_: handle

## Priority

`priority` is a positive integer on a group. A lower number is requested first. The highest number is the code owners. Each number is used once.

## Code owner

A code owner is a username in the highest-priority group. In the default human-and-bot mode, the `action-review` job passes when a code owner, other than the pull request author, has an `APPROVED` review on the head commit, every bot has an `APPROVED` review on that commit, and no later changes request or dismissal has cleared those approvals.

When the author is the only code owner, the next lower-priority group that has another member gives that human approval. A configuration with no bots requires only the human approval.

In human-or-bot mode, a head-commit approval from that eligible human or from any configured bot passes the job, including when the author is the only configured human reviewer.

## Bot

A bot is a login in the configuration's `bots` list. A bot login ends in `[bot]` and is not a username.
_Avoid_: username

## Approval mode

`mode` is the configuration field that selects the pass rule. `human-and-bot` is the default: an eligible human and every configured bot must approve the head commit. `human-or-bot` passes when an eligible configured human reviewer or any configured bot has approved that commit.

## Head commit

The head commit is the current tip commit of the pull request.
_Avoid_: latest SHA
