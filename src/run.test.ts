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

const configurationText = `
groups:
  - priority: 1
    reviewers:
      - login: ann
      - login: bob
      - login: cie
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
    readonly baseSha?: string;
    readonly fork?: boolean;
    readonly requestedReviewers?: readonly string[];
    readonly reviews?: readonly SubmittedReview[];
  } = {},
): PullRequest {
  return {
    number: input.number ?? 1,
    draft: input.draft ?? false,
    authorLogin: accountLogin(input.authorLogin ?? "zed"),
    headSha: parseCommitSha(input.headSha ?? "abc123"),
    baseSha: parseCommitSha(input.baseSha ?? "base123"),
    fork: input.fork ?? false,
    requestedReviewers: (input.requestedReviewers ?? []).map(accountLogin),
    reviews: input.reviews ?? [],
  };
}

function createHistory(initial: PullRequest) {
  let current = initial;
  const requestCalls: Login[][] = [];
  const statusCalls: Parameters<GitHub["createCommitStatus"]>[0][] = [];
  const github: GitHub = {
    async createCommitStatus(input) {
      statusCalls.push(input);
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
    statusCalls,
    pullRequest: () => current,
    setDraft(draft: boolean) {
      current = { ...current, draft };
    },
    setRequested(requestedReviewers: readonly string[]) {
      current = {
        ...current,
        requestedReviewers: requestedReviewers.map(accountLogin),
      };
    },
    addReview(review: SubmittedReview) {
      current = { ...current, reviews: [...current.reviews, review] };
    },
    setHead(headSha: string) {
      current = { ...current, headSha: parseCommitSha(headSha) };
    },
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

async function requestCurrentStage(history: ReturnType<typeof createHistory>) {
  return run({
    configurationText,
    pullRequest: history.pullRequest(),
    github: history.github,
  });
}

describe("staged reviewer requests", () => {
  it("requests the first group's reviewer when a pull request is ready", async () => {
    const history = createHistory(createPullRequest({ number: 1 }));

    const result = await requestCurrentStage(history);

    expect(toResultWithoutLogFields(result)).toEqual({
      kind: "completed",
      conclusion: "pending",
      summary: "No code owner has approved the head commit.",
      requested: [login("ann")],
    });
    expect(history.requestCalls).toEqual([[login("ann")]]);
  });

  it("requests a later group only after the requested reviewer approves", async () => {
    const history = createHistory(createPullRequest({ number: 2 }));

    await requestCurrentStage(history);
    expect(history.requestCalls).toEqual([[login("bob")]]);

    history.addReview({
      login: login("bob"),
      state: "APPROVED",
      submittedAt: "2026-12-01T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });
    const advanced = await requestCurrentStage(history);

    expect(advanced).toMatchObject({
      conclusion: "pending",
      requested: [login("eve")],
    });
    expect(history.requestCalls).toEqual([[login("bob")], [login("eve")]]);
  });

  it("keeps the action-review status pending until a code owner approves", async () => {
    const history = createHistory(createPullRequest({ number: 1 }));
    const failures: string[] = [];
    const report = {
      fail(message: string) {
        failures.push(message);
      },
      note() {
        return undefined;
      },
    };

    const waiting = await requestCurrentStage(history);
    reportRun(waiting, report);
    expect(waiting).toMatchObject({ conclusion: "pending" });
    expect(history.statusCalls.at(-1)).toEqual({
      sha: "abc123",
      state: "pending",
      description: "No code owner has approved the head commit.",
    });
    expect(failures).toEqual([]);

    history.addReview({
      login: login("ann"),
      state: "APPROVED",
      submittedAt: "2026-12-01T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });
    const ownersRequested = await requestCurrentStage(history);
    reportRun(ownersRequested, report);
    expect(ownersRequested).toMatchObject({ conclusion: "pending" });
    expect(failures).toEqual([]);

    history.addReview({
      login: login("dee"),
      state: "APPROVED",
      submittedAt: "2026-12-02T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });
    const approved = await requestCurrentStage(history);
    const afterApproval: string[] = [];
    reportRun(approved, {
      fail(message: string) {
        afterApproval.push(message);
      },
      note() {
        return undefined;
      },
    });

    expect(approved).toMatchObject({
      conclusion: "success",
      summary: "A code owner has approved the head commit.",
      requested: [],
    });
    expect(history.statusCalls.at(-1)).toEqual({
      sha: "abc123",
      state: "success",
      description: "A code owner has approved the head commit.",
    });
    expect(afterApproval).toEqual([]);
  });

  it("requests each reviewer once across ready, draft, and ready", async () => {
    const history = createHistory(createPullRequest({ number: 1 }));

    await requestCurrentStage(history);
    history.setDraft(true);
    await requestCurrentStage(history);
    history.setDraft(false);
    await requestCurrentStage(history);

    expect(history.requestCalls).toEqual([[login("ann")]]);
    expect(history.pullRequest().requestedReviewers).toEqual([login("ann")]);
  });

  it("does not request a reviewer when the pull request is still a draft", async () => {
    const history = createHistory(createPullRequest({ draft: true }));

    const result = await requestCurrentStage(history);

    expect(result).toMatchObject({ conclusion: "pending", requested: [] });
    expect(history.requestCalls).toEqual([]);
  });

  it("rotates the requested username by pull request number", async () => {
    const first = createHistory(createPullRequest({ number: 1 }));
    const second = createHistory(createPullRequest({ number: 2 }));
    const third = createHistory(createPullRequest({ number: 3 }));
    const fourth = createHistory(createPullRequest({ number: 4 }));

    await requestCurrentStage(first);
    await requestCurrentStage(second);
    await requestCurrentStage(third);
    await requestCurrentStage(fourth);

    expect(first.requestCalls).toEqual([[login("ann")]]);
    expect(second.requestCalls).toEqual([[login("bob")]]);
    expect(third.requestCalls).toEqual([[login("cie")]]);
    expect(fourth.requestCalls).toEqual([[login("ann")]]);
  });

  it("skips the pull request author", async () => {
    const history = createHistory(
      createPullRequest({ number: 1, authorLogin: "ann" }),
    );

    await requestCurrentStage(history);

    expect(history.requestCalls).toEqual([[login("bob")]]);
  });

  it("requests the lower priority group first when it is listed later", async () => {
    const history = createHistory(createPullRequest({ number: 1 }));
    const text = `
