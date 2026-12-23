import { parse } from "yaml";

import {
  type BotLogin,
  type Config,
  type Group,
  type Login,
  type Reviewer,
  isBotLogin,
  isLogin,
  sameLogin,
} from "./domain.js";
import { isRecord } from "./record.js";

export type ParseResult =
  | {
      readonly kind: "config";
      readonly config: Config;
    }
  | {
      readonly kind: "error";
      readonly message: string;
    };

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
    return error(`${path} must be an object with login.`);
  }
  const extra = unexpectedKey(value, ["login"]);
  if (extra !== undefined) {
    return error(`${path} has unknown field ${extra}.`);
  }
  if (typeof value.login !== "string" || !isLogin(value.login)) {
    return error(`${path}.login must be a GitHub username, not a team.`);
  }
  return { login: value.login };
}

function parseGroup(value: unknown, path: string): Group | ParseResult {
  if (!isRecord(value)) {
    return error(`${path} must be an object with priority and reviewers.`);
  }
  const extra = unexpectedKey(value, ["priority", "reviewers"]);
  if (extra !== undefined) {
    return error(`${path} has unknown field ${extra}.`);
  }
  if (
    typeof value.priority !== "number" ||
    !Number.isInteger(value.priority) ||
    value.priority < 1
  ) {
    return error(`${path}.priority must be a positive integer.`);
  }
  const priority = value.priority;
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
  const seen: Login[] = [];
  for (const reviewer of reviewers) {
    if (seen.some((login) => sameLogin(login, reviewer.login))) {
      return error(`${path} lists ${reviewer.login} more than once.`);
    }
    seen.push(reviewer.login);
  }
  return { priority, reviewers };
}

function isGroup(value: Group | ParseResult): value is Group {
  return !("kind" in value);
}

function parseBotLogins(input: {
  readonly value: unknown;
  readonly field: "bots" | "trusted-bots";
}): BotLogin[] | ParseResult {
  if (input.value === undefined) return [];
  if (!Array.isArray(input.value)) {
    return error(`${input.field} must be a list of bot logins.`);
  }
  const logins: BotLogin[] = [];
  for (let index = 0; index < input.value.length; index += 1) {
    const entry = input.value[index];
    if (typeof entry !== "string" || !isBotLogin(entry)) {
      return error(`${input.field}[${index}] must be a bot login.`);
    }
    if (logins.some((login) => sameLogin(login, entry))) {
      return error(`${input.field} lists ${entry} more than once.`);
    }
    logins.push(entry);
  }
  return logins;
}

function isBotList(value: BotLogin[] | ParseResult): value is BotLogin[] {
  return Array.isArray(value);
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
  const extra = unexpectedKey(document, ["groups", "bots", "trusted-bots"]);
  if (extra !== undefined) {
    return error(`The configuration has unknown field ${extra}.`);
  }
  if (!Array.isArray(document.groups)) {
    return error("groups must be a list of stages.");
  }
  const groups: Group[] = [];
  const seen: Login[] = [];
  for (let index = 0; index < document.groups.length; index += 1) {
    const parsed = parseGroup(document.groups[index], `groups[${index}]`);
    if (!isGroup(parsed)) return parsed;
    for (const reviewer of parsed.reviewers) {
      if (seen.some((login) => sameLogin(login, reviewer.login))) {
        return error(`${reviewer.login} appears in more than one group.`);
      }
      seen.push(reviewer.login);
    }
    groups.push(parsed);
  }
  const priorities: number[] = [];
  for (const group of groups) {
    if (priorities.includes(group.priority)) {
      return error(
        `priority ${group.priority} is used by more than one group.`,
      );
    }
    priorities.push(group.priority);
  }
  groups.sort((left, right) => left.priority - right.priority);
  const bots = parseBotLogins({ value: document.bots, field: "bots" });
  if (!isBotList(bots)) return bots;
  const trustedBots = parseBotLogins({
    value: document["trusted-bots"],
    field: "trusted-bots",
  });
  if (!isBotList(trustedBots)) return trustedBots;
  const config: Config = { groups, bots, trustedBots };
  return { kind: "config", config };
}
