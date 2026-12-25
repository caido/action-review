# action-review

action-review requests a pull request's reviewers one stage at a time. The latest `action-review` commit status on the head commit the action fetched is `pending` until a code owner, other than the pull request author, and every bot in `bots` have approved that commit, and `success` once those approvals are present.

The workflow job succeeds when the `action-review` commit status is `pending` or `success`. When the pull request author is a login in `trusted-bots`, the `action-review` commit status is `success` without a human approval and without a bot approval.

When the pull request author is the only configured username, or when `groups` is empty, no code owner approval is required. Every bot in `bots` must still approve the head commit, unless the author is a trusted bot.

## Add the action

1. Add `.github/action-review.yml` on the base branch. The highest-priority group is the code owners. `bots` lists bot logins that must approve. Omit `bots` when only a code owner must approve. `trusted-bots` lists bot logins whose pull requests request no username. Omit `trusted-bots` to keep the existing requirements for every author.
2. Add the workflow below. It needs permission to read the repository, request reviewers, and write `action-review` commit statuses. Name the workflow job something other than `action-review`. Give the workflow a concurrency group per pull request with `cancel-in-progress: true`.
3. Require the `action-review` commit status in branch protection or a ruleset. Also require the workflow job. Keep the workflow job name different from `action-review`. A repository that required the old workflow job must require this `action-review` commit status instead.
4. Mark the pull request ready for review. The action posts a `pending` `action-review` commit status on the fetched head commit and reads `.github/action-review.yml` from the base branch. When `bots` lists one or more bot logins, the action requests no username until every bot in `bots`, other than the pull request author, has an `APPROVED` review on the head commit. After those approvals, or immediately when `bots` is empty or omitted, the action requests one username from the lowest-priority group. It replaces that status with the evaluated `pending` or `success` result, and the workflow job succeeds.
5. When that reviewer approves, the action requests the next group.
6. The `action-review` commit status is `success` when a code owner, other than the author, and every bot in `bots` have an `APPROVED` review on the head commit. When the author is the only code owner, a username in the next lower-priority group that has another member can approve instead.
7. When the author is the only configured username, the `action-review` commit status is `success` after every bot in `bots` approves the head commit, or immediately when `bots` is empty.
8. Set `groups` to an empty list when every pull request needs only bot approval. The action requests no username. The `action-review` commit status stays `pending` until every bot in `bots` approves the head commit, unless the author is a trusted bot. When `bots` is also empty, the `action-review` commit status is `success`.
9. When the pull request author is a login in `trusted-bots`, the action requests no username. The `action-review` commit status is `success` without a human approval and without a bot approval.

A draft pull request receives no new reviewer request. Moving it back to ready does not request a username who is already requested. The action does not dismiss reviews.

A fork pull request runs with a read-only token. A private repository can enable Send write tokens to workflows from pull requests. With those write tokens, the action can post the `action-review` commit status. The action skips reviewer requests, and the workflow job succeeds for that skip. With the read-only token, the action cannot post the `action-review` commit status, and the workflow job still succeeds when that write fails.

Merging a fork pull request that cannot post the `action-review` commit status needs a bypass. A failed status write on a fork pull request does not fail the workflow job. A failed status write on a same-repo pull request fails the workflow job.

## Configuration

The file is YAML. `groups` is a list. It may be empty. Each group has a `priority` and a non-empty `reviewers` list. A lower priority number is requested first, and that group finishes before a higher number is requested. The highest priority is the code owners. Priorities are unique positive integers.

Each reviewer has a GitHub username in `login`. A username is not a team or a bot login, and each username appears once. Every listed username is eligible for selection. The action requests one username per stage.

`bots` is an optional list of bot logins, such as `coderabbitai[bot]`. Each bot login appears once. When `bots` lists one or more bot logins, those bots are stage 0. The action requests no username until every bot in `bots`, other than the pull request author, has an `APPROVED` review on the head commit. When `bots` is empty or omitted, the action requests the lowest-priority group immediately.

A comment is not an `APPROVED` review, and a skipped, errored, or rate-limited bot run is not one either. An approval on an earlier commit does not finish stage 0 and does not set the `action-review` commit status to `success`. The action runs again on every push.

`trusted-bots` is an optional list of bot logins, such as `renovate[bot]`. Each bot login appears once. An unset list and an empty list both trust no author. A pull request opened by a login in `trusted-bots` requests no username. The `action-review` commit status is `success` on that pull request without a human approval and without a bot approval.

When the pull request author is a trusted bot, the `action-review` commit status is `success` on every head commit of that pull request, including commits that another account pushes later. The action does not check who pushed a commit. Repositories that need approval of later commits must enforce it with branch protection or rulesets.

A pull request from any other author keeps the reviewer requests and the approval requirements. A repository that omits `trusted-bots` keeps those requirements for every author.

When the pull request author is the only configured username, no other username exists in any group. The action then requires only the configured bots on the head commit. When someone else opens the pull request, a configured username other than the author and every configured bot must still approve.

