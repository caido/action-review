import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { parse } from "yaml";

import { parseCommitSha } from "./domain.js";
import { createGitHub } from "./github.js";
import { DEFAULT_CONFIGURATION_PATH, main } from "./main.js";
import { isRecord } from "./record.js";
import { run } from "./run.js";

describe("action manifest", () => {
  it("reads .github/action-review.yml with the workflow token on node24", () => {
    const document: unknown = parse(readFileSync("action.yml", "utf8"));
    if (
      !isRecord(document) ||
      !isRecord(document.runs) ||
      !isRecord(document.inputs)
    ) {
      throw new Error("action.yml is missing runs or inputs.");
    }
    const configuration = document.inputs["configuration-path"];
    if (!isRecord(configuration)) {
      throw new Error("configuration-path is missing.");
    }

    expect(document.runs.using).toBe("node24");
    expect(document.runs.main).toBe("dist/index.js");
    expect(Object.keys(document.inputs)).toEqual(["configuration-path"]);
    expect(configuration.default).toBe(DEFAULT_CONFIGURATION_PATH);
    expect(configuration.default).toBe(".github/action-review.yml");
    expect(document.inputs).not.toHaveProperty("token");
    expect(document.inputs).not.toHaveProperty("repo-token");
  });
});

describe("README", () => {
  it("documents the configuration and the workflow permissions", () => {
    const readme = readFileSync("README.md", "utf8");

    expect(readme).toContain("bots:");
    expect(readme).toContain("stage 0");
    expect(readme).toContain(
      "the action requests no username until every bot in `bots`, other than the pull request author, has an `APPROVED` review on the head commit",
    );
    expect(readme).toContain("trusted-bots");
    expect(readme).toContain("coderabbitai[bot]");
    expect(readme).toContain("renovate[bot]");
    expect(readme).toContain("head commit");
    expect(readme).toContain("only configured username");
    expect(readme).toContain("groups: []");
    expect(readme).toContain("`groups` is a list. It may be empty.");
    expect(readme).not.toContain("human-or-bot");
    expect(readme).not.toContain("mode:");
    expect(readme).toContain("groups:");
    expect(readme).toContain("priority:");
    expect(readme).toContain("login:");
    expect(readme).not.toContain("approve:");
    expect(readme).toContain(".github/action-review.yml");
    expect(readme).toContain("configuration-path:");
    expect(readme).toContain("number of usernames in that group");
    expect(readme).toContain("- dismissed");
    expect(readme).toContain("GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}");
    expect(readme).toContain("contents: read");
    expect(readme).toContain("pull-requests: write");
    expect(readme).toContain("statuses: write");
    expect(readme).toContain("cancel-in-progress: true");
    expect(readme).toContain(
      "Require the `action-review` commit status in branch protection or a ruleset.",
    );
    expect(readme).toContain(
      "A repository that required the old workflow job must require this `action-review` commit status instead.",
    );
    expect(readme).toContain("Also require the workflow job.");
    expect(readme).toContain(
      "If an approval is dismissed and the next run on a same-repo pull request cannot write its opening `pending` `action-review` commit status, the earlier `success` remains on that head commit and the workflow job fails.",
    );
    expect(readme).toContain(
      "When the test merge commit has its own statuses, GitHub evaluates required checks on that test merge commit.",
    );
    expect(readme).toContain(
      "The action posts the `action-review` commit status only on the head commit.",
    );
    expect(readme).toContain(
      "Two pull requests with the same head commit share that `action-review` commit status.",
    );
    expect(readme).toContain(
      "A private repository can enable Send write tokens to workflows from pull requests.",
    );
    expect(readme).toContain(
      "A failed status write on a fork pull request does not fail the workflow job.",
    );
    expect(readme).toContain(
      "Merging a fork pull request that cannot post the `action-review` commit status needs a bypass.",
    );
    expect(readme).not.toContain("checks: write");
    expect(readme).toContain("base branch");
    expect(readme).toContain("uses: caido/action-review@main");
    expect(readme).not.toContain("repo-token");
    expect(readme).not.toContain("pull_request_target");
  });
});

