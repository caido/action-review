import { getOctokit } from "@actions/github";

import {
  type AccountLogin,
  type CommitSha,
  type GitHub,
  type PullRequest,
  type SubmittedReview,
  isAccountLogin,
  isCommitSha,
  isReviewState,
} from "./domain.js";
import { isRecord } from "./record.js";

const PAGE_SIZE = 100;
const MAX_REVIEW_PAGES = 20;

function parseLogin(value: unknown, label: string): AccountLogin {
  if (typeof value !== "string" || !isAccountLogin(value)) {
    throw new Error(`${label} is not a GitHub username.`);
  }
  return value;
}

function parseCommitId(value: unknown): CommitSha | null {
  if (value === null) return null;
  if (typeof value === "string" && isCommitSha(value)) return value;
  throw new Error("A review is missing commit_id.");
}

function readReviews(value: unknown): SubmittedReview[] {
  if (!Array.isArray(value)) {
    throw new Error("The reviews response was not a list.");
  }
  const reviews: SubmittedReview[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) throw new Error("A review was not an object.");
    if (entry.user === null) continue;
    if (!isRecord(entry.user)) {
      throw new Error("A review user was not an object.");
    }
    const state = entry.state;
    const submittedAt = entry.submitted_at;
    if (typeof state !== "string" || !isReviewState(state)) continue;
    if (typeof submittedAt !== "string" || submittedAt.length === 0) {
      throw new Error("A review is missing submitted_at.");
    }
    reviews.push({
      login: parseLogin(entry.user.login, "A review login"),
      state,
      submittedAt,
      commitId: parseCommitId(entry.commit_id),
    });
  }
  return reviews;
}

function parseRepoFullName(value: unknown, label: string): string {
  if (!isRecord(value) || typeof value.full_name !== "string") {
    throw new Error(`${label} is missing.`);
  }
  if (value.full_name.length === 0) {
    throw new Error(`${label} is missing.`);
  }
  return value.full_name;
}

function parseSha(value: unknown, label: string): CommitSha {
  if (typeof value !== "string" || !isCommitSha(value)) {
    throw new Error(`${label} is missing.`);
  }
  return value;
}

function parseHeadRepo(head: Record<string, unknown>): string | null {
  if (head.repo === null) return null;
  return parseRepoFullName(head.repo, "The pull request head repository");
}

function isForkPullRequest(headRepo: string | null, baseRepo: string): boolean {
  if (headRepo === null) return true;
  return headRepo.toLowerCase() !== baseRepo.toLowerCase();
}

function parsePullRequest(
  value: unknown,
  reviews: readonly SubmittedReview[],
): PullRequest {
  if (!isRecord(value)) {
    throw new Error("The pull request response was not an object.");
  }
  const number = value.number;
  if (typeof number !== "number" || !Number.isInteger(number) || number < 1) {
    throw new Error("The pull request number is missing.");
  }
  if (typeof value.draft !== "boolean") {
    throw new Error("The pull request draft flag is missing.");
  }
  if (!isRecord(value.user)) {
    throw new Error("The pull request author is missing.");
  }
  if (!isRecord(value.head)) {
    throw new Error("The pull request head SHA is missing.");
  }
  const headSha = parseSha(value.head.sha, "The pull request head SHA");
  if (!isRecord(value.base)) {
    throw new Error("The pull request base SHA is missing.");
  }
  const baseSha = parseSha(value.base.sha, "The pull request base SHA");
  const baseRepo = parseRepoFullName(
    value.base.repo,
    "The pull request base repository",
  );
  const headRepo = parseHeadRepo(value.head);
  if (!Array.isArray(value.requested_reviewers)) {
    throw new Error("The requested reviewers list is missing.");
  }
  const requestedReviewers = value.requested_reviewers.map((reviewer) => {
    if (!isRecord(reviewer)) {
      throw new Error("A requested reviewer was not an object.");
    }
    return parseLogin(reviewer.login, "A requested reviewer");
  });
  return {
    number,
    draft: value.draft,
    authorLogin: parseLogin(value.user.login, "The pull request author"),
    headSha,
    baseSha,
    fork: isForkPullRequest(headRepo, baseRepo),
    requestedReviewers,
    reviews,
  };
}

