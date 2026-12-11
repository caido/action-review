export type Login = string & { readonly __brand: "Login" };

const LOGIN_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;

export function isLogin(input: string): input is Login {
  return LOGIN_PATTERN.test(input);
}

export function sameLogin(left: Login, right: Login): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

export type Reviewer = {
  readonly login: Login;
  readonly approve: boolean;
};

export type Group = {
  readonly reviewers: readonly Reviewer[];
};

export type Config = {
  readonly groups: readonly [Group, ...Group[]];
};

export type ReviewState =
  | "APPROVED"
  | "CHANGES_REQUESTED"
  | "COMMENTED"
  | "DISMISSED"
  | "PENDING";

export function isReviewState(input: string): input is ReviewState {
  switch (input) {
    case "APPROVED":
    case "CHANGES_REQUESTED":
    case "COMMENTED":
    case "DISMISSED":
    case "PENDING":
      return true;
    default:
      return false;
  }
}

export type SubmittedReview = {
  readonly login: Login;
  readonly state: ReviewState;
  readonly submittedAt: string;
};

export type PullRequest = {
  readonly number: number;
  readonly draft: boolean;
  readonly authorLogin: Login;
  readonly headSha: string;
  readonly requestedReviewers: readonly Login[];
  readonly reviews: readonly SubmittedReview[];
};

export const CHECK_NAME = "action-review";

export type CheckConclusion = "success" | "failure";

export type CheckPublication = {
  readonly name: typeof CHECK_NAME;
  readonly headSha: string;
  readonly conclusion: CheckConclusion;
  readonly title: string;
  readonly summary: string;
};

export type GitHub = {
  requestReviewers(input: {
    readonly reviewers: readonly Login[];
  }): Promise<void>;
  publishCheck(input: CheckPublication): Promise<void>;
};

export type RunResult =
  | {
      readonly kind: "completed";
      readonly conclusion: CheckConclusion;
      readonly summary: string;
      readonly requested: readonly Login[];
    }
  | {
      readonly kind: "error";
      readonly message: string;
    };

export const FAILURE_SUMMARY = "No code owner has approved.";
export const SUCCESS_SUMMARY = "A code owner has approved.";
