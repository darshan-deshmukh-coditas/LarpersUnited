// M06.T08-T11: the Sunset setup check, as a function (preflight) and as a gate.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyPatch, type PatchName } from "../../test/support/patch-fixture.js";
import { gateFixture, makeCard, type GateFixture } from "../../test/support/gate-fixture.js";
import { diff } from "../orchestrator/git.js";
import { checkSunsetSetup, readPinnedVersion, sunsetSetupGate, type SetupCheckName } from "./sunset-setup.js";

let fx: GateFixture;
const pinned = "0.18.0";

beforeAll(async () => {
  fx = await gateFixture("sunset-app");
});
afterAll(async () => {
  await fx.cleanup();
});

/** A worktree with one patch applied, and the gate's input for it. */
async function patched(name?: PatchName, card = makeCard({ layers: ["page"], allowedFiles: ["src/**"] })) {
  const input = await fx.attempt({}, { card });
  if (name !== undefined) applyPatch(input.worktree.dir, name);
  return { ...input, diff: await diff(input.worktree.dir, input.worktree.startCommit) };
}

const failing = async (name: PatchName): Promise<SetupCheckName[]> => {
  const { worktree } = await patched(name);
  return checkSunsetSetup(worktree.dir, { pinned }).issues.map((i) => i.check);
};

describe("M06.T08 pinned version", () => {
  it("fails a ^ range", async () => {
    const input = await patched("caret-range");
    const result = await sunsetSetupGate.run({ ...input, previous: [] });
    expect(result.ok).toBe(false);
    expect(result.log).toContain("pinned-version");
    expect(result.evidence.files).toEqual(["package.json"]);
  });

  it("fails a version other than the one in templates/sunset-version.txt", () => {
    expect(readPinnedVersion()).toBe(pinned);
    const result = checkSunsetSetup(fx.repo.dir, { pinned: "0.19.0" });
    expect(result.issues.map((i) => i.check)).toEqual(["pinned-version"]);
  });
});

describe("M06.T09 one failing case each", () => {
  const cases: [PatchName, SetupCheckName][] = [
    ["auth-token", "npmrc"],
    ["no-npmrc-scope", "npmrc"],
    ["styles-twice", "css-imports"],
    ["no-base-css", "css-imports"],
    ["theme-import", "theme-file"],
    ["base-off", "base-off"],
    ["no-contrast", "contrast-aa"],
    ["no-recharts", "peers"],
  ];
  it.each(cases)("%s fails %s", async (patch, check) => {
    expect(await failing(patch)).toContain(check);
  });

  it("a repo that uses Jest needs the transformIgnorePatterns line", async () => {
    const { worktree } = await patched();
    const { writeFileSync } = await import("node:fs");
    const path = await import("node:path");
    writeFileSync(
      path.join(worktree.dir, "jest.config.js"),
      "export default { testEnvironment: 'jsdom' };\n",
    );
    expect(checkSunsetSetup(worktree.dir, { pinned }).issues.map((i) => i.check)).toEqual(["jest-transform"]);
    writeFileSync(
      path.join(worktree.dir, "jest.config.js"),
      'export default { transformIgnorePatterns: ["/node_modules/(?!(@coditas-ai/sunset-ui|@shadcn/react)/)"] };\n',
    );
    expect(checkSunsetSetup(worktree.dir, { pinned }).issues).toEqual([]);
  });
});

describe("M06.T10 clean app", () => {
  it("passes, and the gate gives the same result as the preflight call", async () => {
    const input = await patched();
    const direct = checkSunsetSetup(input.worktree.dir, { pinned });
    expect(direct).toEqual({ notInstalled: false, issues: [] });
    const gate = await sunsetSetupGate.run({ ...input, previous: [] });
    expect(gate.ok).toBe(true);
    expect(gate.data).toMatchObject({ notInstalled: false, issues: [] });
  });

  it("subtracts problems that are already in the baseline", async () => {
    const input = await patched("no-contrast");
    const issues = checkSunsetSetup(input.worktree.dir, { pinned }).issues;
    expect(issues).toHaveLength(1);
    const baseline = {
      ...input.baseline,
      sections: { sunset: { sunsetSetup: issues.map((i) => ({ check: i.check, file: i.file })) } },
    };
    expect((await sunsetSetupGate.run({ ...input, baseline, previous: [] })).ok).toBe(true);
    expect((await sunsetSetupGate.run({ ...input, previous: [] })).ok).toBe(false);
  });
});

describe("M06.T11 no Sunset installed", () => {
  it("returns notInstalled, fails a frontend card that is not the setup card, passes a backend one", async () => {
    const { writeFileSync } = await import("node:fs");
    const path = await import("node:path");
    const input = await patched();
    writeFileSync(
      path.join(input.worktree.dir, "package.json"),
      JSON.stringify({ name: "plain", dependencies: { react: "19.3.1" } }),
    );
    expect(checkSunsetSetup(input.worktree.dir)).toEqual({ notInstalled: true, issues: [] });

    const frontend = await sunsetSetupGate.run({ ...input, previous: [] });
    expect(frontend.ok).toBe(false);
    expect(frontend.log).toContain("setup card");

    const setup = makeCard({ layers: ["page"], allowedFiles: ["package.json", ".npmrc", "src/main.tsx"] });
    expect((await sunsetSetupGate.run({ ...input, card: setup, previous: [] })).ok).toBe(true);

    const backend = makeCard({ layers: ["route", "service"] });
    expect((await sunsetSetupGate.run({ ...input, card: backend, previous: [] })).ok).toBe(true);
  });
});
