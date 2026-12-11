import { parseConfig } from "./config.js";
import {
  CHECK_NAME,
  FAILURE_SUMMARY,
  SUCCESS_SUMMARY,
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
  login: Login,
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
        approved = true;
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
  authorLogin: Login,
): Reviewer | undefined {
  const count = group.reviewers.length;
  if (count === 0) return undefined;
  const start = (pullRequestNumber - 1) % count;
  for (let offset = 0; offset < count; offset += 1) {
    const reviewer = group.reviewers[(start + offset) % count];
    if (
      reviewer !== undefined &&
      reviewer.approve &&
      !sameLogin(reviewer.login, authorLogin)
    ) {
      return reviewer;
    }
  }
  return undefined;
}

function isStageFinished(group: Group, pullRequest: PullRequest): boolean {
  const reviewer = reviewerForStage(
    group,
    pullRequest.number,
    pullRequest.authorLogin,
  );
  if (reviewer === undefined || !reviewer.approve) return false;
  return hasApproved(pullRequest.reviews, reviewer.login);
}

function isCodeOwnerApproved(
  config: Config,
  pullRequest: PullRequest,
): boolean {
  const owners = lastGroup(config.groups);
  return owners.reviewers.some((reviewer) => {
    if (!reviewer.approve) return false;
    if (sameLogin(reviewer.login, pullRequest.authorLogin)) return false;
    return hasApproved(pullRequest.reviews, reviewer.login);
  });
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
    if (!earlier.every((stage) => isStageFinished(stage, pullRequest))) {
      break;
    }
    if (isStageFinished(group, pullRequest)) continue;
    const reviewer = reviewerForStage(
      group,
      pullRequest.number,
      pullRequest.authorLogin,
    );
    if (reviewer === undefined) {
      return {
        kind: "error",
        message: `Stage ${index + 1} has no reviewer who is not the pull request author.`,
      };
    }
    const alreadyRequested = pullRequest.requestedReviewers.some((login) =>
      sameLogin(login, reviewer.login),
    );
    if (alreadyRequested || hasApproved(pullRequest.reviews, reviewer.login)) {
      return { kind: "request", reviewers: [] };
    }
    return { kind: "request", reviewers: [reviewer.login] };
  }
  return { kind: "request", reviewers: [] };
}

function conclusionFor(
  config: Config,
  pullRequest: PullRequest,
): {
  readonly conclusion: CheckConclusion;
  readonly summary: string;
} {
  if (isCodeOwnerApproved(config, pullRequest)) {
    return { conclusion: "success", summary: SUCCESS_SUMMARY };
  }
  return { conclusion: "failure", summary: FAILURE_SUMMARY };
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
    const owner = conclusionFor(parsed.config, input.pullRequest);
    if (owner.conclusion === "success") {
      await input.github.publishCheck({
        name: CHECK_NAME,
        headSha: input.pullRequest.headSha,
        conclusion: "success",
        title: CHECK_NAME,
        summary: owner.summary,
      });
      return {
        kind: "completed",
        conclusion: "success",
        summary: owner.summary,
        requested: [],
      };
    }
    await input.github.publishCheck({
      name: CHECK_NAME,
      headSha: input.pullRequest.headSha,
      conclusion: "failure",
      title: CHECK_NAME,
      summary: planned.message,
    });
    return planned;
  }
  if (planned.reviewers.length > 0) {
    await input.github.requestReviewers({ reviewers: planned.reviewers });
  }
  const outcome = conclusionFor(parsed.config, input.pullRequest);
  await input.github.publishCheck({
    name: CHECK_NAME,
    headSha: input.pullRequest.headSha,
    conclusion: outcome.conclusion,
    title: CHECK_NAME,
    summary: outcome.summary,
  });
  return {
    kind: "completed",
    conclusion: outcome.conclusion,
    summary: outcome.summary,
    requested: planned.reviewers,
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