groups:
  - priority: 2
    reviewers:
      - login: dee
  - priority: 1
    reviewers:
      - login: ann
`;

    const first = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });
    history.addReview({
      login: login("ann"),
      state: "APPROVED",
      submittedAt: "2026-12-01T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });
    const second = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(first).toMatchObject({ requested: [login("ann")] });
    expect(second).toMatchObject({ requested: [login("dee")] });
  });

  it("keeps an approval when a later review is only a comment", async () => {
    const history = createHistory(createPullRequest({ number: 1 }));
    history.addReview({
      login: login("ann"),
      state: "APPROVED",
      submittedAt: "2026-12-01T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });
    history.addReview({
      login: login("ann"),
      state: "COMMENTED",
      submittedAt: "2026-12-02T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });

    const result = await requestCurrentStage(history);

    expect(result).toMatchObject({
      conclusion: "pending",
      requested: [login("dee")],
    });
    expect(history.requestCalls).toEqual([[login("dee")]]);
  });

  it("keeps the current stage when the latest review is not an approval", async () => {
    const history = createHistory(createPullRequest({ number: 1 }));
    await requestCurrentStage(history);
    history.setRequested([]);
    history.addReview({
      login: login("ann"),
      state: "APPROVED",
      submittedAt: "2026-12-01T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });
    history.addReview({
      login: login("ann"),
      state: "CHANGES_REQUESTED",
      submittedAt: "2026-12-02T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });

    await requestCurrentStage(history);

    expect(history.requestCalls).toEqual([[login("ann")], [login("ann")]]);
  });

  it("passes the check when a code owner approves before that stage is requested", async () => {
    const history = createHistory(createPullRequest({ number: 1 }));
    history.addReview({
      login: login("dee"),
      state: "APPROVED",
      submittedAt: "2026-12-01T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });

    const result = await requestCurrentStage(history);

    expect(result).toMatchObject({
      conclusion: "success",
      requested: [login("ann")],
    });
    expect(history.requestCalls).toEqual([[login("ann")]]);
  });

  it("does not treat a dismissed approval as finishing the stage", async () => {
    const history = createHistory(createPullRequest({ number: 1 }));
    history.addReview({
      login: login("ann"),
      state: "DISMISSED",
      submittedAt: "2026-12-01T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });

    await requestCurrentStage(history);

    expect(history.requestCalls).toEqual([[login("ann")]]);
  });

  it("passes the check when a code owner has approved and an earlier stage has no reviewer", async () => {
    const history = createHistory(createPullRequest({ authorLogin: "ann" }));
    history.addReview({
      login: login("dee"),
      state: "APPROVED",
      submittedAt: "2026-12-01T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });
    const text = `
