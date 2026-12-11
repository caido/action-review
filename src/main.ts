import { readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { getInput, info, setFailed } from "@actions/core";

import { isLogin } from "./domain.js";
import { createGitHub } from "./github.js";
import { reportRun, run } from "./run.js";

export const DEFAULT_CONFIGURATION_PATH = ".github/action-review.yml";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.length === 0) {
    throw new Error(`Missing ${name}.`);
  }
  return value;
}

function readRepository(value: string): { owner: string; repo: string } {
  const slash = value.indexOf("/");
  if (
    slash <= 0 ||
    slash !== value.lastIndexOf("/") ||
    slash === value.length - 1
  ) {
    throw new Error("GITHUB_REPOSITORY must be owner/repo.");
  }
  const owner = value.slice(0, slash);
  const repo = value.slice(slash + 1);
  if (!isLogin(owner)) {
    throw new Error("The repository owner is not a GitHub username.");
  }
  if (!/^[A-Za-z0-9._-]+$/.test(repo)) {
    throw new Error("The repository name is invalid.");
  }
  return { owner, repo };
}

function readPullRequestNumber(payload: unknown): number {
  if (!isRecord(payload) || !isRecord(payload.pull_request)) {
    throw new Error("The event payload has no pull request.");
  }
  const number = payload.pull_request.number;
  if (typeof number !== "number" || !Number.isInteger(number) || number < 1) {
    throw new Error("The pull request number is missing.");
  }
  return number;
}

function readConfiguration(workspace: string, relativePath: string): string {
  const path = isAbsolute(relativePath)
    ? relativePath
    : resolve(workspace, relativePath);
  try {
    return readFileSync(path, "utf8");
  } catch (caught: unknown) {
    if (isRecord(caught) && caught.code === "ENOENT") {
      throw new Error(`Configuration file not found at ${relativePath}.`, {
        cause: caught,
      });
    }
    throw new Error(
      `Could not read the configuration file at ${relativePath}.`,
      { cause: caught },
    );
  }
}

export async function main(): Promise<void> {
  try {
    const token = readEnv("GITHUB_TOKEN");
    const repository = readRepository(readEnv("GITHUB_REPOSITORY"));
    const eventName = readEnv("GITHUB_EVENT_NAME");
    if (eventName !== "pull_request" && eventName !== "pull_request_review") {
      throw new Error(
        "The action runs on pull_request and pull_request_review events.",
      );
    }
    const eventText = readFileSync(readEnv("GITHUB_EVENT_PATH"), "utf8");
    const eventPayload: unknown = JSON.parse(eventText);
    const number = readPullRequestNumber(eventPayload);
    const configured = getInput("configuration-path");
    const configurationPath =
      configured.length > 0 ? configured : DEFAULT_CONFIGURATION_PATH;
    const workspace = process.env.GITHUB_WORKSPACE ?? process.cwd();
    const configurationText = readConfiguration(workspace, configurationPath);
    const apiUrl = process.env.GITHUB_API_URL ?? "https://api.github.com";
    const github = createGitHub({
      apiUrl,
      token,
      owner: repository.owner,
      repo: repository.repo,
      number,
    });
    const pullRequest = await github.getPullRequest();
    const result = await run({ configurationText, pullRequest, github });
    reportRun(result, { fail: setFailed, note: info });
  } catch (caught: unknown) {
    const message =
      caught instanceof Error ? caught.message : "The action failed.";
    setFailed(message);
  }
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  await main();
}
