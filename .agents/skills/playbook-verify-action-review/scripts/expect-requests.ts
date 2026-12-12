import { readFileSync } from "node:fs";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function same(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right)) return false;
    return (
      left.length === right.length &&
      left.every((item, index) => same(item, right[index]))
    );
  }
  if (!isRecord(left) || !isRecord(right)) return false;
  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  return (
    same(leftKeys, rightKeys) &&
    leftKeys.every((key) => same(left[key], right[key]))
  );
}

function fail(message: string, actual: unknown): never {
  process.stderr.write(`${message}\n`);
  process.stderr.write(`${JSON.stringify(actual, null, 2)}\n`);
  process.exit(1);
}

const actualPath = process.argv[2];
const expectedPath = process.argv[3];
if (actualPath === undefined || expectedPath === undefined) {
  process.stderr.write(
    "Usage: expect-requests.ts <actual.jsonl> <expected.json>\n",
  );
  process.exit(1);
}

const expectedParsed: unknown = JSON.parse(readFileSync(expectedPath, "utf8"));
const actualText = readFileSync(actualPath, "utf8");
const actual: unknown[] = actualText
  .split("\n")
  .filter((line) => line.length > 0)
  .map((line) => {
    const parsed: unknown = JSON.parse(line);
    return parsed;
  });

if (!Array.isArray(expectedParsed)) {
  fail("Expected requests are not a list.", actual);
}
if (actual.length !== expectedParsed.length) {
  fail(
    `Expected ${expectedParsed.length} requests and received ${actual.length}.`,
    actual,
  );
}

for (let index = 0; index < expectedParsed.length; index += 1) {
  const want = expectedParsed[index];
  const got = actual[index];
  if (!isRecord(want) || !isRecord(got)) {
    fail(`Request ${index + 1} is not an object.`, actual);
  }
  if (got.authorization !== "Bearer verification-token") {
    fail(`Request ${index + 1} did not use the verification token.`, actual);
  }
  if (typeof got.path !== "string" || got.path.includes("dismiss")) {
    fail(`Request ${index + 1} dismisses a review.`, actual);
  }
  if (JSON.stringify(got.body).includes("team_reviewers")) {
    fail(`Request ${index + 1} requests a team.`, actual);
  }
  if (
    got.method !== want.method ||
    got.path !== want.path ||
    !same(got.body, want.body)
  ) {
    fail(`Request ${index + 1} does not match the expected call.`, actual);
  }
}
