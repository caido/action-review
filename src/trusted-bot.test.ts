import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  type AccountLogin,
  type GitHub,
  type Login,
  type PullRequest,
  type RunResult,
  type SubmittedReview,
  isAccountLogin,
  isLogin,
  parseCommitSha,
  sameLogin,
} from "./domain.js";
import { reportRun, run } from "./run.js";

const trustedConfiguration = `
bots:
  - coderabbitai[bot]
trusted-bots:
  - renovate[bot]
groups:
  - priority: 1
    reviewers:
      - login: ann
      - login: bob
  - priority: 2
    reviewers:
      - login: dee
`;

const untrustedConfiguration = `
bots:
  - coderabbitai[bot]
groups:
  - priority: 1
    reviewers:
      - login: ann
      - login: bob
  - priority: 2
    reviewers:
      - login: dee
`;

function parseLogin(value: string): Login {
  if (!isLogin(value)) throw new Error(`Not a username: ${value}`);
  return value;
}

function parseAccountLogin(value: string): AccountLogin {
  if (!isAccountLogin(value)) throw new Error(`Not a login: ${value}`);
  return value;
}

function buildPullRequest(
  input: {
    readonly authorLogin?: string;
    readonly requestedReviewers?: readonly string[];
    readonly reviews?: PullRequest["reviews"];
  } = {},
): PullRequest {
  return {
    number: 1,
    draft: false,
    authorLogin: parseAccountLogin(input.authorLogin ?? "zed"),
    headSha: parseCommitSha("abc123"),
    baseSha: parseCommitSha("base123"),
    fork: false,
    requestedReviewers: (input.requestedReviewers ?? []).map(parseAccountLogin),
    reviews: input.reviews ?? [],
  };
}

const botHeadApproval: SubmittedReview = {
  login: parseAccountLogin("coderabbitai[bot]"),
  state: "APPROVED",
  submittedAt: "2026-12-01T00:00:00Z",
  commitId: parseCommitSha("abc123"),
};

function buildHistory(initial: PullRequest) {
  let current = initial;
  const requestCalls: Login[][] = [];
  const github: GitHub = {
    async createCommitStatus() {
      return undefined;
    },
    async requestReviewers({ reviewers }) {
      requestCalls.push([...reviewers]);
      const requestedReviewers = [...current.requestedReviewers];
      for (const reviewer of reviewers) {
        if (
          requestedReviewers.some((existing) => sameLogin(existing, reviewer))
        ) {
          throw new Error(`Duplicate request for ${reviewer}`);
        }
        requestedReviewers.push(reviewer);
      }
      current = { ...current, requestedReviewers };
    },
  };
  return {
    github,
    requestCalls,
    pullRequest: () => current,
  };
}

function toResultWithoutLogFields(result: RunResult) {
  if (result.kind === "error") {
    return { kind: result.kind, message: result.message };
  }
  return {
    kind: result.kind,
    conclusion: result.conclusion,
    summary: result.summary,
    requested: result.requested,
  };
}

