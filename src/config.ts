import { parse } from "yaml";

import { type Config, type Group, type Reviewer, isLogin } from "./domain.js";

export type ParseResult =
  | {
      readonly kind: "config";
      readonly config: Config;
    }
  | {
      readonly kind: "error";
      readonly message: string;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unexpectedKey(
  value: Record<string, unknown>,
  allowed: readonly string[],
): string | undefined {
  return Object.keys(value).find((key) => !allowed.includes(key));
}

function error(message: string): ParseResult {
  return { kind: "error", message };
}

function parseReviewer(value: unknown, path: string): Reviewer | ParseResult {
  if (!isRecord(value)) {
    return error(`${path} must be an object with login and approve.`);
  }
  const extra = unexpectedKey(value, ["login", "approve"]);
  if (extra !== undefined) {
    return error(`${path} has unknown field ${extra}.`);
  }
  if (typeof value.login !== "string" || !isLogin(value.login)) {
    return error(`${path}.login must be a GitHub username, not a team.`);
  }
  if (typeof value.approve !== "boolean") {
    return error(`${path}.approve must be true or false.`);
  }
  return { login: value.login, approve: value.approve };
}

function parseGroup(value: unknown, path: string): Group | ParseResult {
  if (!isRecord(value)) {
    return error(`${path} must be an object with reviewers.`);
  }
  const extra = unexpectedKey(value, ["reviewers"]);
  if (extra !== undefined) {
    return error(`${path} has unknown field ${extra}.`);
  }
  if (!Array.isArray(value.reviewers) || value.reviewers.length === 0) {
    return error(`${path}.reviewers must be a non-empty list.`);
  }
  const reviewers: Reviewer[] = [];
  for (let index = 0; index < value.reviewers.length; index += 1) {
    const parsed = parseReviewer(
      value.reviewers[index],
      `${path}.reviewers[${index}]`,
    );
    if ("kind" in parsed) return parsed;
    reviewers.push(parsed);
  }
  const seen = new Set<string>();
  for (const reviewer of reviewers) {
    const key = reviewer.login.toLowerCase();
    if (seen.has(key)) {
      return error(`${path} lists ${reviewer.login} more than once.`);
    }
    seen.add(key);
  }
  if (!reviewers.some((reviewer) => reviewer.approve)) {
    return error(`${path} needs a reviewer with approve set to true.`);
  }
  return { reviewers };
}

function isGroup(value: Group | ParseResult): value is Group {
  return !("kind" in value);
}

export function parseConfig(text: string): ParseResult {
  let document: unknown;
  try {
    document = parse(text);
  } catch (caught: unknown) {
    const message = caught instanceof Error ? caught.message : "invalid YAML";
    return error(`The configuration is not valid YAML. ${message}`);
  }
  if (!isRecord(document)) {
    return error("The configuration must be a YAML object.");
  }
  const extra = unexpectedKey(document, ["groups"]);
  if (extra !== undefined) {
    return error(`The configuration has unknown field ${extra}.`);
  }
  if (!Array.isArray(document.groups) || document.groups.length === 0) {
    return error("groups must be a non-empty list of stages.");
  }
  const groups: Group[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < document.groups.length; index += 1) {
    const parsed = parseGroup(document.groups[index], `groups[${index}]`);
    if (!isGroup(parsed)) return parsed;
    for (const reviewer of parsed.reviewers) {
      const key = reviewer.login.toLowerCase();
      if (seen.has(key)) {
        return error(`${reviewer.login} appears in more than one group.`);
      }
      seen.add(key);
    }
    groups.push(parsed);
  }
  const [first, ...rest] = groups;
  if (first === undefined) {
    return error("groups must be a non-empty list of stages.");
  }
  const config: Config = { groups: [first, ...rest] };
  return { kind: "config", config };
}
