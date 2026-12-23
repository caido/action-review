import { describe, expect, it } from "vitest";

import {
  buildFailureOutput,
  buildPullRequestChainLines,
  buildReviewChainLines,
} from "./chain.js";
import { parseConfig } from "./config.js";
import {
  type AccountLogin,
  type Config,
  type GitHub,
  type Login,
  type PullRequest,
  type SubmittedReview,
  isAccountLogin,
  isLogin,
} from "./domain.js";
import { reportRun, run } from "./run.js";

const configurationText = `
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
      - login: eve
`;

function parseTestConfig(text: string): Config {
  const parsed = parseConfig(text);
  if (parsed.kind === "error") throw new Error(parsed.message);
  return parsed.config;
}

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
    readonly number?: number;
    readonly draft?: boolean;
    readonly authorLogin?: string;
    readonly headSha?: string;
    readonly fork?: boolean;
    readonly requestedReviewers?: readonly string[];
    readonly reviews?: readonly SubmittedReview[];
  } = {},
): PullRequest {
  return {
    number: input.number ?? 1,
    draft: input.draft ?? false,
    authorLogin: parseAccountLogin(input.authorLogin ?? "zed"),
    headSha: input.headSha ?? "abc123",
    baseSha: "base123",
    fork: input.fork ?? false,
    requestedReviewers: (input.requestedReviewers ?? []).map(parseAccountLogin),
    reviews: input.reviews ?? [],
  };
}

function buildGitHub(): GitHub {
  return {
    async requestReviewers() {
      return undefined;
    },
  };
}

function buildReportCollector() {
  const notes: string[] = [];
  const failures: string[] = [];
  return {
    notes,
    failures,
    report: {
      fail(message: string) {
        failures.push(message);
      },
      note(message: string) {
        notes.push(message);
      },
    },
  };
}

