export type CommitSha = string & { readonly __brand: "CommitSha" };

export function isCommitSha(input: string): input is CommitSha {
  return input.length > 0;
}

export function parseCommitSha(input: string): CommitSha {
  if (!isCommitSha(input)) {
    throw new Error(`Not a commit SHA: ${input}`);
  }
  return input;
}

export type AccountLogin = string & { readonly __brand: "AccountLogin" };
export type Login = AccountLogin & { readonly __human: "Login" };

const HUMAN_LOGIN_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const BOT_SUFFIX = "[bot]";

export function isLogin(input: string): input is Login {
  return HUMAN_LOGIN_PATTERN.test(input);
}

export type BotLogin = AccountLogin & { readonly __bot: "BotLogin" };

export function isBotLogin(input: string): input is BotLogin {
  if (!input.endsWith(BOT_SUFFIX)) return false;
  const name = input.slice(0, -BOT_SUFFIX.length);
  return isLogin(name);
}

export function isAccountLogin(input: string): input is AccountLogin {
  return isLogin(input) || isBotLogin(input);
}

export function sameLogin(left: AccountLogin, right: AccountLogin): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

export type Reviewer = {
  readonly login: Login;
};

export type Group = {
  readonly priority: number;
  readonly reviewers: readonly Reviewer[];
};

export type Config = {
  readonly groups: readonly Group[];
  readonly bots: readonly BotLogin[];
  readonly trustedBots: readonly BotLogin[];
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
  readonly login: AccountLogin;
  readonly state: ReviewState;
  readonly submittedAt: string;
  readonly commitId: CommitSha | null;
};

export type PullRequest = {
  readonly number: number;
  readonly draft: boolean;
  readonly authorLogin: AccountLogin;
  readonly headSha: CommitSha;
  readonly baseSha: CommitSha;
  readonly fork: boolean;
  readonly requestedReviewers: readonly AccountLogin[];
  readonly reviews: readonly SubmittedReview[];
};

export type CommitStatusState = "success" | "pending";

export type GitHub = {
  requestReviewers(input: {
    readonly reviewers: readonly Login[];
  }): Promise<void>;
  createCommitStatus(input: {
    readonly sha: CommitSha;
    readonly state: CommitStatusState;
    readonly description: string;
  }): Promise<void>;
};

export type RunResult =
  | {
      readonly kind: "completed";
      readonly conclusion: CommitStatusState;
      readonly summary: string;
      readonly requested: readonly Login[];
      readonly chain: readonly string[];
    }
  | {
      readonly kind: "error";
      readonly message: string;
      readonly chain: readonly string[];
    };

export const PENDING_EVALUATION_SUMMARY =
  "The action has not finished evaluating the head commit.";
export const FAILURE_SUMMARY = "No code owner has approved the head commit.";
export const SUCCESS_SUMMARY = "A code owner has approved the head commit.";
export const FALLBACK_FAILURE_SUMMARY =
  "The next lower-priority group has not approved the head commit.";
export const FALLBACK_SUCCESS_SUMMARY =
  "The next lower-priority group has approved the head commit.";
export const BOT_SUCCESS_SUMMARY =
  "A code owner and the required bots have approved the head commit.";
export const FALLBACK_BOT_SUCCESS_SUMMARY =
  "The next lower-priority group and the required bots have approved the head commit.";
export const SOLO_AUTHOR_SUCCESS_SUMMARY =
  "The pull request author is the only configured username.";
export const REQUIRED_BOTS_SUCCESS_SUMMARY =
  "The required bots have approved the head commit.";
export const EMPTY_GROUPS_SUCCESS_SUMMARY = "No usernames are configured.";
export const TRUSTED_BOT_SUCCESS_SUMMARY =
  "The pull request author is a trusted bot.";
