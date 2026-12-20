import {
  getApprovingLogins,
  getFallbackGroup,
  hasApproved,
  isStageFinished,
  reviewerForStage,
} from "./approval.js";
import { type Config, type Group, type PullRequest } from "./domain.js";

function joinLogins(logins: readonly string[]): string {
  return logins.join(", ");
}

function groupReviewers(group: Group): string {
  return joinLogins(group.reviewers.map((reviewer) => reviewer.login));
}

function buildGroupLine(
  config: Config,
  pullRequest: PullRequest,
  index: number,
): string {
  const group = config.groups[index];
  if (group === undefined) {
    throw new Error("The configuration has no groups.");
  }
  const selected = reviewerForStage(
    group,
    pullRequest.number,
    pullRequest.authorLogin,
  );
  const prefix = `Priority ${group.priority} reviewers: ${groupReviewers(group)}.`;
  if (selected === undefined) {
    return `${prefix} Selected reviewer: none. Status: no reviewer who is not the author.`;
  }
  if (hasApproved(pullRequest.reviews, selected.login, pullRequest.headSha)) {
    return `${prefix} Selected reviewer: ${selected.login}. Status: ${selected.login} approved the head commit.`;
  }
  const earlier = config.groups.slice(0, index);
  if (!earlier.every((stage) => isStageFinished(stage, pullRequest))) {
    return `${prefix} Selected reviewer: ${selected.login}. Status: waiting for an earlier priority group.`;
  }
  return `${prefix} Selected reviewer: ${selected.login}. Status: waiting for an APPROVED review on the head commit.`;
}

function buildFallbackLine(config: Config, pullRequest: PullRequest): string {
  const group = getFallbackGroup(config, pullRequest.authorLogin);
  if (group === undefined) return "Author fallback: none.";
  const logins = getApprovingLogins(config, pullRequest.authorLogin);
  const approved = logins.find((login) =>
    hasApproved(pullRequest.reviews, login, pullRequest.headSha),
  );
  const status =
    approved === undefined
      ? "waiting for an APPROVED review on the head commit."
      : `${approved} approved the head commit.`;
  return `Author fallback: priority ${group.priority} reviewers ${joinLogins(logins)}. Status: ${status}`;
}

export function buildReviewChainLines(
  config: Config,
  pullRequest: PullRequest,
): readonly string[] {
  const lines = [
    pullRequest.draft
      ? "The pull request is a draft."
      : "The pull request is ready for review.",
    pullRequest.fork
      ? "The pull request is a fork."
      : "The pull request is not a fork.",
    `Head commit: ${pullRequest.headSha}`,
  ];
  if (config.bots.length === 0) {
    lines.push("Required bots: none.");
  } else {
    for (const bot of config.bots) {
      const status = hasApproved(
        pullRequest.reviews,
        bot,
        pullRequest.headSha,
      )
        ? "approved the head commit."
        : "has not approved the head commit.";
      lines.push(`Required bot ${bot}: ${status}`);
    }
  }
  for (let index = 0; index < config.groups.length; index += 1) {
    lines.push(buildGroupLine(config, pullRequest, index));
  }
  lines.push(buildFallbackLine(config, pullRequest));
  return lines;
}

export function buildFailureOutput(
  chain: readonly string[],
  failingStep: string,
): string {
  return [...chain, `Failing step: ${failingStep}`].join("\n");
}
