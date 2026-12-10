// M03.T22: with sunset off, no sunset-* gate is registered or run, and the core gates still decide.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { gateFixture, type GateFixture } from "../../test/support/gate-fixture.js";
import { GateRegistry, gates, runGates, type Gate } from "./gate.js";
import { BUILTIN_GATES, CHECKERS, registerBuiltinGates } from "./index.js";

let fx: GateFixture;

beforeAll(async () => {
  fx = await gateFixture("sample-app", { deps: "none" });
});

afterAll(async () => {
  await fx.cleanup();
});

const sunsetGate = (name: string): Gate => ({
  name,
  service: "sunset",
  run: () => Promise.reject(new Error(`${name} must not run with sunset off`)),
});

describe("M03.T22 gate registry", () => {
  it("registers the built-ins in order and exports their names as CHECKERS", () => {
    expect(CHECKERS).toEqual([
      "scope",
      "protected-paths",
      "no-silencing",
      "gitleaks",
      "run-checks",
      "tests-required",
    ]);
    expect(gates.names()).toEqual(CHECKERS);
    registerBuiltinGates(); // idempotent
    expect(gates.names()).toEqual(CHECKERS);
  });

  it("lists no sunset-* gate when sunset is off, and keeps the core ones", () => {
    const registry = new GateRegistry();
    registerBuiltinGates(registry);
    registry.register(sunsetGate("sunset-lint"));
    registry.register(sunsetGate("sunset-setup"));

    expect(registry.names({ sunset: "on" })).toEqual([...CHECKERS, "sunset-lint", "sunset-setup"]);
    const off = registry.names({ sunset: "off" });
    expect(off).toEqual([...CHECKERS]);
    expect(off.some((name) => name.startsWith("sunset-"))).toBe(false);
  });

  it("still passes and fails a card on the core gates alone", async () => {
    const registry = new GateRegistry();
    registerBuiltinGates(registry);
    registry.register(sunsetGate("sunset-lint"));
    // run-checks, tests-required and gitleaks need installed deps or binaries: covered by their own tests
    const quick = registry
      .active({ sunset: "off" })
      .filter((gate) => ["scope", "protected-paths", "no-silencing"].includes(gate.name));
    expect(quick.map((gate) => gate.name)).toEqual(["scope", "protected-paths", "no-silencing"]);

    const good = await fx.attempt({ "server/app.ts": "export const ok = 1;\n" });
    expect((await runGates(good, quick)).ok).toBe(true);

    const bad = await fx.attempt({ "server/other.ts": "export const x = 1;\n" });
    const run = await runGates(bad, quick);
    expect(run.ok).toBe(false);
    expect(run.failed?.gate).toBe("scope");
  });

  it("keeps every built-in gate name unique", () => {
    expect(new Set(BUILTIN_GATES.map((gate) => gate.name)).size).toBe(BUILTIN_GATES.length);
  });
});
