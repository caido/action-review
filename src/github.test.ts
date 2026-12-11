import { createServer, type Server } from "node:http";

import { afterEach, describe, expect, it } from "vitest";

import { FAILURE_SUMMARY } from "./domain.js";
import { createGitHub } from "./github.js";
import { run } from "./run.js";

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
          JSON.stringify({
            number: 1,
            draft: false,
            user: { login: "zed" },
            head: { sha: "abc123" },
            requested_reviewers: [],
          }),
        );
        return;
      }
      if (request.method === "GET" && url.pathname === `${pull}/reviews`) {
        response.end("[]");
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
        url.pathname === "/repos/acme/widgets/check-runs"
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

describe("GitHub username reviewer requests", () => {
  it("requests a username with the workflow token and publishes action-review", async () => {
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
    const check = hits.find(
      (hit) => hit.method === "POST" && hit.path.endsWith("/check-runs"),
    );
    expect(result).toMatchObject({
      kind: "completed",
      conclusion: "failure",
      requested: ["ann"],
    });
    expect(request).toMatchObject({
      authorization: "token workflow-token",
      body: { reviewers: ["ann"] },
    });
    expect(request?.body).not.toHaveProperty("team_reviewers");
    expect(check?.body).toEqual({
      name: "action-review",
      head_sha: "abc123",
      status: "completed",
      conclusion: "failure",
      output: {
        title: "action-review",
        summary: FAILURE_SUMMARY,
      },
    });
    expect(hits.every((hit) => !hit.path.includes("dismiss"))).toBe(true);
    expect(hits.map((hit) => hit.method)).toEqual([
      "GET",
      "GET",
      "POST",
      "POST",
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
          JSON.stringify({
            number: 1,
            draft: false,
            user: { login: "zed" },
            head: { sha: "abc123" },
            requested_reviewers: [],
          }),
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
      },
    ]);
    expect(hits.map((hit) => hit.path)).toEqual([
      "/repos/acme/widgets/pulls/1",
      "/repos/acme/widgets/pulls/1/reviews?per_page=100&page=1",
      "/repos/acme/widgets/pulls/1/reviews?per_page=100&page=2",
    ]);
  });
});
