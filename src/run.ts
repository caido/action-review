import {
  getApprovingLogins,
  getStageReviewer,
  isApproved,
  isFallbackGroup,
  isStageFinished,
} from "./approval.js";
import {
  buildFailureOutput,
  buildPullRequestChainLines,
  buildReviewChainLines,
} from "./chain.js";
import { parseConfig } from "./config.js";
import {
  BOT_SUCCESS_SUMMARY,
  FAILURE_SUMMARY,
  FALLBACK_BOT_SUCCESS_SUMMARY,
  FALLBACK_FAILURE_SUMMARY,
  FALLBACK_SUCCESS_SUMMARY,
  SUCCESS_SUMMARY,
  type AccountLogin,
  type CheckConclusion,
  type Config,
  type GitHub,
  type Login,
  type PullRequest,
  type RunResult,
  sameLogin,
} from "./domain.js";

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
    if (
      !earlier.every((stage) =>
        isStageFinished({ group: stage, pullRequest }),
      )
    ) {
      break;
    }
    if (isStageFinished({ group, pullRequest })) continue;
    const reviewer = getStageReviewer({
      group,
      pullRequestNumber: pullRequest.number,
      authorLogin: pullRequest.authorLogin,
    });
    if (reviewer === undefined) {
      const approvers = getApprovingLogins({
        config,
        authorLogin: pullRequest.authorLogin,
      });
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
      isApproved({
        reviews: pullRequest.reviews,
        login: reviewer.login,
        headSha: pullRequest.headSha,
      })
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

function getMissingBots(
  config: Config,
  pullRequest: PullRequest,
): readonly AccountLogin[] {
  return config.bots.filter(
    (login) =>
      !isApproved({
        reviews: pullRequest.reviews,
        login,
        headSha: pullRequest.headSha,
      }),
  );
}

function isHumanApproved(config: Config, pullRequest: PullRequest): boolean {
  return getApprovingLogins({
    config,
    authorLogin: pullRequest.authorLogin,
  }).some((login) =>
    isApproved({
      reviews: pullRequest.reviews,
      login,
      headSha: pullRequest.headSha,
    }),
  );
}

function buildConclusion(
  config: Config,
  pullRequest: PullRequest,
): {
  readonly conclusion: CheckConclusion;
  readonly summary: string;
} {
  const humanApproved = isHumanApproved(config, pullRequest);
  const missingBots = getMissingBots(config, pullRequest);
  const fallback = isFallbackGroup({
    config,
    authorLogin: pullRequest.authorLogin,
  });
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

function buildFailingStep(input: {
  readonly config: Config;
  readonly pullRequest: PullRequest;
  readonly summary: string;
}): string {
  const missingBots = getMissingBots(input.config, input.pullRequest);
  if (
    !isHumanApproved(input.config, input.pullRequest) &&
    missingBots.length > 0
  ) {
    return `${input.summary} ${buildBotFailureSummary(missingBots)}`;
  }
  return input.summary;
}

export async function run(input: {
  readonly configurationText: string;
  readonly pullRequest: PullRequest;
  readonly github: GitHub;
}): Promise<RunResult> {
  const pullRequestLines = buildPullRequestChainLines(input.pullRequest);
  if (
    !Number.isInteger(input.pullRequest.number) ||
    input.pullRequest.number < 1
  ) {
    return {
      kind: "error",
      message: "The pull request number must be a positive integer.",
      chain: pullRequestLines,
    };
  }
  if (input.pullRequest.headSha.length === 0) {
    return {
      kind: "error",
      message: "The pull request head SHA is missing.",
      chain: pullRequestLines,
    };
  }
  const parsed = parseConfig(input.configurationText);
  if (parsed.kind === "error") {
    return { ...parsed, chain: pullRequestLines };
  }
  const chain = buildReviewChainLines({
    config: parsed.config,
    pullRequest: input.pullRequest,
  });
  const planned = buildReviewerRequests(parsed.config, input.pullRequest);
  if (planned.kind === "error") {
    const check = buildConclusion(parsed.config, input.pullRequest);
    if (check.conclusion === "success") {
      return {
        kind: "completed",
        conclusion: "success",
        summary: check.summary,
        requested: [],
        chain,
        failingStep: check.summary,
      };
    }
    return { ...planned, chain };
  }
  const requested =
    input.pullRequest.fork || planned.reviewers.length === 0
      ? []
      : planned.reviewers;
  if (requested.length > 0) {
    try {
      await input.github.requestReviewers({ reviewers: requested });
    } catch (caught: unknown) {
      const message =
        caught instanceof Error
          ? caught.message
          : "The reviewer request failed.";
      return { kind: "error", message, chain };
    }
  }
  const outcome = buildConclusion(parsed.config, input.pullRequest);
  return {
    kind: "completed",
    conclusion: outcome.conclusion,
    summary: outcome.summary,
    requested,
    chain,
    failingStep:
      outcome.conclusion === "failure"
        ? buildFailingStep({
            config: parsed.config,
            pullRequest: input.pullRequest,
            summary: outcome.summary,
          })
        : outcome.summary,
  };
}

export function reportRun(
  result: RunResult,
  report: {
    fail(message: string): void;
    note(message: string): void;
  },
): void {
  for (const line of result.chain) {
    report.note(line);
  }
  if (result.kind === "error") {
    report.fail(
      buildFailureOutput({ chain: result.chain, failingStep: result.message }),
    );
    return;
  }
  report.note(result.summary);
  for (const login of result.requested) {
    report.note(`Requested ${login}.`);
  }
  if (result.conclusion === "failure") {
    report.fail(
      buildFailureOutput({
        chain: result.chain,
        failingStep: result.failingStep,
      }),
    );
  }
}
