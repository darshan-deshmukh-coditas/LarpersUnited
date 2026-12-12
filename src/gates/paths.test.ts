import { describe, expect, it } from "vitest";
import { siblingTests, withSiblingTests } from "./paths.js";

describe("siblingTests", () => {
  it("names the test file beside a source file, keeping its folder and extension", () => {
    expect(siblingTests("server/app.ts")).toEqual(["server/app.test.ts"]);
    expect(siblingTests("src/ItemsPage.tsx")).toEqual(["src/ItemsPage.test.tsx"]);
    expect(siblingTests("lib\\util.js")).toEqual(["lib/util.test.js"]);
  });

  it("names nothing for a test, a glob, a config-less non-code file or a bare name", () => {
    expect(siblingTests("server/app.test.ts")).toEqual([]);
    expect(siblingTests("src/**/*.ts")).toEqual([]);
    expect(siblingTests("README.md")).toEqual([]);
    expect(siblingTests("package.json")).toEqual([]);
    expect(siblingTests("Makefile")).toEqual([]);
  });
});

describe("withSiblingTests", () => {
  it("adds the missing test files after the listed ones, once each", () => {
    const card = {
      id: "F-1",
      allowedFiles: ["server/app.ts", "src/ItemsPage.tsx", "src/ItemsPage.test.tsx"],
    };
    expect(withSiblingTests(card).allowedFiles).toEqual([
      "server/app.ts",
      "src/ItemsPage.tsx",
      "src/ItemsPage.test.tsx",
      "server/app.test.ts",
    ]);
  });

  it("returns the same card when every source file already has its test listed", () => {
    const card = { allowedFiles: ["server/app.ts", "server/app.test.ts"] };
    expect(withSiblingTests(card)).toBe(card);
  });
});
