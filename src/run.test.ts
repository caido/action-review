import { describe, expect, it } from "vitest";

import {
  type AccountLogin,
  type CheckPublication,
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
    readonly requestedReviewers?: readonly string[];
    readonly reviews?: readonly SubmittedReview[];
  } = {},
): PullRequest {
  return {
    number: input.number ?? 1,
    draft: input.draft ?? false,
    authorLogin: accountLogin(input.authorLogin ?? "zed"),
    headSha: "abc123",
    requestedReviewers: (input.requestedReviewers ?? []).map(accountLogin),
    reviews: input.reviews ?? [],
  };
}

function createHistory(initial: PullRequest) {
  let current = initial;
  const requestCalls: Login[][] = [];
  const checks: CheckPublication[] = [];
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
    async publishCheck(check) {
      checks.push(check);
    },
  };
  return {
    github,
    requestCalls,
    checks,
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
      summary: "No code owner has approved.",
      requested: [login("ann")],
    });
    expect(history.requestCalls).toEqual([[login("ann")]]);
    expect(history.checks).toEqual([
      {
        name: "action-review",
        headSha: "abc123",
        conclusion: "failure",
        title: "action-review",
        summary: "No code owner has approved.",
      },
    ]);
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
    expect(history.checks.at(-1)).toMatchObject({
      name: "action-review",
      conclusion: "failure",
    });
    expect(failures).toEqual(["No code owner has approved."]);

    history.addReview({
      login: login("ann"),
      state: "APPROVED",
      submittedAt: "2026-12-01T00:00:00Z",
      commitId: "abc123",
    });
    const ownersRequested = await requestCurrentStage(history);
    reportRun(ownersRequested, report);
    expect(history.checks.at(-1)?.conclusion).toBe("failure");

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
      summary: "A code owner has approved.",
      requested: [],
    });
    expect(history.checks.at(-1)).toMatchObject({
      name: "action-review",
      conclusion: "success",
      summary: "A code owner has approved.",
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
      summary: "A code owner has approved.",
      requested: [],
    });
    expect(history.requestCalls).toEqual([]);
    expect(history.checks.at(-1)).toMatchObject({
      name: "action-review",
      conclusion: "success",
      summary: "A code owner has approved.",
    });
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
    expect(history.checks.at(-1)).toMatchObject({
      name: "action-review",
      conclusion: "failure",
    });
  });

  it("rejects a team slug, an approve field, and a repeated priority", async () => {
    const history = createHistory(createPullRequest());
    const calls: string[] = [];
    const github: GitHub = {
      async requestReviewers() {
        calls.push("request");
      },
      async publishCheck() {
        calls.push("check");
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
      summary: "A code owner has approved.",
      requested: [],
    });
    expect(history.requestCalls).toEqual([[login("dee")]]);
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
    expect(history.checks).toEqual([]);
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
      commitId: "def456",
    });
    const approved = await requestCurrentStage(history);

    expect(waiting).toMatchObject({
      conclusion: "failure",
      summary: "No code owner has approved.",
      requested: [login("ann")],
    });
    expect(approved).toMatchObject({
      conclusion: "success",
      summary: "A code owner has approved.",
      requested: [],
    });
  });
});
