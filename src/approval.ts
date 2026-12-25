import {
  type AccountLogin,
  type CommitSha,
  type Config,
  type Group,
  type Login,
  type PullRequest,
  type Reviewer,
  type SubmittedReview,
  sameLogin,
} from "./domain.js";

export function isApproved(input: {
  readonly reviews: readonly SubmittedReview[];
  readonly login: AccountLogin;
  readonly headSha: CommitSha;
}): boolean {
  const matching = input.reviews.flatMap((review, index) =>
    sameLogin(review.login, input.login) ? [{ review, index }] : [],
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
        approved = entry.review.commitId === input.headSha;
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

export function getStageReviewer(input: {
  readonly group: Group;
  readonly pullRequestNumber: number;
  readonly authorLogin: AccountLogin;
}): Reviewer | undefined {
  const count = input.group.reviewers.length;
  if (count === 0) return undefined;
  const start = (input.pullRequestNumber - 1) % count;
  for (let offset = 0; offset < count; offset += 1) {
    const reviewer = input.group.reviewers[(start + offset) % count];
    if (
      reviewer !== undefined &&
      !sameLogin(reviewer.login, input.authorLogin)
    ) {
      return reviewer;
    }
  }
  return undefined;
}

export function isStageFinished(input: {
  readonly group: Group;
  readonly pullRequest: PullRequest;
}): boolean {
  const reviewer = getStageReviewer({
    group: input.group,
    pullRequestNumber: input.pullRequest.number,
    authorLogin: input.pullRequest.authorLogin,
  });
  if (reviewer === undefined) return false;
  return isApproved({
    reviews: input.pullRequest.reviews,
    login: reviewer.login,
    headSha: input.pullRequest.headSha,
  });
}

export function getApprovingLogins(input: {
  readonly config: Config;
  readonly authorLogin: AccountLogin;
}): readonly Login[] {
  const highestFirst = [...input.config.groups].reverse();
  const top = highestFirst[0];
  if (top === undefined) return [];
  const others = (group: Group): Login[] =>
    group.reviewers.flatMap((reviewer) =>
      sameLogin(reviewer.login, input.authorLogin) ? [] : [reviewer.login],
    );
  const topOthers = others(top);
  if (topOthers.length > 0) return topOthers;
  for (const group of highestFirst.slice(1)) {
    const logins = others(group);
    if (logins.length > 0) return logins;
  }
  return [];
}

export function isSoloAuthor(input: {
  readonly config: Config;
  readonly authorLogin: AccountLogin;
}): boolean {
  return getApprovingLogins(input).length === 0;
}

export function isTrustedBotAuthor(input: {
  readonly config: Config;
  readonly authorLogin: AccountLogin;
}): boolean {
  return input.config.trustedBots.some((login) =>
    sameLogin(login, input.authorLogin),
  );
}

export function isBotStageFinished(input: {
  readonly config: Config;
  readonly pullRequest: PullRequest;
}): boolean {
  return input.config.bots.every(
    (login) =>
      sameLogin(login, input.pullRequest.authorLogin) ||
      isApproved({
        reviews: input.pullRequest.reviews,
        login,
        headSha: input.pullRequest.headSha,
      }),
  );
}

export function isFallbackGroup(input: {
  readonly config: Config;
  readonly authorLogin: AccountLogin;
}): boolean {
  const top = input.config.groups[input.config.groups.length - 1];
  if (top === undefined) return false;
  const authorOnly = top.reviewers.every((reviewer) =>
    sameLogin(reviewer.login, input.authorLogin),
  );
  return authorOnly && !isSoloAuthor(input);
}

export function getFallbackGroup(input: {
  readonly config: Config;
  readonly authorLogin: AccountLogin;
}): Group | undefined {
  if (!isFallbackGroup(input)) return undefined;
  const highestFirst = [...input.config.groups].reverse();
  for (const group of highestFirst.slice(1)) {
    const others = group.reviewers.filter(
      (reviewer) => !sameLogin(reviewer.login, input.authorLogin),
    );
    if (others.length > 0) return group;
  }
  return undefined;
}
