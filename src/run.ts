import { parseConfig } from "./config.js";
import {
  BOT_SUCCESS_SUMMARY,
  FAILURE_SUMMARY,
  FALLBACK_BOT_SUCCESS_SUMMARY,
  FALLBACK_FAILURE_SUMMARY,
  FALLBACK_SUCCESS_SUMMARY,
  HUMAN_OR_BOT_FAILURE_SUMMARY,
  SUCCESS_SUMMARY,
  type AccountLogin,
  type CheckConclusion,
  type Config,
  type GitHub,
  type Group,
  type Login,
  type PullRequest,
  type Reviewer,
  type RunResult,
  type SubmittedReview,
  sameLogin,
} from "./domain.js";

function lastGroup(groups: readonly [Group, ...Group[]]): Group {
  const group = groups[groups.length - 1];
  if (group === undefined) {
    throw new Error("The configuration has no groups.");
  }
  return group;
}

function hasApproved(
  reviews: readonly SubmittedReview[],
  login: AccountLogin,
  headSha: string,
): boolean {
  const matching = reviews.flatMap((review, index) =>
    sameLogin(review.login, login) ? [{ review, index }] : [],
  );
  matching.sort((left, right) => {
    if (left.review.submittedAt < right.review.submittedAt) return -1;
    if (left.review.submittedAt > right.review.submittedAt) return 1;
    return left.index - right.index;
  });
  let approved = false;
  for (const entry of matching) {
    switch (entry.review.state) {
      case "APPROVED":
        approved = entry.review.commitId === headSha;
        break;
      case "CHANGES_REQUESTED":
      case "DISMISSED":
        approved = false;
        break;
      case "COMMENTED":
      case "PENDING":
        break;
      default: {
        const unexpected: never = entry.review.state;
        throw new Error("Unexpected review state.", { cause: unexpected });
      }
    }
  }
  return approved;
}

function reviewerForStage(
  group: Group,
  pullRequestNumber: number,
  authorLogin: AccountLogin,
): Reviewer | undefined {
  const count = group.reviewers.length;
  if (count === 0) return undefined;
  const start = (pullRequestNumber - 1) % count;
  for (let offset = 0; offset < count; offset += 1) {
    const reviewer = group.reviewers[(start + offset) % count];
    if (reviewer !== undefined && !sameLogin(reviewer.login, authorLogin)) {
      return reviewer;
    }
  }
  return undefined;
}

function isStageFinished(
  group: Group,
  pullRequest: PullRequest,
  skipAuthorOnly: boolean,
): boolean {
  const reviewer = reviewerForStage(
    group,
    pullRequest.number,
    pullRequest.authorLogin,
  );
  if (reviewer === undefined) return skipAuthorOnly;
  return hasApproved(pullRequest.reviews, reviewer.login, pullRequest.headSha);
}

function getApprovingLogins(
  config: Config,
  authorLogin: AccountLogin,
): readonly Login[] {
  const highestFirst = [...config.groups].reverse();
  const top = highestFirst[0];
  if (top === undefined) return [];
  const others = (group: Group): Login[] =>
    group.reviewers.flatMap((reviewer) =>
      sameLogin(reviewer.login, authorLogin) ? [] : [reviewer.login],
    );
  const topOthers = others(top);
  if (topOthers.length > 0) return topOthers;
  for (const group of highestFirst.slice(1)) {
    const logins = others(group);
    if (logins.length > 0) return logins;
  }
  return [];
}

function isFallbackGroup(config: Config, authorLogin: AccountLogin): boolean {
  const top = lastGroup(config.groups);
  const authorOnly = top.reviewers.every((reviewer) =>
    sameLogin(reviewer.login, authorLogin),
  );
  return authorOnly && getApprovingLogins(config, authorLogin).length > 0;
}

type ReviewerPlan =
  | { readonly kind: "request"; readonly reviewers: readonly Login[] }
  | { readonly kind: "error"; readonly message: string };

function buildReviewerRequests(
  config: Config,
  pullRequest: PullRequest,
): ReviewerPlan {
  if (pullRequest.draft) return { kind: "request", reviewers: [] };
  for (let index = 0; index < config.groups.length; index += 1) {
    const group = config.groups[index];
    if (group === undefined) continue;
    const earlier = config.groups.slice(0, index);
    const skipAuthorOnly = config.mode === "human-or-bot";
    if (
      !earlier.every((stage) =>
        isStageFinished(stage, pullRequest, skipAuthorOnly),
      )
    ) {
      break;
    }
    if (isStageFinished(group, pullRequest, skipAuthorOnly)) continue;
    const reviewer = reviewerForStage(
      group,
      pullRequest.number,
      pullRequest.authorLogin,
    );
    if (reviewer === undefined) {
      const approvers = getApprovingLogins(config, pullRequest.authorLogin);
      if (index === config.groups.length - 1 && approvers.length > 0) {
        break;
      }
      return {
        kind: "error",
        message: `Stage ${index + 1} has no reviewer who is not the pull request author.`,
      };
    }
    const alreadyRequested = pullRequest.requestedReviewers.some((login) =>
      sameLogin(login, reviewer.login),
    );
    if (
      alreadyRequested ||
      hasApproved(pullRequest.reviews, reviewer.login, pullRequest.headSha)
    ) {
      return { kind: "request", reviewers: [] };
    }
    return { kind: "request", reviewers: [reviewer.login] };
  }
  return { kind: "request", reviewers: [] };
}