describe("review chain logs", () => {
  it("logs the full review chain and names the missing code owner approval", async () => {
    const collected = buildReportCollector();
    const result = await run({
      configurationText,
      pullRequest: buildPullRequest(),
      github: buildGitHub(),
    });

    reportRun(result, collected.report);

    expect(collected.notes).toEqual([
      "The pull request is ready for review.",
      "The pull request is not a fork.",
      "Head commit: abc123",
      "Required bot coderabbitai[bot]: has not approved the head commit.",
      "Priority 1 reviewers: ann has not approved the head commit; bob has not approved the head commit. Selected reviewer: ann.",
      "Priority 2 reviewers: dee has not approved the head commit; eve has not approved the head commit. Selected reviewer: dee.",
      "Author fallback: none.",
      "No code owner has approved the head commit.",
      "Requested ann.",
    ]);
    expect(collected.failures).toEqual([
      [
        "The pull request is ready for review.",
        "The pull request is not a fork.",
        "Head commit: abc123",
        "Required bot coderabbitai[bot]: has not approved the head commit.",
        "Priority 1 reviewers: ann has not approved the head commit; bob has not approved the head commit. Selected reviewer: ann.",
        "Priority 2 reviewers: dee has not approved the head commit; eve has not approved the head commit. Selected reviewer: dee.",
        "Author fallback: none.",
        "Failing step: No code owner has approved the head commit. coderabbitai[bot] has not approved the head commit.",
      ].join("\n"),
    ]);
  });

  it("logs a passing chain without a failing step", async () => {
    const collected = buildReportCollector();
    const result = await run({
      configurationText,
      pullRequest: buildPullRequest({
        reviews: [
          {
            login: parseLogin("ann"),
            state: "APPROVED",
            submittedAt: "2026-12-01T00:00:00Z",
            commitId: "abc123",
          },
          {
            login: parseLogin("dee"),
            state: "APPROVED",
            submittedAt: "2026-12-02T00:00:00Z",
            commitId: "abc123",
          },
          {
            login: parseAccountLogin("coderabbitai[bot]"),
            state: "APPROVED",
            submittedAt: "2026-12-03T00:00:00Z",
            commitId: "abc123",
          },
        ],
      }),
      github: buildGitHub(),
    });

    reportRun(result, collected.report);

    expect(collected.notes).toEqual([
      "The pull request is ready for review.",
      "The pull request is not a fork.",
      "Head commit: abc123",
      "Required bot coderabbitai[bot]: approved the head commit.",
      "Priority 1 reviewers: ann approved the head commit; bob has not approved the head commit. Selected reviewer: ann.",
      "Priority 2 reviewers: dee approved the head commit; eve has not approved the head commit. Selected reviewer: dee.",
      "Author fallback: none.",
      "A code owner and the required bots have approved the head commit.",
    ]);
    expect(collected.failures).toEqual([]);
  });

  it("logs draft and fork state on the chain", async () => {
    const draft = buildReportCollector();
    reportRun(
      await run({
        configurationText,
        pullRequest: buildPullRequest({ draft: true }),
        github: buildGitHub(),
      }),
      draft.report,
    );
    const fork = buildReportCollector();
    reportRun(
      await run({
        configurationText,
        pullRequest: buildPullRequest({ fork: true }),
        github: buildGitHub(),
      }),
      fork.report,
    );

    expect(draft.notes[0]).toBe("The pull request is a draft.");
    expect(draft.notes).not.toContain("Requested ann.");
    expect(fork.notes[1]).toBe("The pull request is a fork.");
    expect(fork.notes).not.toContain("Requested ann.");
  });

  it("names a missing required bot as the failing step after a code owner approves", async () => {
    const collected = buildReportCollector();
    const result = await run({
      configurationText,
      pullRequest: buildPullRequest({
        reviews: [
          {
            login: parseLogin("ann"),
            state: "APPROVED",
            submittedAt: "2026-12-01T00:00:00Z",
            commitId: "abc123",
          },
          {
            login: parseLogin("dee"),
            state: "APPROVED",
            submittedAt: "2026-12-02T00:00:00Z",
            commitId: "abc123",
          },
        ],
      }),
      github: buildGitHub(),
    });

    reportRun(result, collected.report);

    expect(collected.notes).toContain(
      "Required bot coderabbitai[bot]: has not approved the head commit.",
    );
    expect(collected.failures[0]).toContain(
      "Failing step: coderabbitai[bot] has not approved the head commit.",
    );
    expect(collected.failures[0]).toContain("Head commit: abc123");
    expect(collected.failures[0]).toContain(
      "Priority 2 reviewers: dee approved the head commit; eve has not approved the head commit. Selected reviewer: dee.",
    );
  });

  it("logs a later group's head approval before that stage is requested", async () => {
    const collected = buildReportCollector();
    reportRun(
      await run({
        configurationText,
        pullRequest: buildPullRequest({
          reviews: [
            {
              login: parseLogin("dee"),
              state: "APPROVED",
              submittedAt: "2026-12-01T00:00:00Z",
              commitId: "abc123",
            },
          ],
        }),
        github: buildGitHub(),
      }),
      collected.report,
    );

    expect(collected.notes).toContain(
      "Priority 2 reviewers: dee approved the head commit; eve has not approved the head commit. Selected reviewer: dee.",
    );
    expect(collected.failures[0]).toContain(
      "Failing step: coderabbitai[bot] has not approved the head commit.",
    );
  });

  it("logs author fallback and names that group when it has not approved", async () => {
    const collected = buildReportCollector();
    const result = await run({
      configurationText: `
groups:
  - priority: 1
    reviewers:
      - login: ann
  - priority: 2
    reviewers:
      - login: dee
`,
      pullRequest: buildPullRequest({ authorLogin: "dee" }),
      github: buildGitHub(),
    });

    reportRun(result, collected.report);

    expect(collected.notes).toContain("Required bots: none.");
    expect(collected.notes).toContain(
      "Priority 2 reviewers: dee has not approved the head commit. Selected reviewer: none.",
    );
    expect(collected.notes).toContain(
      "Author fallback: priority 1 reviewers ann has not approved the head commit.",
    );
    expect(collected.failures[0]).toContain(
      "Failing step: The next lower-priority group has not approved the head commit.",
    );
  });

  it("includes the review chain when a stage has no eligible reviewer", async () => {
    const collected = buildReportCollector();
    const result = await run({
      configurationText: `
groups:
  - priority: 1
    reviewers:
      - login: ann
  - priority: 2
    reviewers:
      - login: dee
`,
      pullRequest: buildPullRequest({ authorLogin: "ann" }),
      github: buildGitHub(),
    });

    reportRun(result, collected.report);

    expect(result).toMatchObject({ kind: "error" });
    expect(collected.failures).toEqual([
      [
        "The pull request is ready for review.",
        "The pull request is not a fork.",
        "Head commit: abc123",
        "Required bots: none.",
        "Priority 1 reviewers: ann has not approved the head commit. Selected reviewer: none.",
        "Priority 2 reviewers: dee has not approved the head commit. Selected reviewer: dee.",
        "Author fallback: none.",
        "Failing step: Stage 1 has no reviewer who is not the pull request author.",
      ].join("\n"),
    ]);
  });

  it("logs the review chain when the author is the only configured username", async () => {
    const collected = buildReportCollector();
    const result = await run({
      configurationText: `
groups:
  - priority: 1
    reviewers:
      - login: ann
`,
      pullRequest: buildPullRequest({ authorLogin: "ann" }),
      github: buildGitHub(),
    });

    reportRun(result, collected.report);

    expect(result).toMatchObject({
      kind: "completed",
      conclusion: "success",
      summary: "The pull request author is the only configured username.",
    });
    expect(collected.notes).toEqual([
      "The pull request is ready for review.",
      "The pull request is not a fork.",
      "Head commit: abc123",
      "Required bots: none.",
      "Priority 1 reviewers: ann has not approved the head commit. Selected reviewer: none.",
      "Author fallback: none.",
      "The pull request author is the only configured username.",
    ]);
    expect(collected.failures).toEqual([]);
  });
});