groups:
  - priority: 1
    reviewers:
      - login: ann
  - priority: 2
    reviewers:
      - login: dee
`;

    const result = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(toResultWithoutLogFields(result)).toEqual({
      kind: "completed",
      conclusion: "success",
      summary: "A code owner has approved the head commit.",
      requested: [],
    });
    expect(history.requestCalls).toEqual([]);
  });

  it("passes immediately when the author is the only configured username and bots is empty", async () => {
    const history = createHistory(createPullRequest({ authorLogin: "ann" }));
    const text = `
groups:
  - priority: 1
    reviewers:
      - login: ann
`;

    const result = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(toResultWithoutLogFields(result)).toEqual({
      kind: "completed",
      conclusion: "success",
      summary: "The pull request author is the only configured username.",
      requested: [],
    });
    expect(history.requestCalls).toEqual([]);
  });

  it("rejects a team slug, an approve field, and a repeated priority", async () => {
    const history = createHistory(createPullRequest());
    const calls: string[] = [];
    const github: GitHub = {
      async createCommitStatus() {
        return undefined;
      },
      async requestReviewers() {
        calls.push("request");
      },
    };

    const team = await run({
      configurationText: `
groups:
  - priority: 1
    reviewers:
      - login: acme/eng
`,
      pullRequest: history.pullRequest(),
      github,
    });
    const approve = await run({
      configurationText: `
groups:
  - priority: 1
    reviewers:
      - login: sam
        approve: true
`,
      pullRequest: history.pullRequest(),
      github,
    });
    const repeated = await run({
      configurationText: `
groups:
  - priority: 1
    reviewers:
      - login: ann
  - priority: 1
    reviewers:
      - login: dee
`,
      pullRequest: history.pullRequest(),
      github,
    });

    expect(toResultWithoutLogFields(team)).toEqual({
      kind: "error",
      message:
        "groups[0].reviewers[0].login must be a GitHub username, not a team.",
    });
    expect(toResultWithoutLogFields(approve)).toEqual({
      kind: "error",
      message: "groups[0].reviewers[0] has unknown field approve.",
    });
    expect(toResultWithoutLogFields(repeated)).toEqual({
      kind: "error",
      message: "priority 1 is used by more than one group.",
    });
    expect(calls).toEqual([]);
  });

  it("treats the only group as the code owners", async () => {
    const history = createHistory(createPullRequest({ number: 1 }));
    const text = `
groups:
  - priority: 1
    reviewers:
      - login: dee
`;

    const waiting = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });
    history.addReview({
      login: login("dee"),
      state: "APPROVED",
      submittedAt: "2026-12-01T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });
    const approved = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(waiting).toMatchObject({
      conclusion: "pending",
      requested: [login("dee")],
    });
    expect(approved).toMatchObject({
      conclusion: "success",
      summary: "A code owner has approved the head commit.",
      requested: [],
    });
    expect(history.requestCalls).toEqual([[login("dee")]]);
  });

  it("does not pass an approval submitted on an earlier commit", async () => {
    const history = createHistory(createPullRequest());
    const text = `
groups:
  - priority: 1
    reviewers:
      - login: dee
`;
    history.addReview({
      login: login("dee"),
      state: "APPROVED",
      submittedAt: "2026-12-01T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });

    const approved = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });
    history.setHead("def456");
    const pushed = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(approved).toMatchObject({
      conclusion: "success",
      summary: "A code owner has approved the head commit.",
    });
    expect(pushed).toMatchObject({
      kind: "completed",
      conclusion: "pending",
      summary: "No code owner has approved the head commit.",
      requested: [login("dee")],
    });
  });

  it("does not keep a head approval when a later approval targets an earlier commit", async () => {
    const history = createHistory(createPullRequest({ headSha: "def456" }));
    const text = `
