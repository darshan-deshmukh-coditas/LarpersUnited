import { describe, expect, it } from "vitest";
import {
  envSource,
  exitCodeFor,
  isInside,
  nodeVersionOk,
  parseArgs,
  poolCoverage,
  renderChecklist,
} from "./doctor.js";

describe("doctor pure helpers", () => {
  it("checks the node version against 22.12", () => {
    expect(nodeVersionOk("v22.12.0")).toBe(true);
    expect(nodeVersionOk("v24.1.0")).toBe(true);
    expect(nodeVersionOk("v22.11.9")).toBe(false);
    expect(nodeVersionOk("v20.18.0")).toBe(false);
    expect(nodeVersionOk("garbage")).toBe(false);
  });

  it("resolves env sources the app's way: a non-empty shell value wins, empty counts as unset", () => {
    expect(envSource("A", { A: "x" }, {})).toBe("file");
    expect(envSource("A", { A: "x" }, { A: "y" })).toBe("process");
    expect(envSource("A", { A: "" }, { A: "" })).toBe("none");
    expect(envSource("A", {}, {})).toBe("none");
  });

  it("reports which pool models have a key and which keys are missing", () => {
    const rows = poolCoverage({
      pools: { think: ["a@google", "b@nvidia"], code: ["c@zai"] },
      keyEnv: { google: "GEMINI_API_KEY", nvidia: "NVIDIA_API_KEY", zai: "ZAI_API_KEY" },
      isSet: (name) => name === "NVIDIA_API_KEY",
    });
    expect(rows).toEqual([
      { pool: "think", keyed: ["b@nvidia"], missingKeys: ["GEMINI_API_KEY"] },
      { pool: "code", keyed: [], missingKeys: ["ZAI_API_KEY"] },
    ]);
  });

  it("detects a target inside the factory repo", () => {
    expect(isInside("/f", "/f/test/x", "linux")).toBe(true);
    expect(isInside("/f", "/f", "linux")).toBe(true);
    expect(isInside("/f", "/other", "linux")).toBe(false);
    expect(isInside("/f", "/foo", "linux")).toBe(false);
  });

  it("parses --probe and --target", () => {
    expect(parseArgs(["--probe", "--target", "x"])).toEqual({ probe: true, target: "x" });
    expect(parseArgs([])).toEqual({ probe: false });
  });

  it("renders fix hints only for warn/fail and exits 1 on any fail", () => {
    const checks = [
      { group: "G", name: "a", status: "ok" as const, detail: "fine", fix: "never shown" },
      { group: "G", name: "b", status: "fail" as const, detail: "broken", fix: "do X" },
    ];
    const text = renderChecklist(checks, false);
    expect(text).toContain("[FAIL] b: broken");
    expect(text).toContain("fix: do X");
    expect(text).not.toContain("never shown");
    expect(exitCodeFor(checks)).toBe(1);
    expect(exitCodeFor(checks.slice(0, 1))).toBe(0);
  });
});
