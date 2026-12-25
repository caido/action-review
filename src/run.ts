import {
  getApprovingLogins,
  getStageReviewer,
  isApproved,
  isBotStageFinished,
  isFallbackGroup,
  isSoloAuthor,
  isStageFinished,
  isTrustedBotAuthor,
} from "./approval.js";
import {
  buildFailureOutput,
  buildPullRequestChainLines,
  buildReviewChainLines,
} from "./chain.js";
import { parseConfig } from "./config.js";
import {
  BOT_SUCCESS_SUMMARY,
  EMPTY_GROUPS_SUCCESS_SUMMARY,
  FAILURE_SUMMARY,
  FALLBACK_BOT_SUCCESS_SUMMARY,
  FALLBACK_FAILURE_SUMMARY,
  FALLBACK_SUCCESS_SUMMARY,
  PENDING_EVALUATION_SUMMARY,
  REQUIRED_BOTS_SUCCESS_SUMMARY,
  SOLO_AUTHOR_SUCCESS_SUMMARY,
  SUCCESS_SUMMARY,
  TRUSTED_BOT_SUCCESS_SUMMARY,
  type AccountLogin,
  type CommitStatusState,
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

function buildReviewerRequests(input: {
  readonly config: Config;
  readonly pullRequest: PullRequest;
}): ReviewerPlan {
  if (input.pullRequest.draft) return { kind: "request", reviewers: [] };
  if (
    isTrustedBotAuthor({
      config: input.config,
      authorLogin: input.pullRequest.authorLogin,
    })
  ) {
    return { kind: "request", reviewers: [] };
  }
  if (
    !isBotStageFinished({
      config: input.config,
      pullRequest: input.pullRequest,
    })
  ) {
    return { kind: "request", reviewers: [] };
  }
  for (let index = 0; index < input.config.groups.length; index += 1) {
    const group = input.config.groups[index];
    if (group === undefined) continue;
    const earlier = input.config.groups.slice(0, index);
    if (
      !earlier.every((stage) =>
        isStageFinished({ group: stage, pullRequest: input.pullRequest }),
      )
    ) {
      break;
    }
    if (isStageFinished({ group, pullRequest: input.pullRequest })) continue;
    const reviewer = getStageReviewer({
      group,
      pullRequestNumber: input.pullRequest.number,
      authorLogin: input.pullRequest.authorLogin,
    });
    if (reviewer === undefined) {
      if (
        isSoloAuthor({
          config: input.config,
          authorLogin: input.pullRequest.authorLogin,
        })
      ) {
        return { kind: "request", reviewers: [] };
      }
      if (index === input.config.groups.length - 1) {
        break;
      }
      return {
        kind: "error",
        message: `Stage ${index + 1} has no reviewer who is not the pull request author.`,
      };
    }
    const alreadyRequested = input.pullRequest.requestedReviewers.some(
      (login) => sameLogin(login, reviewer.login),
    );
    if (
      alreadyRequested ||
      isApproved({
        reviews: input.pullRequest.reviews,
        login: reviewer.login,
        headSha: input.pullRequest.headSha,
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

function getMissingBots(input: {
  readonly config: Config;
  readonly pullRequest: PullRequest;
}): readonly AccountLogin[] {
  return input.config.bots.filter(
    (login) =>
      !isApproved({
        reviews: input.pullRequest.reviews,
        login,
        headSha: input.pullRequest.headSha,
      }),
  );
}

function isHumanApproved(input: {
  readonly config: Config;
  readonly pullRequest: PullRequest;
}): boolean {
  return getApprovingLogins({
    config: input.config,
    authorLogin: input.pullRequest.authorLogin,
  }).some((login) =>
    isApproved({
      reviews: input.pullRequest.reviews,
      login,
      headSha: input.pullRequest.headSha,
    }),
  );
}

function buildConclusion(input: {
  readonly config: Config;
  readonly pullRequest: PullRequest;
}): {
  readonly conclusion: CommitStatusState;
  readonly summary: string;
} {
  if (
    isTrustedBotAuthor({
      config: input.config,
      authorLogin: input.pullRequest.authorLogin,
    })
  ) {
    return { conclusion: "success", summary: TRUSTED_BOT_SUCCESS_SUMMARY };
  }
  const humanApproved = isHumanApproved(input);
  const missingBots = getMissingBots(input);
  const fallback = isFallbackGroup({
    config: input.config,
    authorLogin: input.pullRequest.authorLogin,
  });
  const soloAuthor = isSoloAuthor({
    config: input.config,
    authorLogin: input.pullRequest.authorLogin,
  });
  if (input.config.groups.length === 0) {
    if (missingBots.length > 0) {
      return {
        conclusion: "pending",
        summary: buildBotFailureSummary(missingBots),
      };
    }
    if (input.config.bots.length > 0) {
      return {
        conclusion: "success",
        summary: REQUIRED_BOTS_SUCCESS_SUMMARY,
      };
    }
    return { conclusion: "success", summary: EMPTY_GROUPS_SUCCESS_SUMMARY };
  }
  if (soloAuthor && missingBots.length === 0) {
    if (input.config.bots.length > 0) {
      return {
        conclusion: "success",
        summary: REQUIRED_BOTS_SUCCESS_SUMMARY,
      };
    }
    return { conclusion: "success", summary: SOLO_AUTHOR_SUCCESS_SUMMARY };
  }
  if (soloAuthor) {
    return {
      conclusion: "pending",
      summary: buildBotFailureSummary(missingBots),
    };
  }
  if (humanApproved && missingBots.length === 0) {
    if (fallback && input.config.bots.length > 0) {
      return { conclusion: "success", summary: FALLBACK_BOT_SUCCESS_SUMMARY };
    }
    if (fallback) {
      return { conclusion: "success", summary: FALLBACK_SUCCESS_SUMMARY };
    }
    if (input.config.bots.length > 0) {
      return { conclusion: "success", summary: BOT_SUCCESS_SUMMARY };
    }
    return { conclusion: "success", summary: SUCCESS_SUMMARY };
  }
  if (!humanApproved) {
    return {
      conclusion: "pending",
      summary: fallback ? FALLBACK_FAILURE_SUMMARY : FAILURE_SUMMARY,
    };
  }
  return {
    conclusion: "pending",
    summary: buildBotFailureSummary(missingBots),
  };
}

function buildCommitStatusWriteError(input: {
  readonly pullRequest: PullRequest;
  readonly caught: unknown;
  readonly chain: readonly string[];
}): Extract<RunResult, { kind: "error" }> | undefined {
  if (input.pullRequest.fork) return undefined;
  const message =
    input.caught instanceof Error
      ? input.caught.message
      : "The commit status write failed.";
  return { kind: "error", message, chain: input.chain };
}

export async function createCommitStatus(input: {
  readonly github: GitHub;
  readonly pullRequest: PullRequest;
  readonly state: CommitStatusState;
  readonly description: string;
  readonly chain: readonly string[];
}): Promise<Extract<RunResult, { kind: "error" }> | undefined> {
  try {
    await input.github.createCommitStatus({
      sha: input.pullRequest.headSha,
      state: input.state,
      description: input.description,
    });
    return undefined;
  } catch (caught: unknown) {
    return buildCommitStatusWriteError({
      pullRequest: input.pullRequest,
      caught,
      chain: input.chain,
    });
  }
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
  const openingError = await createCommitStatus({
    github: input.github,
    pullRequest: input.pullRequest,
    state: "pending",
    description: PENDING_EVALUATION_SUMMARY,
    chain: pullRequestLines,
  });
  if (openingError !== undefined) return openingError;
  const parsed = parseConfig(input.configurationText);
  if (parsed.kind === "error") {
    return { ...parsed, chain: pullRequestLines };
  }
  const chain = buildReviewChainLines({
    config: parsed.config,
    pullRequest: input.pullRequest,
  });
  const planned = buildReviewerRequests({
    config: parsed.config,
    pullRequest: input.pullRequest,
  });
  if (planned.kind === "error") {
    const check = buildConclusion({
      config: parsed.config,
      pullRequest: input.pullRequest,
    });
    if (check.conclusion === "success") {
      const statusError = await createCommitStatus({
        github: input.github,
        pullRequest: input.pullRequest,
        state: "success",
        description: check.summary,
        chain,
      });
      if (statusError !== undefined) return statusError;
      return {
        kind: "completed",
        conclusion: "success",
        summary: check.summary,
        requested: [],
        chain,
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
  const outcome = buildConclusion({
    config: parsed.config,
    pullRequest: input.pullRequest,
  });
  const statusError = await createCommitStatus({
    github: input.github,
    pullRequest: input.pullRequest,
    state: outcome.conclusion,
    description: outcome.summary,
    chain,
  });
  if (statusError !== undefined) return statusError;
  return {
    kind: "completed",
    conclusion: outcome.conclusion,
    summary: outcome.summary,
    requested,
    chain,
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
}