const BASE_CONFIGURATION = `
groups:
  - priority: 1
    reviewers:
      - login: ann
      - login: bob
  - priority: 2
    reviewers:
      - login: dee
`;

const WORKSPACE_CONFIGURATION = `
groups:
  - priority: 1
    reviewers:
      - login: mallory
`;

function pullPayload(input: {
  readonly number: number;
  readonly author: string;
  readonly requested: readonly { readonly login: string }[];
  readonly headRepo?: string | null;
}): Record<string, unknown> {
  const headRepo =
    input.headRepo === undefined ? "acme/widgets" : input.headRepo;
  return {
    number: input.number,
    draft: false,
    user: { login: input.author },
    head: {
      sha: "abc123",
      repo: headRepo === null ? null : { full_name: headRepo },
    },
    base: {
      sha: "base123",
      repo: { full_name: "acme/widgets" },
    },
    requested_reviewers: input.requested,
  };
}

function encodeConfiguration(text: string): string {
  return Buffer.from(text, "utf8").toString("base64");
}

type Hit = {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
  readonly authorization: string | undefined;
};

const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
        }),
    ),
  );
});

function listen(): Promise<{ url: string; hits: Hit[] }> {
  const hits: Hit[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });
    request.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      let body: unknown;
      if (raw.length > 0) {
        const parsed: unknown = JSON.parse(raw);
        body = parsed;
      }
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      hits.push({
        method: request.method ?? "",
        path: `${url.pathname}${url.search}`,
        body,
        authorization: request.headers.authorization,
      });
      response.setHeader("content-type", "application/json");
      const pull = "/repos/acme/widgets/pulls/1";
      if (request.method === "GET" && url.pathname === pull) {
        response.end(
          JSON.stringify(
            pullPayload({ number: 1, author: "zed", requested: [] }),
          ),
        );
        return;
      }
      if (request.method === "GET" && url.pathname === `${pull}/reviews`) {
        response.end("[]");
        return;
      }
      if (
        request.method === "GET" &&
        url.pathname ===
          "/repos/acme/widgets/contents/.github%2Faction-review.yml"
      ) {
        response.end(
          JSON.stringify({
            type: "file",
            encoding: "base64",
            content: encodeConfiguration(BASE_CONFIGURATION),
          }),
        );
        return;
      }
      if (
        request.method === "POST" &&
        url.pathname === `${pull}/requested_reviewers`
      ) {
        response.statusCode = 201;
        response.end("{}");
        return;
      }
      if (
        request.method === "POST" &&
        url.pathname.startsWith("/repos/acme/widgets/statuses/")
      ) {
        response.statusCode = 201;
        response.end("{}");
        return;
      }
      response.statusCode = 500;
      response.end(JSON.stringify({ message: `unexpected ${url.pathname}` }));
    });
  });
  servers.push(server);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        throw new Error("The test server has no port.");
      }
      resolve({ url: `http://127.0.0.1:${address.port}`, hits });
    });
  });
}

function servePull(input: {
  readonly number: number;
  readonly author: string;
  readonly requested: readonly { readonly login: string }[];
  readonly reviews: readonly unknown[];
}): Promise<string> {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    response.setHeader("content-type", "application/json");
    const pull = `/repos/acme/widgets/pulls/${input.number}`;
    if (request.method === "GET" && url.pathname === pull) {
      response.end(
        JSON.stringify(
          pullPayload({
            number: input.number,
            author: input.author,
            requested: input.requested,
          }),
        ),
      );
      return;
    }
    if (request.method === "GET" && url.pathname === `${pull}/reviews`) {
      response.end(JSON.stringify(input.reviews));
      return;
    }
    if (
      request.method === "POST" &&
      url.pathname === `${pull}/requested_reviewers`
    ) {
      response.statusCode = 201;
      response.end("{}");
      return;
    }
    if (
      request.method === "POST" &&
      url.pathname.startsWith("/repos/acme/widgets/statuses/")
    ) {
      response.statusCode = 201;
      response.end("{}");
      return;
    }
    response.statusCode = 500;
    response.end("{}");
  });
  servers.push(server);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        throw new Error("The test server has no port.");
      }
      resolve(`http://127.0.0.1:${address.port}`);
    });
  });
}