groups:
  - priority: 1
    reviewers:
      - login: dee
`;
    history.addReview({
      login: login("dee"),
      state: "APPROVED",
      submittedAt: "2026-12-01T00:00:00Z",
      commitId: parseCommitSha("def456"),
    });
    history.addReview({
      login: login("dee"),
      state: "APPROVED",
      submittedAt: "2026-12-02T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });

    const result = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(result).toMatchObject({
      conclusion: "pending",
      summary: "No code owner has approved the head commit.",
    });
  });

  it("clears a head approval when that code owner requests changes", async () => {
    const history = createHistory(createPullRequest());
    const text = `
groups:
  - priority: 1
    reviewers:
      - login: dee
`;
    history.addReview({
      login: login("dee"),
      state: "APPROVED",
      submittedAt: "2026-12-01T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });
    history.addReview({
      login: login("dee"),
      state: "CHANGES_REQUESTED",
      submittedAt: "2026-12-02T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });

    const result = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(result).toMatchObject({
      conclusion: "pending",
      summary: "No code owner has approved the head commit.",
    });
  });

  it("stays pending when a required bot has no APPROVED review on the head commit", async () => {
    const text = `
bots:
  - coderabbitai[bot]
groups:
  - priority: 1
    reviewers:
      - login: dee
`;
    const cases: readonly SubmittedReview[][] = [
      [],
      [
        {
          login: accountLogin("coderabbitai[bot]"),
          state: "COMMENTED",
          submittedAt: "2026-12-02T00:00:00Z",
          commitId: parseCommitSha("abc123"),
        },
      ],
      [
        {
          login: accountLogin("coderabbitai[bot]"),
          state: "APPROVED",
          submittedAt: "2026-12-02T00:00:00Z",
          commitId: parseCommitSha("old123"),
        },
      ],
    ];

    const results = await Promise.all(
      cases.map((reviews) => {
        const history = createHistory(createPullRequest({ reviews }));
        history.addReview({
          login: login("dee"),
          state: "APPROVED",
          submittedAt: "2026-12-01T00:00:00Z",
          commitId: parseCommitSha("abc123"),
        });
        return run({
          configurationText: text,
          pullRequest: history.pullRequest(),
          github: history.github,
        });
      }),
    );

    expect(results.map(toResultWithoutLogFields)).toEqual([
      {
        kind: "completed",
        conclusion: "pending",
        summary: "coderabbitai[bot] has not approved the head commit.",
        requested: [],
      },
      {
        kind: "completed",
        conclusion: "pending",
        summary: "coderabbitai[bot] has not approved the head commit.",
        requested: [],
      },
      {
        kind: "completed",
        conclusion: "pending",
        summary: "coderabbitai[bot] has not approved the head commit.",
        requested: [],
      },
    ]);
  });

  it("passes when the code owner and every required bot approved the head commit", async () => {
    const history = createHistory(createPullRequest());
    const text = `
bots:
  - coderabbitai[bot]
  - dependabot[bot]
groups:
  - priority: 1
    reviewers:
      - login: dee
`;
    history.addReview({
      login: login("dee"),
      state: "APPROVED",
      submittedAt: "2026-12-01T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });
    history.addReview({
      login: accountLogin("coderabbitai[bot]"),
      state: "APPROVED",
      submittedAt: "2026-12-02T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });

    const oneMissing = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });
    history.addReview({
      login: accountLogin("dependabot[bot]"),
      state: "APPROVED",
      submittedAt: "2026-12-03T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });
    const approved = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(oneMissing).toMatchObject({
      conclusion: "pending",
      summary: "dependabot[bot] has not approved the head commit.",
    });
    expect(approved).toMatchObject({
      conclusion: "success",
      summary:
        "A code owner and the required bots have approved the head commit.",
    });
  });

  it("passes from the next lower-priority group when the author is the only code owner", async () => {
    const history = createHistory(createPullRequest({ authorLogin: "dee" }));
    const text = `
groups:
  - priority: 1
    reviewers:
      - login: ann
  - priority: 2
    reviewers:
      - login: cie
  - priority: 3
    reviewers:
      - login: dee
