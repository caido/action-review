import {
  type AccountLogin,
  type Config,
  type Group,
  type Login,
  type PullRequest,
  type Reviewer,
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

export function hasApproved(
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

export function reviewerForStage(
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

export function isStageFinished(
  group: Group,
  pullRequest: PullRequest,
): boolean {
  const reviewer = reviewerForStage(
    group,
    pullRequest.number,
    pullRequest.authorLogin,
  );
  if (reviewer === undefined) return false;
  return hasApproved(pullRequest.reviews, reviewer.login, pullRequest.headSha);
}

export function getApprovingLogins(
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

export function isFallbackGroup(
  config: Config,
  authorLogin: AccountLogin,
): boolean {
  const top = lastGroup(config.groups);
  const authorOnly = top.reviewers.every((reviewer) =>
    sameLogin(reviewer.login, authorLogin),
  );
  return authorOnly && getApprovingLogins(config, authorLogin).length > 0;
}

export function getFallbackGroup(
  config: Config,
  authorLogin: AccountLogin,
): Group | undefined {
  if (!isFallbackGroup(config, authorLogin)) return undefined;
  const highestFirst = [...config.groups].reverse();
  for (const group of highestFirst.slice(1)) {
    const others = group.reviewers.filter(
      (reviewer) => !sameLogin(reviewer.login, authorLogin),
    );
    if (others.length > 0) return group;
  }
  return undefined;
}