describe("GitHub username reviewer requests", () => {
  it("requests a username with the workflow token and posts a pending commit status", async () => {
    const { url, hits } = await listen();
    const github = createGitHub({
      apiUrl: url,
      token: "workflow-token",
      owner: "acme",
      repo: "widgets",
      number: 1,
    });
    const pullRequest = await github.getPullRequest();
    const result = await run({
      configurationText: `
groups:
  - priority: 1
    reviewers:
      - login: ann
      - login: bob
  - priority: 2
    reviewers:
      - login: dee
`,
      pullRequest,
      github,
    });

    const request = hits.find(
      (hit) =>
        hit.method === "POST" && hit.path.endsWith("/requested_reviewers"),
    );
    expect(result).toMatchObject({
      kind: "completed",
      conclusion: "pending",
      requested: ["ann"],
    });
    expect(request).toMatchObject({
      authorization: "token workflow-token",
      body: { reviewers: ["ann"] },
    });
    expect(request?.body).not.toHaveProperty("team_reviewers");
    expect(hits.every((hit) => !hit.path.includes("dismiss"))).toBe(true);
    expect(hits.every((hit) => !hit.path.includes("check-runs"))).toBe(true);
    expect(hits.map((hit) => hit.method)).toEqual([
      "GET",
      "GET",
      "POST",
      "POST",
      "POST",
    ]);
    expect(hits.at(-1)).toMatchObject({
      path: "/repos/acme/widgets/statuses/abc123",
      body: {
        state: "pending",
        context: "action-review",
        description: "No code owner has approved the head commit.",
      },
    });
  });

  it("reads the review configuration from the base branch", async () => {
    const { url, hits } = await listen();
    const github = createGitHub({
      apiUrl: url,
      token: "workflow-token",
      owner: "acme",
      repo: "widgets",
      number: 1,
    });

    const text = await github.getConfiguration({
      path: ".github/action-review.yml",
      ref: "base123",
    });

    expect(text).toBe(BASE_CONFIGURATION);
    expect(hits.map((hit) => hit.path)).toEqual([
      "/repos/acme/widgets/contents/.github%2Faction-review.yml?ref=base123",
    ]);
  });

  it("reads the next review page when the raw page is full", async () => {
    const hits: Hit[] = [];
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      hits.push({
        method: request.method ?? "",
        path: `${url.pathname}${url.search}`,
        body: undefined,
        authorization: request.headers.authorization,
      });
      response.setHeader("content-type", "application/json");
      const pull = "/repos/acme/widgets/pulls/1";
      if (request.method === "GET" && url.pathname === pull) {
        response.end(
          JSON.stringify(
            pullPayload({ number: 1, author: "zed", requested: [] }),
          ),
        );
        return;
      }
      if (request.method === "GET" && url.pathname === `${pull}/reviews`) {
        const page = url.searchParams.get("page");
        if (page === "1") {
          const fullPage = Array.from({ length: 100 }, () => ({
            user: null,
            state: "COMMENTED",
            submitted_at: "2026-12-01T00:00:00Z",
          }));
          response.end(JSON.stringify(fullPage));
          return;
        }
        response.end(
          JSON.stringify([
            {
              user: { login: "ann" },
              state: "APPROVED",
              submitted_at: "2026-12-02T00:00:00Z",
              commit_id: "abc123",
            },
          ]),
        );
        return;
      }
      response.statusCode = 500;
      response.end("{}");
    });
    servers.push(server);
    const url = await new Promise<string>((resolve) => {
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        if (address === null || typeof address === "string") {
          throw new Error("The test server has no port.");
        }
        resolve(`http://127.0.0.1:${address.port}`);
      });
    });
    const github = createGitHub({
      apiUrl: url,
      token: "workflow-token",
      owner: "acme",
      repo: "widgets",
      number: 1,
    });

    const pullRequest = await github.getPullRequest();

    expect(pullRequest.reviews).toEqual([
      {
        login: "ann",
        state: "APPROVED",
        submittedAt: "2026-12-02T00:00:00Z",
        commitId: parseCommitSha("abc123"),
      },
    ]);
    expect(hits.map((hit) => hit.path)).toEqual([
      "/repos/acme/widgets/pulls/1",
      "/repos/acme/widgets/pulls/1/reviews?per_page=100&page=1",
      "/repos/acme/widgets/pulls/1/reviews?per_page=100&page=2",
    ]);
  });

  it("reads a Renovate author, a CodeRabbit review, and a requested bot reviewer", async () => {
    const url = await servePull({
      number: 7,
      author: "renovate[bot]",
      requested: [{ login: "coderabbitai[bot]" }],
      reviews: [
        {
          user: { login: "coderabbitai[bot]" },
          state: "APPROVED",
          submitted_at: "2026-12-03T00:00:00Z",
          commit_id: "def456",
        },
      ],
    });
    const github = createGitHub({
      apiUrl: url,
      token: "workflow-token",
      owner: "acme",
      repo: "widgets",
      number: 7,
    });

    const pullRequest = await github.getPullRequest();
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
      pullRequest,
      github,
    });

    expect(pullRequest.authorLogin).toBe("renovate[bot]");
    expect(pullRequest.requestedReviewers).toEqual(["coderabbitai[bot]"]);
    expect(pullRequest.reviews).toEqual([
      {
        login: "coderabbitai[bot]",
        state: "APPROVED",
        submittedAt: "2026-12-03T00:00:00Z",
        commitId: parseCommitSha("def456"),
      },
    ]);
    expect(result).toMatchObject({
      kind: "completed",
      conclusion: "pending",
      summary: "No code owner has approved the head commit.",
      requested: ["ann"],
    });
  });

  it("does not pass a code owner approval when GitHub has no commit id", async () => {
    const url = await servePull({
      number: 1,
      author: "zed",
      requested: [],
      reviews: [
        {
          user: { login: "dee" },
          state: "APPROVED",
          submitted_at: "2026-12-02T00:00:00Z",
          commit_id: null,
        },
      ],
    });
    const github = createGitHub({
      apiUrl: url,
      token: "workflow-token",
      owner: "acme",
      repo: "widgets",
      number: 1,
    });

    const pullRequest = await github.getPullRequest();
    const result = await run({
      configurationText: `
groups:
  - priority: 1
    reviewers:
      - login: dee
`,
      pullRequest,
      github,
    });

    expect(pullRequest.reviews).toEqual([
      {
        login: "dee",
        state: "APPROVED",
        submittedAt: "2026-12-02T00:00:00Z",
        commitId: null,
      },
    ]);
    expect(pullRequest.baseSha).toBe("base123");
    expect(pullRequest.fork).toBe(false);
    expect(result).toMatchObject({
      kind: "completed",
      conclusion: "pending",
      summary: "No code owner has approved the head commit.",
    });
  });

  it("truncates a commit status description to 140 characters", async () => {
    const { url, hits } = await listen();
    const github = createGitHub({
      apiUrl: url,
      token: "workflow-token",
      owner: "acme",
      repo: "widgets",
      number: 1,
    });

    await github.createCommitStatus({
      sha: parseCommitSha("abc123"),
      state: "pending",
      description: "x".repeat(141),
    });

    expect(hits.at(-1)).toMatchObject({
      path: "/repos/acme/widgets/statuses/abc123",
      body: {
        state: "pending",
        context: "action-review",
        description: "x".repeat(140),
      },
    });
  });

  it("rejects a review that omits commit_id", async () => {
    const url = await servePull({
      number: 1,
      author: "zed",
      requested: [],
      reviews: [
        {
          user: { login: "ann" },
          state: "APPROVED",
          submitted_at: "2026-12-02T00:00:00Z",
        },
      ],
    });
    const github = createGitHub({
      apiUrl: url,
      token: "workflow-token",
      owner: "acme",
      repo: "widgets",
      number: 1,
    });

    await expect(github.getPullRequest()).rejects.toThrow(
      "A review is missing commit_id.",
    );
  });
});