describe("review chain lines", () => {
  it("builds the pull request draft, fork, and head commit lines", () => {
    expect(buildPullRequestChainLines(buildPullRequest())).toEqual([
      "The pull request is ready for review.",
      "The pull request is not a fork.",
      "Head commit: abc123",
    ]);
    expect(
      buildPullRequestChainLines(buildPullRequest({ draft: true, fork: true })),
    ).toEqual([
      "The pull request is a draft.",
      "The pull request is a fork.",
      "Head commit: abc123",
    ]);
  });

  it("stops the review chain after the trusted-bot status", () => {
    expect(
      buildReviewChainLines({
        config: parseTestConfig(`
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
      - login: eve
`),
        pullRequest: buildPullRequest({ authorLogin: "renovate[bot]" }),
      }),
    ).toEqual([
      "The pull request is ready for review.",
      "The pull request is not a fork.",
      "Head commit: abc123",
      "The pull request author is a trusted bot.",
    ]);
  });

  it("builds bot, group, and fallback lines for the full review chain", () => {
    expect(
      buildReviewChainLines({
        config: parseTestConfig(configurationText),
        pullRequest: buildPullRequest(),
      }),
    ).toEqual([
      "The pull request is ready for review.",
      "The pull request is not a fork.",
      "Head commit: abc123",
      "Required bot coderabbitai[bot]: has not approved the head commit.",
      "Priority 1 reviewers: ann has not approved the head commit; bob has not approved the head commit. Selected reviewer: ann.",
      "Priority 2 reviewers: dee has not approved the head commit; eve has not approved the head commit. Selected reviewer: dee.",
      "Author fallback: none.",
    ]);
  });

  it("appends the failing step to the review chain", () => {
    expect(
      buildFailureOutput({
        chain: ["Head commit: abc123"],
        failingStep: "No code owner has approved the head commit.",
      }),
    ).toBe(
      "Head commit: abc123\nFailing step: No code owner has approved the head commit.",
    );
  });
});