`;
    history.addReview({
      login: login("ann"),
      state: "APPROVED",
      submittedAt: "2026-12-01T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });
    const lower = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });
    history.addReview({
      login: login("cie"),
      state: "APPROVED",
      submittedAt: "2026-12-02T00:00:00Z",
      commitId: parseCommitSha("old123"),
    });
    const stale = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });
    history.addReview({
      login: login("cie"),
      state: "APPROVED",
      submittedAt: "2026-12-03T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });
    const approved = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(lower).toMatchObject({
      kind: "completed",
      conclusion: "pending",
      summary:
        "The next lower-priority group has not approved the head commit.",
    });
    expect(stale).toMatchObject({
      kind: "completed",
      conclusion: "pending",
      summary:
        "The next lower-priority group has not approved the head commit.",
    });
    expect(approved).toMatchObject({
      kind: "completed",
      conclusion: "success",
      summary: "The next lower-priority group has approved the head commit.",
      requested: [],
    });
  });

  it("does not fall back when the top group has a member other than the author", async () => {
    const history = createHistory(createPullRequest({ authorLogin: "dee" }));
    const text = `
groups:
  - priority: 1
    reviewers:
      - login: ann
  - priority: 2
    reviewers:
      - login: dee
      - login: eve
`;
    history.addReview({
      login: login("ann"),
      state: "APPROVED",
      submittedAt: "2026-12-01T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });
    const lower = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });
    history.addReview({
      login: login("eve"),
      state: "APPROVED",
      submittedAt: "2026-12-02T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });
    const approved = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(lower).toMatchObject({
      conclusion: "pending",
      summary: "No code owner has approved the head commit.",
    });
    expect(approved).toMatchObject({
      conclusion: "success",
      summary: "A code owner has approved the head commit.",
    });
  });

  it("uses the same head rule for a Renovate author and a required bot", async () => {
    const history = createHistory(
      createPullRequest({ authorLogin: "renovate[bot]" }),
    );
    const text = `
bots:
  - coderabbitai[bot]
groups:
  - priority: 1
    reviewers:
      - login: dee
`;
    history.addReview({
      login: login("dee"),
      state: "APPROVED",
      submittedAt: "2026-12-01T00:00:00Z",
      commitId: parseCommitSha("old123"),
    });
    history.addReview({
      login: accountLogin("coderabbitai[bot]"),
      state: "APPROVED",
      submittedAt: "2026-12-02T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });
    const stale = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });
    history.addReview({
      login: login("dee"),
      state: "APPROVED",
      submittedAt: "2026-12-03T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });
    const approved = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(stale).toMatchObject({
      conclusion: "pending",
      summary: "No code owner has approved the head commit.",
    });
    expect(approved).toMatchObject({
      conclusion: "success",
      summary:
        "A code owner and the required bots have approved the head commit.",
    });
  });

  it("treats an AI agent author as the pull request author", async () => {
    const history = createHistory(
      createPullRequest({ authorLogin: "Corb3nik" }),
    );
    const text = `
bots:
  - coderabbitai[bot]
groups:
  - priority: 1
    reviewers:
      - login: ann
  - priority: 2
    reviewers:
      - login: Corb3nik
`;
    history.addReview({
      login: login("Corb3nik"),
      state: "APPROVED",
      submittedAt: "2026-12-01T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });
    history.addReview({
      login: accountLogin("coderabbitai[bot]"),
      state: "APPROVED",
      submittedAt: "2026-12-02T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });
    const own = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });
    history.addReview({
      login: login("ann"),
      state: "APPROVED",
      submittedAt: "2026-12-03T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });
    const approved = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(own).toMatchObject({
      kind: "completed",
      conclusion: "pending",
      summary:
        "The next lower-priority group has not approved the head commit.",
    });
    expect(approved).toMatchObject({
      kind: "completed",
      conclusion: "success",
      summary:
        "The next lower-priority group and the required bots have approved the head commit.",
    });
  });

  it("rejects a human login and a repeated bot login in bots", async () => {
    const history = createHistory(createPullRequest());
    const human = await run({
      configurationText: `