type MainServer = {
  readonly url: string;
  readonly hits: Hit[];
};

function listenMain(input: {
  readonly configuration?: string | undefined;
  readonly headRepo?: string | null;
  readonly requestStatus?: number;
  readonly reviews?: readonly unknown[];
  readonly headSha?: string;
  readonly statusStatus?: number;
}): Promise<MainServer> {
  const hits: Hit[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });
    request.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      let body: unknown;
      if (raw.length > 0) {
        const parsed: unknown = JSON.parse(raw);
        body = parsed;
      }
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      hits.push({
        method: request.method ?? "",
        path: `${url.pathname}${url.search}`,
        body,
        authorization: request.headers.authorization,
      });
      response.setHeader("content-type", "application/json");
      const pull = "/repos/acme/widgets/pulls/1";
      if (request.method === "GET" && url.pathname === pull) {
        response.end(
          JSON.stringify({
            ...pullPayload({
              number: 1,
              author: "zed",
              requested: [],
              ...(input.headRepo !== undefined
                ? { headRepo: input.headRepo }
                : {}),
            }),
            head: {
              sha: input.headSha ?? "abc123",
              repo:
                input.headRepo === undefined
                  ? { full_name: "acme/widgets" }
                  : input.headRepo === null
                    ? null
                    : { full_name: input.headRepo },
            },
          }),
        );
        return;
      }
      if (request.method === "GET" && url.pathname === `${pull}/reviews`) {
        response.end(JSON.stringify(input.reviews ?? []));
        return;
      }
      if (
        request.method === "GET" &&
        url.pathname ===
          "/repos/acme/widgets/contents/.github%2Faction-review.yml"
      ) {
        if (input.configuration === undefined) {
          response.statusCode = 404;
          response.end(JSON.stringify({ message: "Not Found" }));
          return;
        }
        response.end(
          JSON.stringify({
            type: "file",
            encoding: "base64",
            content: encodeConfiguration(input.configuration),
          }),
        );
        return;
      }
      if (
        request.method === "POST" &&
        url.pathname === `${pull}/requested_reviewers`
      ) {
        response.statusCode = input.requestStatus ?? 201;
        response.end("{}");
        return;
      }
      if (
        request.method === "POST" &&
        url.pathname.startsWith("/repos/acme/widgets/statuses/")
      ) {
        response.statusCode = input.statusStatus ?? 201;
        response.end("{}");
        return;
      }
      response.statusCode = 500;
      response.end(JSON.stringify({ message: `unexpected ${url.pathname}` }));
    });
  });
  servers.push(server);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        throw new Error("The test server has no port.");
      }
      resolve({ url: `http://127.0.0.1:${address.port}`, hits });
    });
  });
}