function buildBotFailureSummary(logins: readonly AccountLogin[]): string {
  const verb = logins.length === 1 ? "has" : "have";
  return `${logins.join(", ")} ${verb} not approved the head commit.`;
}

function buildBotSuccessSummary(logins: readonly AccountLogin[]): string {
  const verb = logins.length === 1 ? "has" : "have";
  return `${logins.join(", ")} ${verb} approved the head commit.`;
}

function buildConclusion(
  config: Config,
  pullRequest: PullRequest,
): {
  readonly conclusion: CheckConclusion;
  readonly summary: string;
} {
  const headSha = pullRequest.headSha;
  const approvers = getApprovingLogins(config, pullRequest.authorLogin);
  const humanApproved = approvers.some((login) =>
    hasApproved(pullRequest.reviews, login, headSha),
  );
  const missingBots = config.bots.filter(
    (login) => !hasApproved(pullRequest.reviews, login, headSha),
  );
  const fallback = isFallbackGroup(config, pullRequest.authorLogin);
  if (config.mode === "human-or-bot") {
    if (humanApproved) {
      if (fallback) {
        return { conclusion: "success", summary: FALLBACK_SUCCESS_SUMMARY };
      }
      return { conclusion: "success", summary: SUCCESS_SUMMARY };
    }
    const approvedBots = config.bots.filter((login) =>
      hasApproved(pullRequest.reviews, login, headSha),
    );
    if (approvedBots.length > 0) {
      return {
        conclusion: "success",
        summary: buildBotSuccessSummary(approvedBots),
      };
    }
    return {
      conclusion: "failure",
      summary: HUMAN_OR_BOT_FAILURE_SUMMARY,
    };
  }
  if (humanApproved && missingBots.length === 0) {
    if (fallback && config.bots.length > 0) {
      return { conclusion: "success", summary: FALLBACK_BOT_SUCCESS_SUMMARY };
    }
    if (fallback) {
      return { conclusion: "success", summary: FALLBACK_SUCCESS_SUMMARY };
    }
    if (config.bots.length > 0) {
      return { conclusion: "success", summary: BOT_SUCCESS_SUMMARY };
    }
    return { conclusion: "success", summary: SUCCESS_SUMMARY };
  }
  if (!humanApproved) {
    return {
      conclusion: "failure",
      summary: fallback ? FALLBACK_FAILURE_SUMMARY : FAILURE_SUMMARY,
    };
  }
  return {
    conclusion: "failure",
    summary: buildBotFailureSummary(missingBots),
  };
}

export async function run(input: {
  readonly configurationText: string;
  readonly pullRequest: PullRequest;
  readonly github: GitHub;
}): Promise<RunResult> {
  if (
    !Number.isInteger(input.pullRequest.number) ||
    input.pullRequest.number < 1
  ) {
    return {
      kind: "error",
      message: "The pull request number must be a positive integer.",
    };
  }
  if (input.pullRequest.headSha.length === 0) {
    return {
      kind: "error",
      message: "The pull request head SHA is missing.",
    };
  }
  const parsed = parseConfig(input.configurationText);
  if (parsed.kind === "error") return parsed;
  const planned = buildReviewerRequests(parsed.config, input.pullRequest);
  if (planned.kind === "error") {
    const check = buildConclusion(parsed.config, input.pullRequest);
    if (check.conclusion === "success") {
      return {
        kind: "completed",
        conclusion: "success",
        summary: check.summary,
        requested: [],
      };
    }
    return planned;
  }
  const requested =
    input.pullRequest.fork || planned.reviewers.length === 0
      ? []
      : planned.reviewers;
  if (requested.length > 0) {
    await input.github.requestReviewers({ reviewers: requested });
  }
  const outcome = buildConclusion(parsed.config, input.pullRequest);
  return {
    kind: "completed",
    conclusion: outcome.conclusion,
    summary: outcome.summary,
    requested,
  };
}

export function reportRun(
  result: RunResult,
  report: {
    fail(message: string): void;
    note(message: string): void;
  },
): void {
  if (result.kind === "error") {
    report.fail(result.message);
    return;
  }
  report.note(result.summary);
  for (const login of result.requested) {
    report.note(`Requested ${login}.`);
  }
  if (result.conclusion === "failure") {
    report.fail(result.summary);
  }
}
