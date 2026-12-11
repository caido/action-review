import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";
import { parse } from "yaml";

import { DEFAULT_CONFIGURATION_PATH } from "../src/main.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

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