describe("trusted bots", () => {
  it("treats an unset trusted-bots list as empty", async () => {
    const history = buildHistory(
      buildPullRequest({
        authorLogin: "renovate[bot]",
        reviews: [botHeadApproval],
      }),
    );

    const result = await run({
      configurationText: untrustedConfiguration,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(toResultWithoutLogFields(result)).toEqual({
      kind: "completed",
      conclusion: "pending",
      summary: "No code owner has approved the head commit.",
      requested: [parseLogin("ann")],
    });
    expect(history.requestCalls).toEqual([[parseLogin("ann")]]);
  });

  it("treats an empty trusted-bots list as empty", async () => {
    const history = buildHistory(
      buildPullRequest({
        authorLogin: "renovate[bot]",
        reviews: [botHeadApproval],
      }),
    );

    const result = await run({
      configurationText: `
bots:
  - coderabbitai[bot]
trusted-bots: []
groups:
  - priority: 1
    reviewers:
      - login: ann
      - login: bob
  - priority: 2
    reviewers:
      - login: dee
`,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(toResultWithoutLogFields(result)).toEqual({
      kind: "completed",
      conclusion: "pending",
      summary: "No code owner has approved the head commit.",
      requested: [parseLogin("ann")],
    });
    expect(history.requestCalls).toEqual([[parseLogin("ann")]]);
  });

  it("passes a configured trusted-bot author without reviewer requests or approvals", async () => {
    const history = buildHistory(
      buildPullRequest({ authorLogin: "renovate[bot]" }),
    );

    const result = await run({
      configurationText: trustedConfiguration,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(toResultWithoutLogFields(result)).toEqual({
      kind: "completed",
      conclusion: "success",
      summary: "The pull request author is a trusted bot.",
      requested: [],
    });
    expect(history.requestCalls).toEqual([]);
  });

  it("matches a trusted-bot author without regard to login case", async () => {
    const history = buildHistory(
      buildPullRequest({ authorLogin: "Renovate[bot]" }),
    );

    const result = await run({
      configurationText: trustedConfiguration,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(result).toMatchObject({
      conclusion: "success",
      requested: [],
    });
    expect(history.requestCalls).toEqual([]);
  });

  it("keeps reviewer requests and approval requirements for any other author", async () => {
    const history = buildHistory(
      buildPullRequest({ authorLogin: "zed", reviews: [botHeadApproval] }),
    );

    const result = await run({
      configurationText: trustedConfiguration,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(toResultWithoutLogFields(result)).toEqual({
      kind: "completed",
      conclusion: "pending",
      summary: "No code owner has approved the head commit.",
      requested: [parseLogin("ann")],
    });
    expect(history.requestCalls).toEqual([[parseLogin("ann")]]);
  });

  it("keeps approval requirements when a required review bot opens the pull request", async () => {
    const history = buildHistory(
      buildPullRequest({ authorLogin: "coderabbitai[bot]" }),
    );

    const result = await run({
      configurationText: trustedConfiguration,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(toResultWithoutLogFields(result)).toEqual({
      kind: "completed",
      conclusion: "pending",
      summary: "No code owner has approved the head commit.",
      requested: [parseLogin("ann")],
    });
    expect(history.requestCalls).toEqual([[parseLogin("ann")]]);
  });

  it("still waits for every other configured bot when a required review bot opens the pull request", async () => {
    const history = buildHistory(
      buildPullRequest({ authorLogin: "coderabbitai[bot]" }),
    );

    const result = await run({
      configurationText: `
bots:
  - coderabbitai[bot]
  - dependabot[bot]
trusted-bots:
  - renovate[bot]
groups:
  - priority: 1
    reviewers:
      - login: ann
      - login: bob
  - priority: 2
    reviewers:
      - login: dee
`,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(toResultWithoutLogFields(result)).toEqual({
      kind: "completed",
      conclusion: "pending",
      summary: "No code owner has approved the head commit.",
      requested: [],
    });
    expect(history.requestCalls).toEqual([]);
  });

  it("rejects a human login and a repeated bot login in trusted-bots", async () => {
    const history = buildHistory(buildPullRequest());
    const human = await run({
      configurationText: `
trusted-bots:
  - dee
groups:
  - priority: 1
    reviewers:
      - login: dee
`,
      pullRequest: history.pullRequest(),
      github: history.github,
    });
    const repeated = await run({
      configurationText: `
trusted-bots:
  - renovate[bot]
  - Renovate[bot]
groups:
  - priority: 1
    reviewers:
      - login: dee
`,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(toResultWithoutLogFields(human)).toEqual({
      kind: "error",
      message: "trusted-bots[0] must be a bot login.",
    });
    expect(toResultWithoutLogFields(repeated)).toEqual({
      kind: "error",
      message: "trusted-bots lists Renovate[bot] more than once.",
    });
  });

  it("logs that the pull request author is a trusted bot", async () => {
    const notes: string[] = [];
    const result = await run({
      configurationText: trustedConfiguration,
      pullRequest: buildPullRequest({ authorLogin: "renovate[bot]" }),
      github: {
        async createCommitStatus() {
          return undefined;
        },
        async requestReviewers() {
          throw new Error("A trusted-bot author must not request reviewers.");
        },
      },
    });

    reportRun(result, {
      fail() {
        throw new Error("A trusted-bot author must pass action-review.");
      },
      note(message: string) {
        notes.push(message);
      },
    });

    expect(notes).toEqual([
      "The pull request is ready for review.",
      "The pull request is not a fork.",
      "Head commit: abc123",
      "The pull request author is a trusted bot.",
      "The pull request author is a trusted bot.",
    ]);
  });
});

describe("README", () => {
  it("documents the trusted-bot list", () => {
    const readme = readFileSync("README.md", "utf8");

    expect(readme).toContain("trusted-bots");
    expect(readme).toContain("renovate[bot]");
    expect(readme).toContain("trusted bot");
    expect(readme).toContain(
      "When the pull request author is a trusted bot, the `action-review` commit status is `success` on every head commit of that pull request, including commits that another account pushes later.",
    );
    expect(readme).toContain("The action does not check who pushed a commit.");
    expect(readme).toContain(
      "Repositories that need approval of later commits must enforce it with branch protection or rulesets.",
    );
  });
});