function parseConfigurationFile(value: unknown, path: string): string {
  if (Array.isArray(value) || !isRecord(value) || value.type !== "file") {
    throw new Error(`Configuration path ${path} is not a file.`);
  }
  if (value.encoding !== "base64" || typeof value.content !== "string") {
    throw new Error(`Could not read the configuration file at ${path}.`);
  }
  return Buffer.from(value.content.replaceAll("\n", ""), "base64").toString(
    "utf8",
  );
}

function statusOf(caught: unknown): number | undefined {
  if (!isRecord(caught) || typeof caught.status !== "number") return undefined;
  return caught.status;
}

function explain(caught: unknown, method: string, path: string): Error {
  const status = statusOf(caught);
  const message =
    status === undefined
      ? `GitHub request failed for ${method} ${path}.`
      : `GitHub responded ${status} for ${method} ${path}.`;
  return new Error(message, { cause: caught });
}

export function createGitHub(input: {
  readonly apiUrl: string;
  readonly token: string;
  readonly owner: string;
  readonly repo: string;
  readonly number: number;
}): GitHub & {
  getPullRequest(): Promise<PullRequest>;
  getConfiguration(input: {
    readonly path: string;
    readonly ref: string;
  }): Promise<string>;
} {
  const octokit = getOctokit(input.token, { baseUrl: input.apiUrl });
  const owner = input.owner;
  const repo = input.repo;
  const pullNumber = input.number;

  async function getReviews(): Promise<SubmittedReview[]> {
    const reviews: SubmittedReview[] = [];
    for (let page = 1; page <= MAX_REVIEW_PAGES; page += 1) {
      let data: unknown;
      try {
        const response = await octokit.rest.pulls.listReviews({
          owner,
          repo,
          pull_number: pullNumber,
          per_page: PAGE_SIZE,
          page,
        });
        data = response.data;
      } catch (caught: unknown) {
        throw explain(
          caught,
          "GET",
          `repos/${owner}/${repo}/pulls/${pullNumber}/reviews`,
        );
      }
      if (!Array.isArray(data)) {
        throw new Error("The reviews response was not a list.");
      }
      reviews.push(...readReviews(data));
      if (data.length < PAGE_SIZE) return reviews;
    }
    throw new Error("The pull request has too many reviews to read.");
  }

  return {
    async getPullRequest() {
      let body: unknown;
      try {
        const response = await octokit.rest.pulls.get({
          owner,
          repo,
          pull_number: pullNumber,
        });
        body = response.data;
      } catch (caught: unknown) {
        throw explain(
          caught,
          "GET",
          `repos/${owner}/${repo}/pulls/${pullNumber}`,
        );
      }
      const reviews = await getReviews();
      return parsePullRequest(body, reviews);
    },
    async getConfiguration(query) {
      let body: unknown;
      try {
        const response = await octokit.rest.repos.getContent({
          owner,
          repo,
          path: query.path,
          ref: query.ref,
        });
        body = response.data;
      } catch (caught: unknown) {
        if (statusOf(caught) === 404) {
          throw new Error(
            `Configuration file not found at ${query.path} on the base branch.`,
            { cause: caught },
          );
        }
        throw explain(
          caught,
          "GET",
          `repos/${owner}/${repo}/contents/${query.path}`,
        );
      }
      return parseConfigurationFile(body, query.path);
    },
    async requestReviewers(query) {
      if (query.reviewers.length === 0) {
        throw new Error("requestReviewers requires a username.");
      }
      try {
        await octokit.rest.pulls.requestReviewers({
          owner,
          repo,
          pull_number: pullNumber,
          reviewers: [...query.reviewers],
        });
      } catch (caught: unknown) {
        throw explain(
          caught,
          "POST",
          `repos/${owner}/${repo}/pulls/${pullNumber}/requested_reviewers`,
        );
      }
    },
    async createCommitStatus(query) {
      try {
        await octokit.rest.repos.createCommitStatus({
          owner,
          repo,
          sha: query.sha,
          state: query.state,
          context: "action-review",
          description: query.description.slice(0, 140),
        });
      } catch (caught: unknown) {
        throw explain(
          caught,
          "POST",
          `repos/${owner}/${repo}/statuses/${query.sha}`,
        );
      }
    },
  };
}
