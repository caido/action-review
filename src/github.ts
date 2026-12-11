import {
  type CheckPublication,
  type GitHub,
  type Login,
  type PullRequest,
  type SubmittedReview,
  isLogin,
  isReviewState,
} from "./domain.js";

const PAGE_SIZE = 100;
const MAX_REVIEW_PAGES = 20;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function joinUrl(apiUrl: string, path: string): string {
  const base = apiUrl.endsWith("/") ? apiUrl : `${apiUrl}/`;
  const relative = path.startsWith("/") ? path.slice(1) : path;
  return new URL(relative, base).href;
}

function readLogin(value: unknown, label: string): Login {
  if (typeof value !== "string" || !isLogin(value)) {
    throw new Error(`${label} is not a GitHub username.`);
  }
  return value;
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
      login: readLogin(entry.user.login, "A review login"),
      state,
      submittedAt,
    });
  }
  return reviews;
}

function readPullRequest(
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
  if (!isRecord(value.head) || typeof value.head.sha !== "string") {
    throw new Error("The pull request head SHA is missing.");
  }
  if (value.head.sha.length === 0) {
    throw new Error("The pull request head SHA is missing.");
  }
  if (!Array.isArray(value.requested_reviewers)) {
    throw new Error("The requested reviewers list is missing.");
  }
  const requestedReviewers = value.requested_reviewers.map((reviewer) => {
    if (!isRecord(reviewer)) {
      throw new Error("A requested reviewer was not an object.");
    }
    return readLogin(reviewer.login, "A requested reviewer");
  });
  return {
    number,
    draft: value.draft,
    authorLogin: readLogin(value.user.login, "The pull request author"),
    headSha: value.head.sha,
    requestedReviewers,
    reviews,
  };
}

export function createGitHub(input: {
  readonly apiUrl: string;
  readonly token: string;
  readonly owner: string;
  readonly repo: string;
  readonly number: number;
  readonly fetchImpl?: typeof fetch;
}): GitHub & {
  getPullRequest(): Promise<PullRequest>;
} {
  const fetchImpl = input.fetchImpl ?? fetch;
  const root = `repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}`;

  async function request(method: "GET" | "POST", path: string, body?: unknown) {
    const headers = new Headers({
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${input.token}`,
      "User-Agent": "caido-action-review",
      "X-GitHub-Api-Version": "2022-11-28",
    });
    let payload: string | undefined;
    if (body !== undefined) {
      headers.set("Content-Type", "application/json");
      payload = JSON.stringify(body);
    }
    const response = await fetchImpl(
      joinUrl(input.apiUrl, path),
      payload === undefined
        ? { method, headers }
        : { method, headers, body: payload },
    );
    const text = await response.text();
    if (!response.ok) {
      throw new Error(
        `GitHub responded ${response.status} for ${method} ${path}.`,
      );
    }
    if (text.length === 0) return undefined;
    try {
      const value: unknown = JSON.parse(text);
      return value;
    } catch {
      throw new Error(`GitHub returned invalid JSON for ${method} ${path}.`);
    }
  }

  async function getReviews(): Promise<SubmittedReview[]> {
    const reviews: SubmittedReview[] = [];
    for (let page = 1; page <= MAX_REVIEW_PAGES; page += 1) {
      const path = `${root}/pulls/${input.number}/reviews?per_page=${PAGE_SIZE}&page=${page}`;
      const body = await request("GET", path);
      if (!Array.isArray(body)) {
        throw new Error("The reviews response was not a list.");
      }
      reviews.push(...readReviews(body));
      if (body.length < PAGE_SIZE) return reviews;
    }
    throw new Error("The pull request has too many reviews to read.");
  }

  return {
    async getPullRequest() {
      const body = await request("GET", `${root}/pulls/${input.number}`);
      const reviews = await getReviews();
      return readPullRequest(body, reviews);
    },
    async requestReviewers(query) {
      if (query.reviewers.length === 0) {
        throw new Error("requestReviewers requires a username.");
      }
      await request(
        "POST",
        `${root}/pulls/${input.number}/requested_reviewers`,
        { reviewers: query.reviewers },
      );
    },
    async publishCheck(check: CheckPublication) {
      await request("POST", `${root}/check-runs`, {
        name: check.name,
        head_sha: check.headSha,
        status: "completed",
        conclusion: check.conclusion,
        output: {
          title: check.title,
          summary: check.summary,
        },
      });
    },
  };
}