async function runMain(
  apiUrl: string,
  configurationPath = ".github/action-review.yml",
  event: {
    readonly name?: string;
    readonly headSha?: string;
  } = {},
): Promise<void> {
  const workspace = mkdtempSync(join(tmpdir(), "action-review-"));
  writeFileSync(
    join(workspace, "event.json"),
    JSON.stringify({
      pull_request: {
        number: 1,
        ...(event.headSha === undefined
          ? {}
          : { head: { sha: event.headSha } }),
      },
    }),
  );
  mkdirSync(join(workspace, ".github"));
  writeFileSync(
    join(workspace, ".github/action-review.yml"),
    WORKSPACE_CONFIGURATION,
  );
  process.env.GITHUB_TOKEN = "workflow-token";
  process.env.GITHUB_REPOSITORY = "acme/widgets";
  process.env.GITHUB_EVENT_NAME = event.name ?? "pull_request";
  process.env.GITHUB_EVENT_PATH = join(workspace, "event.json");
  process.env.GITHUB_WORKSPACE = workspace;
  process.env.GITHUB_API_URL = apiUrl;
  process.env["INPUT_CONFIGURATION-PATH"] = configurationPath;
  process.exitCode = 0;
  await main();
}

describe("base branch configuration and job result", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) delete process.env[key];
    }
    Object.assign(process.env, originalEnv);
    process.exitCode = 0;
  });

  it("judges a pull request against the configuration on the base branch", async () => {
    const { url, hits } = await listenMain({
      configuration: BASE_CONFIGURATION,
    });

    await runMain(url);

    const request = hits.find(
      (hit) =>
        hit.method === "POST" && hit.path.endsWith("/requested_reviewers"),
    );
    expect(request?.body).toEqual({ reviewers: ["ann"] });
    expect(hits.some((hit) => hit.path.includes("contents/"))).toBe(true);
    expect(hits.every((hit) => !hit.path.includes("check-runs"))).toBe(true);
    expect(process.exitCode).toBe(0);
    const statuses = hits.filter(
      (hit) => hit.method === "POST" && hit.path.includes("/statuses/"),
    );
    expect(statuses.at(-1)).toMatchObject({
      path: "/repos/acme/widgets/statuses/abc123",
      authorization: "token workflow-token",
      body: {
        state: "pending",
        context: "action-review",
        description: "No code owner has approved the head commit.",
      },
    });
  });

  it("fails when configuration-path is not a relative repository path", async () => {
    const { url, hits } = await listenMain({
      configuration: BASE_CONFIGURATION,
    });

    await runMain(url, "../action-review.yml");

    expect(hits).toEqual([]);
    expect(process.exitCode).toBe(1);
  });

  it("fails when the base branch has no configuration", async () => {
    const { url, hits } = await listenMain({});
    const lines: string[] = [];
    const write = process.stdout.write.bind(process.stdout);
    process.stdout.write = (chunk: string | Uint8Array) => {
      lines.push(String(chunk));
      return write(chunk);
    };

    try {
      await runMain(url);
    } finally {
      process.stdout.write = write;
    }

    const output = lines.join("");
    expect(hits.some((hit) => hit.path.endsWith("/requested_reviewers"))).toBe(
      false,
    );
    expect(output).toContain("The pull request is ready for review.");
    expect(output).toContain("The pull request is not a fork.");
    expect(output).toContain("Head commit:");
    expect(output).toContain(
      "Failing step: Configuration file not found at .github/action-review.yml on the base branch.",
    );
    expect(process.exitCode).toBe(1);
    const status = hits.find(
      (hit) => hit.method === "POST" && hit.path.includes("/statuses/"),
    );
    expect(status).toMatchObject({
      path: "/repos/acme/widgets/statuses/abc123",
      body: {
        state: "pending",
        context: "action-review",
        description: "The action has not finished evaluating the head commit.",
      },
    });
  });

  it("posts a pending status before reading the configuration", async () => {
    const { url, hits } = await listenMain({
      configuration: BASE_CONFIGURATION,
    });

    await runMain(url);

    const paths = hits.map((hit) => `${hit.method} ${hit.path}`);
    expect(
      paths.indexOf("POST /repos/acme/widgets/statuses/abc123"),
    ).toBeLessThan(
      paths.indexOf(
        "GET /repos/acme/widgets/contents/.github%2Faction-review.yml?ref=base123",
      ),
    );
    expect(hits.find((hit) => hit.path.includes("/statuses/"))).toMatchObject({
      body: {
        state: "pending",
        context: "action-review",
        description: "The action has not finished evaluating the head commit.",
      },
    });
  });

  it("skips reviewer requests on a fork pull request and succeeds when the status write fails", async () => {
    const { url, hits } = await listenMain({
      configuration: BASE_CONFIGURATION,
      headRepo: "forker/widgets",
      requestStatus: 403,
      statusStatus: 403,
    });

    await runMain(url);

    expect(hits.some((hit) => hit.path.endsWith("/requested_reviewers"))).toBe(
      false,
    );
    expect(hits.some((hit) => hit.path.includes("/statuses/"))).toBe(true);
    expect(hits.every((hit) => !hit.path.includes("check-runs"))).toBe(true);
    expect(process.exitCode).toBe(0);
  });

  it("fails a same-repo pull request when the reviewer request fails", async () => {
    const { url, hits } = await listenMain({
      configuration: BASE_CONFIGURATION,
      requestStatus: 403,
    });

    await runMain(url);

    expect(hits.some((hit) => hit.path.endsWith("/requested_reviewers"))).toBe(
      true,
    );
    expect(process.exitCode).toBe(1);
    expect(
      hits.filter(
        (hit) => hit.method === "POST" && hit.path.includes("/statuses/"),
      ),
    ).toEqual([
      expect.objectContaining({
        path: "/repos/acme/widgets/statuses/abc123",
        body: {
          state: "pending",
          context: "action-review",
          description:
            "The action has not finished evaluating the head commit.",
        },
      }),
      expect.objectContaining({
        path: "/repos/acme/widgets/statuses/abc123",
        body: {
          state: "pending",
          context: "action-review",
          description:
            "The action has not finished evaluating the head commit.",
        },
      }),
    ]);
  });

  it("posts a success status on the fetched head commit after the required approvals", async () => {
    const { url, hits } = await listenMain({
      configuration: BASE_CONFIGURATION,
      headSha: "fetched456",
      reviews: [
        {
          user: { login: "dee" },
          state: "APPROVED",
          submitted_at: "2026-12-02T00:00:00Z",
          commit_id: "fetched456",
        },
      ],
    });

    await runMain(url, ".github/action-review.yml", {
      name: "pull_request_review",
      headSha: "event999",
    });

    const statuses = hits.filter(
      (hit) => hit.method === "POST" && hit.path.includes("/statuses/"),
    );
    expect(statuses.at(-1)).toMatchObject({
      path: "/repos/acme/widgets/statuses/fetched456",
      body: {
        state: "success",
        context: "action-review",
        description: "A code owner has approved the head commit.",
      },
    });
    expect(hits.every((hit) => !hit.path.includes("event999"))).toBe(true);
    expect(process.exitCode).toBe(0);
  });

  it("posts a pending status on a pull_request_review event and succeeds the job", async () => {
    const { url, hits } = await listenMain({
      configuration: BASE_CONFIGURATION,
    });

    await runMain(url, ".github/action-review.yml", {
      name: "pull_request_review",
    });

    const statuses = hits.filter(
      (hit) => hit.method === "POST" && hit.path.includes("/statuses/"),
    );
    expect(statuses.at(-1)).toMatchObject({
      path: "/repos/acme/widgets/statuses/abc123",
      body: { state: "pending", context: "action-review" },
    });
    expect(process.exitCode).toBe(0);
  });

  it("fails a same-repo pull request when the status write fails", async () => {
    const { url, hits } = await listenMain({
      configuration: BASE_CONFIGURATION,
      statusStatus: 403,
    });

    await runMain(url);

    expect(hits.some((hit) => hit.path.includes("/statuses/"))).toBe(true);
    expect(process.exitCode).toBe(1);
  });

  it("does not hide a same-repo status write failure behind fork handling", async () => {
    const { url } = await listenMain({
      configuration: BASE_CONFIGURATION,
      headRepo: "acme/widgets",
      statusStatus: 403,
    });

    await runMain(url);

    expect(process.exitCode).toBe(1);
  });
});
