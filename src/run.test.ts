import { describe, expect, it } from "vitest";

import {
  type AccountLogin,
  type GitHub,
  type Login,
  type PullRequest,
  type SubmittedReview,
  isAccountLogin,
  isLogin,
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
    headSha: input.headSha ?? "abc123",
    baseSha: input.baseSha ?? "base123",
    fork: input.fork ?? false,
    requestedReviewers: (input.requestedReviewers ?? []).map(accountLogin),
    reviews: input.reviews ?? [],
  };
}

function createHistory(initial: PullRequest) {
  let current = initial;
  const requestCalls: Login[][] = [];
  const github: GitHub = {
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
      current = { ...current, headSha };
    },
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

    expect(result).toEqual({
      kind: "completed",
      conclusion: "failure",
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
      commitId: "abc123",
    });
    const advanced = await requestCurrentStage(history);

    expect(advanced).toMatchObject({
      conclusion: "failure",
      requested: [login("eve")],
    });
    expect(history.requestCalls).toEqual([[login("bob")], [login("eve")]]);
  });

  it("fails the action-review check until a code owner approves", async () => {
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
    expect(failures).toEqual(["No code owner has approved the head commit."]);

    history.addReview({
      login: login("ann"),
      state: "APPROVED",
      submittedAt: "2026-12-01T00:00:00Z",
      commitId: "abc123",
    });
    const ownersRequested = await requestCurrentStage(history);
    reportRun(ownersRequested, report);
    expect(ownersRequested).toMatchObject({ conclusion: "failure" });
    expect(failures).toEqual([
      "No code owner has approved the head commit.",
      "No code owner has approved the head commit.",
    ]);

    history.addReview({
      login: login("dee"),
      state: "APPROVED",
      submittedAt: "2026-12-02T00:00:00Z",
      commitId: "abc123",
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

    expect(result).toMatchObject({ conclusion: "failure", requested: [] });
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
      commitId: "abc123",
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
      commitId: "abc123",
    });
    history.addReview({
      login: login("ann"),
      state: "COMMENTED",
      submittedAt: "2026-12-02T00:00:00Z",
      commitId: "abc123",
    });

    const result = await requestCurrentStage(history);

    expect(result).toMatchObject({
      conclusion: "failure",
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
      commitId: "abc123",
    });
    history.addReview({
      login: login("ann"),
      state: "CHANGES_REQUESTED",
      submittedAt: "2026-12-02T00:00:00Z",
      commitId: "abc123",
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
      commitId: "abc123",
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
      commitId: "abc123",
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
      commitId: "abc123",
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

    expect(result).toEqual({
      kind: "completed",
      conclusion: "success",
      summary: "A code owner has approved the head commit.",
      requested: [],
    });
    expect(history.requestCalls).toEqual([]);
  });

  it("fails the named check when the only reviewer is the author", async () => {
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

    expect(result).toEqual({
      kind: "error",
      message: "Stage 1 has no reviewer who is not the pull request author.",
    });
    expect(history.requestCalls).toEqual([]);
  });

  it("rejects a team slug, an approve field, and a repeated priority", async () => {
    const history = createHistory(createPullRequest());
    const calls: string[] = [];
    const github: GitHub = {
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

    expect(team).toEqual({
      kind: "error",
      message:
        "groups[0].reviewers[0].login must be a GitHub username, not a team.",
    });
    expect(approve).toEqual({
      kind: "error",
      message: "groups[0].reviewers[0] has unknown field approve.",
    });
    expect(repeated).toEqual({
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
      commitId: "abc123",
    });
    const approved = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(waiting).toMatchObject({
      conclusion: "failure",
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
      commitId: "abc123",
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
      conclusion: "failure",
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
      commitId: "def456",
    });
    history.addReview({
      login: login("dee"),
      state: "APPROVED",
      submittedAt: "2026-12-02T00:00:00Z",
      commitId: "abc123",
    });

    const result = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(result).toMatchObject({
      conclusion: "failure",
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
      commitId: "abc123",
    });
    history.addReview({
      login: login("dee"),
      state: "CHANGES_REQUESTED",
      submittedAt: "2026-12-02T00:00:00Z",
      commitId: "abc123",
    });

    const result = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(result).toMatchObject({
      conclusion: "failure",
      summary: "No code owner has approved the head commit.",
    });
  });

  it("fails when a required bot has no APPROVED review on the head commit", async () => {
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
          commitId: "abc123",
        },
      ],
      [
        {
          login: accountLogin("coderabbitai[bot]"),
          state: "APPROVED",
          submittedAt: "2026-12-02T00:00:00Z",
          commitId: "old123",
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
          commitId: "abc123",
        });
        return run({
          configurationText: text,
          pullRequest: history.pullRequest(),
          github: history.github,
        });
      }),
    );

    expect(results).toEqual([
      {
        kind: "completed",
        conclusion: "failure",
        summary: "coderabbitai[bot] has not approved the head commit.",
        requested: [],
      },
      {
        kind: "completed",
        conclusion: "failure",
        summary: "coderabbitai[bot] has not approved the head commit.",
        requested: [],
      },
      {
        kind: "completed",
        conclusion: "failure",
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
      commitId: "abc123",
    });
    history.addReview({
      login: accountLogin("coderabbitai[bot]"),
      state: "APPROVED",
      submittedAt: "2026-12-02T00:00:00Z",
      commitId: "abc123",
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
      commitId: "abc123",
    });
    const approved = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(oneMissing).toMatchObject({
      conclusion: "failure",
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
      commitId: "abc123",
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
      commitId: "old123",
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
      commitId: "abc123",
    });
    const approved = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(lower).toMatchObject({
      kind: "completed",
      conclusion: "failure",
      summary:
        "The next lower-priority group has not approved the head commit.",
    });
    expect(stale).toMatchObject({
      kind: "completed",
      conclusion: "failure",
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
      commitId: "abc123",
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
      commitId: "abc123",
    });
    const approved = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(lower).toMatchObject({
      conclusion: "failure",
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
      commitId: "old123",
    });
    history.addReview({
      login: accountLogin("coderabbitai[bot]"),
      state: "APPROVED",
      submittedAt: "2026-12-02T00:00:00Z",
      commitId: "abc123",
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
      commitId: "abc123",
    });
    const approved = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(stale).toMatchObject({
      conclusion: "failure",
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
      commitId: "abc123",
    });
    history.addReview({
      login: accountLogin("coderabbitai[bot]"),
      state: "APPROVED",
      submittedAt: "2026-12-02T00:00:00Z",
      commitId: "abc123",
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
      commitId: "abc123",
    });
    const approved = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(own).toMatchObject({
      kind: "completed",
      conclusion: "failure",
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

    expect(human).toEqual({
      kind: "error",
      message: "bots[0] must be a bot login.",
    });
    expect(repeated).toEqual({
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

    expect(result).toEqual({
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
      commitId: "abc123",
    });
    const approved = await requestCurrentStage(history);

    expect(waiting).toMatchObject({
      conclusion: "failure",
      summary: "No code owner has approved the head commit.",
      requested: [login("ann")],
    });
    expect(approved).toMatchObject({
      conclusion: "success",
      summary: "A code owner has approved the head commit.",
      requested: [],
    });
  });

  it("skips reviewer requests on a fork pull request and still fails without approval", async () => {
    const history = createHistory(createPullRequest({ number: 1, fork: true }));

    const result = await requestCurrentStage(history);

    expect(result).toEqual({
      kind: "completed",
      conclusion: "failure",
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
      commitId: "abc123",
    });

    const result = await requestCurrentStage(history);

    expect(result).toEqual({
      kind: "completed",
      conclusion: "success",
      summary: "A code owner has approved the head commit.",
      requested: [],
    });
    expect(history.requestCalls).toEqual([]);
  });

  it("keeps requiring a human and every bot when mode is omitted", async () => {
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
      commitId: "abc123",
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
      commitId: "abc123",
    });
    const both = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(botOnly).toMatchObject({
      conclusion: "failure",
      summary: "No code owner has approved the head commit.",
    });
    expect(both).toMatchObject({
      conclusion: "success",
      summary:
        "A code owner and the required bots have approved the head commit.",
    });
  });

  it("passes human-or-bot mode when a configured bot approved the head commit", async () => {
    const history = createHistory(createPullRequest());
    const text = `
mode: human-or-bot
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
      commitId: "abc123",
    });

    const result = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(result).toMatchObject({
      kind: "completed",
      conclusion: "success",
      summary: "coderabbitai[bot] has approved the head commit.",
    });
  });

  it("passes human-or-bot mode when an eligible human approved the head commit", async () => {
    const history = createHistory(createPullRequest());
    const text = `
mode: human-or-bot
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
      commitId: "abc123",
    });

    const result = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(result).toMatchObject({
      kind: "completed",
      conclusion: "success",
      summary: "A code owner has approved the head commit.",
    });
  });

  it("passes human-or-bot mode from a bot when the author is the only human reviewer", async () => {
    const history = createHistory(
      createPullRequest({ authorLogin: "Corb3nik" }),
    );
    const text = `
mode: human-or-bot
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
      commitId: "abc123",
    });
    const approved = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(waiting).toEqual({
      kind: "completed",
      conclusion: "failure",
      summary:
        "No configured human reviewer or bot has approved the head commit.",
      requested: [],
    });
    expect(approved).toEqual({
      kind: "completed",
      conclusion: "success",
      summary: "coderabbitai[bot] has approved the head commit.",
      requested: [],
    });
    expect(history.requestCalls).toEqual([]);
  });

  it("does not pass human-or-bot mode from a bot approval on an earlier commit", async () => {
    const history = createHistory(createPullRequest());
    const text = `
mode: human-or-bot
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
      commitId: "old123",
    });

    const result = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(result).toMatchObject({
      conclusion: "failure",
      summary:
        "No configured human reviewer or bot has approved the head commit.",
    });
  });

  it("rejects human-or-bot mode without a bot and an unknown mode", async () => {
    const history = createHistory(createPullRequest());
    const missingBot = await run({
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
    const unknown = await run({
      configurationText: `
mode: either
bots:
  - coderabbitai[bot]
groups:
  - priority: 1
    reviewers:
      - login: dee
`,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(missingBot).toEqual({
      kind: "error",
      message: "human-or-bot mode requires at least one bot login.",
    });
    expect(unknown).toEqual({
      kind: "error",
      message: "mode must be human-and-bot or human-or-bot.",
    });
    expect(history.requestCalls).toEqual([]);
  });

  it("passes human-or-bot mode when any one configured bot approved the head commit", async () => {
    const history = createHistory(createPullRequest());
    const text = `
mode: human-or-bot
bots:
  - coderabbitai[bot]
  - dependabot[bot]
groups:
  - priority: 1
    reviewers:
      - login: dee
`;
    history.addReview({
      login: accountLogin("dependabot[bot]"),
      state: "APPROVED",
      submittedAt: "2026-12-01T00:00:00Z",
      commitId: "abc123",
    });

    const result = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(result).toMatchObject({
      conclusion: "success",
      summary: "dependabot[bot] has approved the head commit.",
    });
  });

  it("keeps human-and-bot mode when that mode is set explicitly", async () => {
    const history = createHistory(createPullRequest());
    const text = `
mode: human-and-bot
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
      commitId: "abc123",
    });

    const humanOnly = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(humanOnly).toMatchObject({
      conclusion: "failure",
      summary: "coderabbitai[bot] has not approved the head commit.",
    });
  });

  it("requests the next group in human-or-bot mode when the first group is only the author", async () => {
    const history = createHistory(createPullRequest({ authorLogin: "ann" }));
    const text = `
mode: human-or-bot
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

    const result = await run({
      configurationText: text,
      pullRequest: history.pullRequest(),
      github: history.github,
    });

    expect(result).toMatchObject({
      conclusion: "failure",
      requested: [login("dee")],
    });
    expect(history.requestCalls).toEqual([[login("dee")]]);
  });
});