bots:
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
bots:
  - coderabbitai[bot]
  - CodeRabbitAI[bot]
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
      message: "bots[0] must be a bot login.",
    });
    expect(toResultWithoutLogFields(repeated)).toEqual({
      kind: "error",
      message: "bots lists CodeRabbitAI[bot] more than once.",
    });
  });

  it("rejects a bot login listed in a group", async () => {
    const history = createHistory(createPullRequest());

    const result = await run({
      configurationText: `
groups:
  - priority: 1
    reviewers:
      - login: renovate[bot]
`,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(toResultWithoutLogFields(result)).toEqual({
      kind: "error",
      message:
        "groups[0].reviewers[0].login must be a GitHub username, not a team.",
    });
    expect(history.requestCalls).toEqual([]);
  });

  it("follows the same approval rule when the author is Renovate", async () => {
    const history = createHistory(
      createPullRequest({ authorLogin: "renovate[bot]" }),
    );

    const waiting = await requestCurrentStage(history);
    history.addReview({
      login: login("dee"),
      state: "APPROVED",
      submittedAt: "2026-12-02T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });
    const approved = await requestCurrentStage(history);

    expect(waiting).toMatchObject({
      conclusion: "pending",
      summary: "No code owner has approved the head commit.",
      requested: [login("ann")],
    });
    expect(approved).toMatchObject({
      conclusion: "success",
      summary: "A code owner has approved the head commit.",
      requested: [],
    });
  });

  it("skips reviewer requests on a fork pull request and stays pending without approval", async () => {
    const history = createHistory(createPullRequest({ number: 1, fork: true }));

    const result = await requestCurrentStage(history);

    expect(toResultWithoutLogFields(result)).toEqual({
      kind: "completed",
      conclusion: "pending",
      summary: "No code owner has approved the head commit.",
      requested: [],
    });
    expect(history.requestCalls).toEqual([]);
  });

  it("passes a fork pull request when a code owner has approved the head commit", async () => {
    const history = createHistory(createPullRequest({ number: 1, fork: true }));
    history.addReview({
      login: login("dee"),
      state: "APPROVED",
      submittedAt: "2026-12-01T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });

    const result = await requestCurrentStage(history);

    expect(toResultWithoutLogFields(result)).toEqual({
      kind: "completed",
      conclusion: "success",
      summary: "A code owner has approved the head commit.",
      requested: [],
    });
    expect(history.requestCalls).toEqual([]);
  });

  it("still requires a human and every bot when someone else opens the pull request", async () => {
    const history = createHistory(createPullRequest());
    const text = `
bots:
  - coderabbitai[bot]
groups:
  - priority: 1
    reviewers:
      - login: dee
`;
    history.addReview({
      login: accountLogin("coderabbitai[bot]"),
      state: "APPROVED",
      submittedAt: "2026-12-01T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });

    const botOnly = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });
    history.addReview({
      login: login("dee"),
      state: "APPROVED",
      submittedAt: "2026-12-02T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });
    const both = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(botOnly).toMatchObject({
      conclusion: "pending",
      summary: "No code owner has approved the head commit.",
    });
    expect(both).toMatchObject({
      conclusion: "success",
      summary:
        "A code owner and the required bots have approved the head commit.",
    });
  });

  it("requires every configured bot when the author is the only configured username", async () => {
    const history = createHistory(
      createPullRequest({ authorLogin: "Corb3nik" }),
    );
    const text = `
bots:
  - coderabbitai[bot]
groups:
  - priority: 1
    reviewers:
      - login: Corb3nik
`;
    const waiting = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });
    history.addReview({
      login: accountLogin("coderabbitai[bot]"),
      state: "APPROVED",
      submittedAt: "2026-12-01T00:00:00Z",
      commitId: parseCommitSha("old123"),
    });
    const stale = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });
    history.addReview({
      login: accountLogin("coderabbitai[bot]"),
      state: "APPROVED",
      submittedAt: "2026-12-02T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });
    const approved = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(toResultWithoutLogFields(waiting)).toEqual({
      kind: "completed",
      conclusion: "pending",
      summary: "coderabbitai[bot] has not approved the head commit.",
      requested: [],
    });
    expect(toResultWithoutLogFields(stale)).toEqual({
      kind: "completed",
      conclusion: "pending",
      summary: "coderabbitai[bot] has not approved the head commit.",
      requested: [],
    });
    expect(toResultWithoutLogFields(approved)).toEqual({
      kind: "completed",
      conclusion: "success",
      summary: "The required bots have approved the head commit.",
      requested: [],
    });
    expect(history.requestCalls).toEqual([]);
  });

  it("still requires a lower-group human when the author is the only code owner", async () => {
    const history = createHistory(createPullRequest({ authorLogin: "dee" }));
    const text = `
bots:
  - coderabbitai[bot]
groups:
  - priority: 1
    reviewers:
      - login: ann
  - priority: 2
    reviewers:
      - login: dee
`;
    history.addReview({
      login: accountLogin("coderabbitai[bot]"),
      state: "APPROVED",
      submittedAt: "2026-12-01T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });
    const botOnly = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });
    history.addReview({
      login: login("ann"),
      state: "APPROVED",
      submittedAt: "2026-12-02T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });
    const approved = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(botOnly).toMatchObject({
      conclusion: "pending",
      summary:
        "The next lower-priority group has not approved the head commit.",
    });
    expect(approved).toMatchObject({
      conclusion: "success",
      summary:
        "The next lower-priority group and the required bots have approved the head commit.",
    });
  });

  it("rejects a mode field in the configuration", async () => {
    const history = createHistory(createPullRequest());

    const result = await run({
      configurationText: `
mode: human-or-bot
groups:
  - priority: 1
    reviewers:
      - login: dee
`,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(toResultWithoutLogFields(result)).toEqual({
      kind: "error",
      message: "The configuration has unknown field mode.",
    });
    expect(history.requestCalls).toEqual([]);
  });

  it("requires every configured bot when groups is empty, regardless of author", async () => {
    const text = `
bots:
  - coderabbitai[bot]
groups: []
`;
    const humanHistory = createHistory(
      createPullRequest({ authorLogin: "zed" }),
    );
    const botHistory = createHistory(
      createPullRequest({ authorLogin: "renovate[bot]" }),
    );

    const humanWaiting = await run({
      configurationText: text,
      pullRequest: humanHistory.pullRequest(),
      github: humanHistory.github,
    });
    const botAuthorWaiting = await run({
      configurationText: text,
      pullRequest: botHistory.pullRequest(),
      github: botHistory.github,
    });
    humanHistory.addReview({
      login: accountLogin("coderabbitai[bot]"),
      state: "APPROVED",
      submittedAt: "2026-12-01T00:00:00Z",
      commitId: parseCommitSha("old123"),
    });
    const stale = await run({
      configurationText: text,
      pullRequest: humanHistory.pullRequest(),
      github: humanHistory.github,
    });
    humanHistory.addReview({
      login: accountLogin("coderabbitai[bot]"),
      state: "APPROVED",
      submittedAt: "2026-12-02T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });
    botHistory.addReview({
      login: accountLogin("coderabbitai[bot]"),
      state: "APPROVED",
      submittedAt: "2026-12-02T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });
    const humanApproved = await run({
      configurationText: text,
      pullRequest: humanHistory.pullRequest(),
      github: humanHistory.github,
    });
    const botAuthorApproved = await run({
      configurationText: text,
      pullRequest: botHistory.pullRequest(),
      github: botHistory.github,
    });

    expect(toResultWithoutLogFields(humanWaiting)).toEqual({
      kind: "completed",
      conclusion: "pending",
      summary: "coderabbitai[bot] has not approved the head commit.",
      requested: [],
    });
    expect(toResultWithoutLogFields(botAuthorWaiting)).toEqual({
      kind: "completed",
      conclusion: "pending",
      summary: "coderabbitai[bot] has not approved the head commit.",
      requested: [],
    });
    expect(toResultWithoutLogFields(stale)).toEqual({
      kind: "completed",
      conclusion: "pending",
      summary: "coderabbitai[bot] has not approved the head commit.",
      requested: [],
    });
    expect(toResultWithoutLogFields(humanApproved)).toEqual({
      kind: "completed",
      conclusion: "success",
      summary: "The required bots have approved the head commit.",
      requested: [],
    });
    expect(toResultWithoutLogFields(botAuthorApproved)).toEqual({
      kind: "completed",
      conclusion: "success",
      summary: "The required bots have approved the head commit.",
      requested: [],
    });
    expect(humanHistory.requestCalls).toEqual([]);
    expect(botHistory.requestCalls).toEqual([]);
  });

  it("posts a pending status before a reviewer request that fails", async () => {
    const history = createHistory(createPullRequest({ number: 1 }));
    const github: GitHub = {
      createCommitStatus: (input) => history.github.createCommitStatus(input),
      async requestReviewers() {
        throw new Error(
          "GitHub responded 503 for POST repos/acme/widgets/pulls/1/requested_reviewers.",
        );
      },
    };

    const result = await run({
      configurationText,
      pullRequest: history.pullRequest(),
      github,
    });

    expect(toResultWithoutLogFields(result)).toEqual({
      kind: "error",
      message:
        "GitHub responded 503 for POST repos/acme/widgets/pulls/1/requested_reviewers.",
    });
    expect(history.statusCalls).toEqual([
      {
        sha: parseCommitSha("abc123"),
        state: "pending",
        description: "The action has not finished evaluating the head commit.",
      },
    ]);
  });

  it("posts a pending status when the configuration is invalid", async () => {
    const history = createHistory(createPullRequest());

    const result = await run({
      configurationText: "mode: human-or-bot\n",
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(toResultWithoutLogFields(result)).toMatchObject({ kind: "error" });
    expect(history.statusCalls).toEqual([
      {
        sha: parseCommitSha("abc123"),
        state: "pending",
        description: "The action has not finished evaluating the head commit.",
      },
    ]);
  });

  it("requests no human reviewer until every configured bot approves the head commit", async () => {
    const history = createHistory(createPullRequest({ number: 1 }));
    const text = `
bots:
  - coderabbitai[bot]
  - dependabot[bot]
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

    const waiting = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });
    history.addReview({
      login: accountLogin("coderabbitai[bot]"),
      state: "APPROVED",
      submittedAt: "2026-12-01T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });
    const oneBot = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(toResultWithoutLogFields(waiting)).toEqual({
      kind: "completed",
      conclusion: "pending",
      summary: "No code owner has approved the head commit.",
      requested: [],
    });
    expect(toResultWithoutLogFields(oneBot)).toEqual({
      kind: "completed",
      conclusion: "pending",
      summary: "No code owner has approved the head commit.",
      requested: [],
    });
    expect(history.requestCalls).toEqual([]);
  });

  it("requests the lowest-priority human stage after every configured bot approves", async () => {
    const history = createHistory(createPullRequest({ number: 1 }));
    const text = `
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
    history.addReview({
      login: accountLogin("coderabbitai[bot]"),
      state: "APPROVED",
      submittedAt: "2026-12-01T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });

    const first = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });
    history.addReview({
      login: login("ann"),
      state: "APPROVED",
      submittedAt: "2026-12-02T00:00:00Z",
      commitId: parseCommitSha("abc123"),
    });
    const second = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(first).toMatchObject({
      conclusion: "pending",
      requested: [login("ann")],
    });
    expect(second).toMatchObject({
      conclusion: "pending",
      requested: [login("dee")],
    });
    expect(history.requestCalls).toEqual([[login("ann")], [login("dee")]]);
  });

  it("does not treat a bot approval on an earlier commit as finishing stage 0", async () => {
    const history = createHistory(createPullRequest({ number: 1 }));
    const text = `
bots:
  - coderabbitai[bot]
groups:
  - priority: 1
    reviewers:
      - login: ann
`;
    history.addReview({
      login: accountLogin("coderabbitai[bot]"),
      state: "APPROVED",
      submittedAt: "2026-12-01T00:00:00Z",
      commitId: parseCommitSha("old123"),
    });

    const result = await run({
      configurationText: text,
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

  it("requests the lowest-priority human reviewer when bots is an empty list", async () => {
    const history = createHistory(createPullRequest({ number: 1 }));
    const text = `
bots: []
groups:
  - priority: 1
    reviewers:
      - login: ann
      - login: bob
`;

    const result = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(result).toMatchObject({
      conclusion: "pending",
      requested: [login("ann")],
    });
    expect(history.requestCalls).toEqual([[login("ann")]]);
  });

  it("replaces the opening pending status with the evaluated status", async () => {
    const history = createHistory(createPullRequest({ number: 1 }));

    await requestCurrentStage(history);

    expect(history.statusCalls).toEqual([
      {
        sha: parseCommitSha("abc123"),
        state: "pending",
        description: "The action has not finished evaluating the head commit.",
      },
      {
        sha: parseCommitSha("abc123"),
        state: "pending",
        description: "No code owner has approved the head commit.",
      },
    ]);
  });
});
