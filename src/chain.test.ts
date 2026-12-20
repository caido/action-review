import { describe, expect, it } from "vitest";

import {
  type AccountLogin,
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

function login(value: string): Login {
  if (!isLogin(value)) throw new Error(`Not a username: ${value}`);
  return value;
}

function accountLogin(value: string): AccountLogin {
  if (!isAccountLogin(value)) throw new Error(`Not a login: ${value}`);
  return value;
}

function createPullRequest(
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
    authorLogin: accountLogin(input.authorLogin ?? "zed"),
    headSha: input.headSha ?? "abc123",
    baseSha: "base123",
    fork: input.fork ?? false,
    requestedReviewers: (input.requestedReviewers ?? []).map(accountLogin),
    reviews: input.reviews ?? [],
  };
}

function createGitHub(): GitHub {
  return {
    async requestReviewers() {
      return undefined;
    },
  };
}

function collectReport() {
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
    const collected = collectReport();
    const result = await run({
      configurationText,
      pullRequest: createPullRequest(),
      github: createGitHub(),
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
    const collected = collectReport();
    const result = await run({
      configurationText,
      pullRequest: createPullRequest({
        reviews: [
          {
            login: login("ann"),
            state: "APPROVED",
            submittedAt: "2026-12-01T00:00:00Z",
            commitId: "abc123",
          },
          {
            login: login("dee"),
            state: "APPROVED",
            submittedAt: "2026-12-02T00:00:00Z",
            commitId: "abc123",
          },
          {
            login: accountLogin("coderabbitai[bot]"),
            state: "APPROVED",
            submittedAt: "2026-12-03T00:00:00Z",
            commitId: "abc123",
          },
        ],
      }),
      github: createGitHub(),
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
    const draft = collectReport();
    reportRun(
      await run({
        configurationText,
        pullRequest: createPullRequest({ draft: true }),
        github: createGitHub(),
      }),
      draft.report,
    );
    const fork = collectReport();
    reportRun(
      await run({
        configurationText,
        pullRequest: createPullRequest({ fork: true }),
        github: createGitHub(),
      }),
      fork.report,
    );

    expect(draft.notes[0]).toBe("The pull request is a draft.");
    expect(draft.notes).not.toContain("Requested ann.");
    expect(fork.notes[1]).toBe("The pull request is a fork.");
    expect(fork.notes).not.toContain("Requested ann.");
  });

  it("names a missing required bot as the failing step after a code owner approves", async () => {
    const collected = collectReport();
    const result = await run({
      configurationText,
      pullRequest: createPullRequest({
        reviews: [
          {
            login: login("ann"),
            state: "APPROVED",
            submittedAt: "2026-12-01T00:00:00Z",
            commitId: "abc123",
          },
          {
            login: login("dee"),
            state: "APPROVED",
            submittedAt: "2026-12-02T00:00:00Z",
            commitId: "abc123",
          },
        ],
      }),
      github: createGitHub(),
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
    const collected = collectReport();
    reportRun(
      await run({
        configurationText,
        pullRequest: createPullRequest({
          reviews: [
            {
              login: login("dee"),
              state: "APPROVED",
              submittedAt: "2026-12-01T00:00:00Z",
              commitId: "abc123",
            },
          ],
        }),
        github: createGitHub(),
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
    const collected = collectReport();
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
      pullRequest: createPullRequest({ authorLogin: "dee" }),
      github: createGitHub(),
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
    const collected = collectReport();
    const result = await run({
      configurationText: `
groups:
  - priority: 1
    reviewers:
      - login: ann
`,
      pullRequest: createPullRequest({ authorLogin: "ann" }),
      github: createGitHub(),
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
        "Author fallback: none.",
        "Failing step: Stage 1 has no reviewer who is not the pull request author.",
      ].join("\n"),
    ]);
  });
});
