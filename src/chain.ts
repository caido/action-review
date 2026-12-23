import {
  getApprovingLogins,
  getFallbackGroup,
  getStageReviewer,
  isApproved,
  isTrustedBotAuthor,
} from "./approval.js";
import {
  TRUSTED_BOT_SUCCESS_SUMMARY,
  type AccountLogin,
  type Config,
  type Group,
  type PullRequest,
} from "./domain.js";

function toApprovalPhrase(input: {
  readonly pullRequest: PullRequest;
  readonly login: AccountLogin;
}): string {
  if (
    isApproved({
      reviews: input.pullRequest.reviews,
      login: input.login,
      headSha: input.pullRequest.headSha,
    })
  ) {
    return `${input.login} approved the head commit`;
  }
  return `${input.login} has not approved the head commit`;
}

function toGroupReviewerStatuses(input: {
  readonly group: Group;
  readonly pullRequest: PullRequest;
}): string {
  return input.group.reviewers
    .map((reviewer) =>
      toApprovalPhrase({
        pullRequest: input.pullRequest,
        login: reviewer.login,
      }),
    )
    .join("; ");
}

export function buildPullRequestChainLines(
  pullRequest: PullRequest,
): readonly string[] {
  return [
    pullRequest.draft
      ? "The pull request is a draft."
      : "The pull request is ready for review.",
    pullRequest.fork
      ? "The pull request is a fork."
      : "The pull request is not a fork.",
    `Head commit: ${pullRequest.headSha}`,
  ];
}

function buildGroupLine(input: {
  readonly config: Config;
  readonly pullRequest: PullRequest;
  readonly index: number;
}): string {
  const group = input.config.groups[input.index];
  if (group === undefined) {
    throw new Error("The configuration has no groups.");
  }
  const selected = getStageReviewer({
    group,
    pullRequestNumber: input.pullRequest.number,
    authorLogin: input.pullRequest.authorLogin,
  });
  const selectedText = selected === undefined ? "none" : selected.login;
  return `Priority ${group.priority} reviewers: ${toGroupReviewerStatuses({ group, pullRequest: input.pullRequest })}. Selected reviewer: ${selectedText}.`;
}

function buildFallbackLine(input: {
  readonly config: Config;
  readonly pullRequest: PullRequest;
}): string {
  const group = getFallbackGroup({
    config: input.config,
    authorLogin: input.pullRequest.authorLogin,
  });
  if (group === undefined) return "Author fallback: none.";
  const logins = getApprovingLogins({
    config: input.config,
    authorLogin: input.pullRequest.authorLogin,
  });
  const statuses = logins
    .map((login) => toApprovalPhrase({ pullRequest: input.pullRequest, login }))
    .join("; ");
  return `Author fallback: priority ${group.priority} reviewers ${statuses}.`;
}

export function buildReviewChainLines(input: {
  readonly config: Config;
  readonly pullRequest: PullRequest;
}): readonly string[] {
  const lines = [...buildPullRequestChainLines(input.pullRequest)];
  if (
    isTrustedBotAuthor({
      config: input.config,
      authorLogin: input.pullRequest.authorLogin,
    })
  ) {
    lines.push(TRUSTED_BOT_SUCCESS_SUMMARY);
    return lines;
  }
  if (input.config.bots.length === 0) {
    lines.push("Required bots: none.");
  } else {
    for (const bot of input.config.bots) {
      lines.push(
        `Required bot ${bot}: ${
          isApproved({
            reviews: input.pullRequest.reviews,
            login: bot,
            headSha: input.pullRequest.headSha,
          })
            ? "approved the head commit."
            : "has not approved the head commit."
        }`,
      );
    }
  }
  for (let index = 0; index < input.config.groups.length; index += 1) {
    lines.push(
      buildGroupLine({
        config: input.config,
        pullRequest: input.pullRequest,
        index,
      }),
    );
  }
  lines.push(
    buildFallbackLine({
      config: input.config,
      pullRequest: input.pullRequest,
    }),
  );
  return lines;
}

export function buildFailureOutput(input: {
  readonly chain: readonly string[];
  readonly failingStep: string;
}): string {
  return [...input.chain, `Failing step: ${input.failingStep}`].join("\n");
}
