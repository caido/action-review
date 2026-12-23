import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import { dirname } from "node:path";

type Review = {
  readonly login: string;
  readonly state: string;
  readonly submittedAt: string;
  readonly commitId: string;
};

type Fixture = {
  number: number;
  draft: boolean;
  author: string;
  sha: string;
  requested: string[];
  reviews: Review[];
  headRepo: string;
  baseSha: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.length === 0) {
    throw new Error(`Missing ${name}.`);
  }
  return value;
}

function readStringList(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) {
    throw new Error(`${label} is not a list of strings.`);
  }
  const items: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") {
      throw new Error(`${label} is not a list of strings.`);
    }
    items.push(item);
  }
  return items;
}

function readReviews(value: unknown): Review[] {
  if (!Array.isArray(value)) throw new Error("reviews is not a list.");
  return value.map((entry) => {
    if (!isRecord(entry)) throw new Error("A review is not an object.");
    if (typeof entry.login !== "string" || entry.login.length === 0) {
      throw new Error("A review login is missing.");
    }
    if (typeof entry.state !== "string" || entry.state.length === 0) {
      throw new Error("A review state is missing.");
    }
    if (
      typeof entry.submittedAt !== "string" ||
      entry.submittedAt.length === 0
    ) {
      throw new Error("A review submittedAt is missing.");
    }
    if (typeof entry.commitId !== "string" || entry.commitId.length === 0) {
      throw new Error("A review commitId is missing.");
    }
    return {
      login: entry.login,
      state: entry.state,
      submittedAt: entry.submittedAt,
      commitId: entry.commitId,
    };
  });
}

function readFixture(path: string): Fixture {
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isRecord(parsed)) throw new Error("The fixture is not an object.");
  if (typeof parsed.number !== "number" || !Number.isInteger(parsed.number)) {
    throw new Error("The fixture number is missing.");
  }
  if (typeof parsed.draft !== "boolean") {
    throw new Error("The fixture draft flag is missing.");
  }
  if (typeof parsed.author !== "string" || parsed.author.length === 0) {
    throw new Error("The fixture author is missing.");
  }
  if (typeof parsed.sha !== "string" || parsed.sha.length === 0) {
    throw new Error("The fixture sha is missing.");
  }
  if (typeof parsed.headRepo !== "string" || parsed.headRepo.length === 0) {
    throw new Error("The fixture headRepo is missing.");
  }
  if (typeof parsed.baseSha !== "string" || parsed.baseSha.length === 0) {
    throw new Error("The fixture baseSha is missing.");
  }
  return {
    number: parsed.number,
    draft: parsed.draft,
    author: parsed.author,
    sha: parsed.sha,
    requested: readStringList(parsed.requested, "requested"),
    reviews: readReviews(parsed.reviews),
    headRepo: parsed.headRepo,
    baseSha: parsed.baseSha,
  };
}

function writeFixture(path: string, fixture: Fixture): void {
  writeFileSync(path, `${JSON.stringify(fixture, null, 2)}\n`);
}

const portValue = Number(requireEnv("PORT"));
if (!Number.isInteger(portValue) || portValue < 1 || portValue > 65535) {
  throw new Error("PORT must be an integer from 1 to 65535.");
}
const fixturePath = requireEnv("FIXTURE");
const evidenceFile = requireEnv("EVIDENCE_FILE");
const configurationPath = requireEnv("CONFIGURATION");

function record(entry: {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
  readonly authorization: string | undefined;
}): void {
  mkdirSync(dirname(evidenceFile), { recursive: true });
  appendFileSync(evidenceFile, `${JSON.stringify(entry)}\n`);
}

function send(response: ServerResponse, status: number, body: unknown): void {
  response.statusCode = status;
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify(body));
}

