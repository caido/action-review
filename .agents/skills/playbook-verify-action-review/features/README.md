# action-review verification map

This directory is the maintained source for driving action-review. Read this index, then use the matching feature file as the recipe.

## Baseline preconditions

- Launch the stand-in at `http://127.0.0.1:41731` with `evidence/fixture.json`.
- Start from `fixtures/baseline.json`: pull request 1, author `zed`, ready for review, no reviews, and no requested reviewers.
- The stand-in serves `fixtures/action-review.yml` as the configuration on the base branch. The scratch workspace contains `fixtures/event.json`.
- `mise run build` has produced `dist/index.js`, and Doctor reports that digest.
- Drive only the stand-in this run started.

## Driving conventions

- Run from the repository root with `set -euo pipefail`.
- Reset `evidence/fixture.json` and truncate `evidence/requests.jsonl` at the start of a recipe.
- Keep the event payload number equal to the fixture number.
- Run the action with `scripts/run-action.sh`.
- Compare the request log with `scripts/expect-requests.ts`.
- Restore the baseline fixture after a recipe. Do not delete evidence.

## Evidence and skip reporting

- Record the action exit code, stdout, and the request log.
- The workflow job exits 0 when the `action-review` commit status is `pending` or `success`. Real errors exit 1.
- Stdout contains `No code owner has approved the head commit.` until a code owner approves that commit.
- The request log includes a `pending` `action-review` commit status on the fetched head commit before the configuration read, a contents read of `.github/action-review.yml` at the base SHA, the evaluated `action-review` commit status, and it does not include a check-run publish.
- Report an unreachable recipe with the command and the unmet precondition.
- Do not report a skipped recipe as verified through a different recipe.

## Feature entry contract

Each feature file starts with an H1 and one paragraph of user-visible behavior. It then uses these H2 sections in order: `Sub-features`, `How to get to it (user POV)`, `Driving it with fake-github`, `Gotchas`.

`Driving it with fake-github` starts with `Preconditions:`.

## Features

- [Request the first reviewer](./first-reviewer.md) covers a ready pull request, a draft, the author, and rotation.
- [Request the next stage](./next-stage.md) covers the request that follows an approval.
- [Pass the code owner check](./code-owner-check.md) covers the pending `action-review` commit status and the approval that sets it to success.
- [Return to ready](./ready-again.md) covers ready, draft, and ready without a duplicate request.
- [Read the base branch configuration](./base-branch-config.md) covers a pull request whose workspace file differs from the base branch.
- [Skip fork reviewer requests](./fork-review.md) covers a fork pull request that skips reviewer requests and still tries to post the `action-review` commit status.
- [Pass when the author is the only configured username](./solo-author.md) covers a pull request whose author is the only configured username.
- [Pass a trusted-bot author](./trusted-bot.md) covers a pull request opened by a login in `trusted-bots`, and the existing requirements for every other author.
- [Wait for bot approvals](./wait-for-bots.md) covers a ready pull request that requests no username until every bot in `bots`, other than the pull request author, has an `APPROVED` review on the head commit.
