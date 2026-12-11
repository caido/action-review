import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

describe("README", () => {
  it("documents the configuration and the workflow permissions", () => {
    const readme = readFileSync("README.md", "utf8");

    expect(readme).toContain("groups:");
    expect(readme).toContain("login:");
    expect(readme).toContain("approve:");
    expect(readme).toContain(".github/action-review.yml");
    expect(readme).toContain("configuration-path:");
    expect(readme).toContain("contents: read");
    expect(readme).toContain("pull-requests: write");
    expect(readme).toContain("checks: write");
    expect(readme).toContain("number of usernames in that group");
    expect(readme).toContain("- dismissed");
    expect(readme).toContain("GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}");
    expect(readme).toContain("uses: caido/action-review@main");
    expect(readme).not.toContain("repo-token");
  });
});