const server = createServer((request, response) => {
  const chunks: Buffer[] = [];
  request.on("data", (chunk: Buffer) => {
    chunks.push(chunk);
  });
  request.on("end", () => {
    const raw = Buffer.concat(chunks).toString("utf8");
    let body: unknown = null;
    if (raw.length > 0) {
      try {
        const parsed: unknown = JSON.parse(raw);
        body = parsed;
      } catch (caught: unknown) {
        send(response, 400, { message: "invalid JSON", cause: String(caught) });
        return;
      }
    }
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const method = request.method ?? "GET";
    record({
      method,
      path: `${url.pathname}${url.search}`,
      body,
      authorization: request.headers.authorization,
    });
    try {
      const fixture = readFixture(fixturePath);
      const pull = url.pathname.match(
        /^\/repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)(?:\/(reviews|requested_reviewers))?$/,
      );
      if (pull !== null) {
        const numberText = pull[3];
        const suffix = pull[4];
        if (numberText === undefined) {
          send(response, 404, { message: "pull request number missing" });
          return;
        }
        const number = Number(numberText);
        if (number !== fixture.number) {
          send(response, 404, { message: "pull request number mismatch" });
          return;
        }
        if (method === "GET" && suffix === undefined) {
          send(response, 200, {
            number: fixture.number,
            draft: fixture.draft,
            user: { login: fixture.author },
            head: {
              sha: fixture.sha,
              repo: { full_name: fixture.headRepo },
            },
            base: {
              sha: fixture.baseSha,
              repo: { full_name: "acme/widgets" },
            },
            requested_reviewers: fixture.requested.map((login) => ({ login })),
          });
          return;
        }
        if (method === "GET" && suffix === "reviews") {
          const page = Number(url.searchParams.get("page") ?? "1");
          const start = (page - 1) * 100;
          const slice = fixture.reviews
            .slice(start, start + 100)
            .map((review) => ({
              user: { login: review.login },
              state: review.state,
              submitted_at: review.submittedAt,
              commit_id: review.commitId,
            }));
          send(response, 200, slice);
          return;
        }
        if (method === "POST" && suffix === "requested_reviewers") {
          if (fixture.headRepo !== "acme/widgets") {
            send(response, 403, { message: "Resource not accessible" });
            return;
          }
          if (!isRecord(body)) {
            send(response, 422, { message: "expected an object" });
            return;
          }
          const reviewers = readStringList(body.reviewers, "reviewers");
          for (const login of reviewers) {
            if (!fixture.requested.includes(login))
              fixture.requested.push(login);
          }
          writeFixture(fixturePath, fixture);
          send(response, 201, { requested_reviewers: fixture.requested });
          return;
        }
      }
      const status = url.pathname.match(
        /^\/repos\/([^/]+)\/([^/]+)\/statuses\/([^/]+)$/,
      );
      if (method === "POST" && status !== null) {
        const sha = status[3];
        if (sha === undefined || sha !== fixture.sha) {
          send(response, 404, { message: "commit sha mismatch" });
          return;
        }
        if (fixture.headRepo !== "acme/widgets") {
          send(response, 403, { message: "Resource not accessible" });
          return;
        }
        if (!isRecord(body)) {
          send(response, 422, { message: "expected an object" });
          return;
        }
        send(response, 201, { state: body.state, context: body.context });
        return;
      }
      const contents = url.pathname.match(
        /^\/repos\/([^/]+)\/([^/]+)\/contents\/(.+)$/,
      );
      if (method === "GET" && contents !== null) {
        const encoded = contents[3];
        if (encoded === undefined) {
          send(response, 404, { message: "configuration path missing" });
          return;
        }
        const path = decodeURIComponent(encoded);
        const ref = url.searchParams.get("ref");
        if (path !== ".github/action-review.yml" || ref !== fixture.baseSha) {
          send(response, 404, { message: "Not Found" });
          return;
        }
        send(response, 200, {
          type: "file",
          encoding: "base64",
          content: Buffer.from(
            readFileSync(configurationPath, "utf8"),
            "utf8",
          ).toString("base64"),
        });
        return;
      }
      send(response, 404, { message: `unexpected ${method} ${url.pathname}` });
    } catch (caught: unknown) {
      const message =
        caught instanceof Error ? caught.message : "fixture error";
      send(response, 500, { message });
    }
  });
});

server.listen(portValue, "127.0.0.1", () => {
  process.stdout.write(`listening 127.0.0.1:${portValue}\n`);
});