When `groups` is empty, the configuration lists no username. The action requests no username. The `action-review` commit status requires every bot in `bots` to approve the head commit, unless the author is a trusted bot.

The action picks one username per stage. It starts at pull request number minus one, modulo the number of usernames in that group, then skips the author. A stage finishes when that reviewer approves the head commit. A later comment does not clear the approval. A changes request, a dismissed review, or a later approval of an earlier commit does. The next stage is requested only after that.

The workflow input `configuration-path` defaults to `.github/action-review.yml`. The action reads `GITHUB_TOKEN` from the workflow. It has no token input. The action reads this configuration from the base branch, so a pull request cannot loosen its own groups. The action fails when the base branch has no configuration file.

On `pull_request`, GitHub runs the workflow file from the pull request. An author can change the workflow job or replace it. Enforcing the `action-review` commit status requires a workflow file that the pull request cannot edit, such as a trusted workflow file from the base branch.

```yaml
bots:
  - coderabbitai[bot]
groups:
  - priority: 1
    reviewers:
      - login: ann
      - login: bob
  - priority: 2
    reviewers:
      - login: dee
      - login: eve
```

```yaml
bots:
  - coderabbitai[bot]
groups: []
```

```yaml
bots:
  - coderabbitai[bot]
trusted-bots:
  - renovate[bot]
groups:
  - priority: 1
    reviewers:
      - login: ann
      - login: dee
```

## Workflow

The `action-review` commit status context is `action-review`. After the action fetches the pull request, it posts a `pending` `action-review` commit status on that head commit. It posts `pending` again before it requests a reviewer. After evaluation it replaces that status with `pending` or `success`.

The evaluated `action-review` commit status is `pending` until a code owner, other than the pull request author, and every bot in `bots` have approved the head commit. The workflow job succeeds while the evaluated `action-review` commit status is `pending` or `success`. When the pull request author is a login in `trusted-bots`, the evaluated `action-review` commit status is `success` without a human approval and without a bot approval.

When the pull request author is the only configured username, or when `groups` is empty, no code owner approval is required. Every bot in `bots` must still approve the head commit, unless the author is a trusted bot.

Name the workflow job something other than `action-review`. A concurrency group per pull request with `cancel-in-progress: true` cancels an earlier run of the same pull request.

Require the `action-review` commit status in branch protection or a ruleset. Also require the workflow job. Keep the workflow job name different from `action-review`. A repository that required the old workflow job must require this `action-review` commit status instead.

The workflow job succeeds while the `action-review` commit status is `pending`, so requiring only the workflow job does not block a pull request that is waiting on approvals.

If an approval is dismissed and the next run on a same-repo pull request cannot write its opening `pending` `action-review` commit status, the earlier `success` remains on that head commit and the workflow job fails. Requiring the workflow job blocks that merge.

A failed status write on a fork pull request does not fail the workflow job.

The action posts the `action-review` commit status only on the head commit. Two pull requests with the same head commit share that `action-review` commit status. The action evaluates reviews on the pull request that triggered the run. A later run for one pull request can write `success` on that head commit, and the other pull request can then meet a required `action-review` commit status without its own approvals. The status context stays `action-review`.

When the test merge commit has its own statuses, GitHub evaluates required checks on that test merge commit.

GitHub can then leave `action-review` expected on the test merge commit and block the merge even when the head commit's `action-review` commit status is `success`. See [GitHub's troubleshooting for required status checks](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks).

The token needs `contents: read`, `pull-requests: write`, and `statuses: write`. See [GitHub's workflow permissions](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#permissions).

On a fork pull request, GitHub issues a read-only token. A private repository can enable Send write tokens to workflows from pull requests. With those write tokens, the action can post the `action-review` commit status. The action skips reviewer requests without failing the workflow job for that skip. With the read-only token, the action cannot post the `action-review` commit status. Merging a fork pull request that cannot post the `action-review` commit status needs a bypass.

A failed status write on a fork pull request does not fail the workflow job. A failed reviewer request or a failed status write on a same-repo pull request still fails the workflow job. See [GitHub's fork policy for private repositories](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository).

An edited review does not run the action. Dismissing a review does. On a same-repo pull request, dismissing a review sets the `action-review` commit status to `pending` again.

Pin `caido/action-review` to a commit SHA when you need a fixed build. `@main` tracks the default branch.

```yaml
name: Review
on:
  pull_request:
    types:
      - opened
      - ready_for_review
      - converted_to_draft
      - synchronize
  pull_request_review:
    types:
      - submitted
      - dismissed
permissions:
  contents: read
  pull-requests: write
  statuses: write
concurrency:
  group: review-${{ github.event.pull_request.number }}
  cancel-in-progress: true
jobs:
  review:
    name: review
    runs-on: ubuntu-24.04
    steps:
      - name: Request reviewers
        uses: caido/action-review@main
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
        with:
          configuration-path: .github/action-review.yml
```
