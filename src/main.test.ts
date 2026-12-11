import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";
import { parse } from "yaml";

import { DEFAULT_CONFIGURATION_PATH } from "./main.js";
import { isRecord } from "./record.js";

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
    expect(readme).toContain("checks: write");
    expect(readme).toContain("uses: caido/action-review@main");
    expect(readme).not.toContain("repo-token");
  });
});
