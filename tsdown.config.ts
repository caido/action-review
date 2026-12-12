import { defineConfig } from "tsdown";

export default defineConfig({
  entry: {
    index: "src/main.ts",
  },
  format: "esm",
  platform: "node",
  target: "node24",
  outDir: "dist",
  clean: true,
  dts: false,
  sourcemap: false,
  minify: false,
  fixedExtension: false,
  hash: false,
  deps: {
    alwaysBundle: ["@actions/core", "@actions/github", "yaml"],
  },
});
