// M03.T22: with sunset off, no sunset-* gate is registered or run, and the core gates still decide.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { gateFixture, type GateFixture } from "../../test/support/gate-fixture.js";
import { GateRegistry, gates, runGates, type Gate } from "./gate.js";
import { renderRegistry } from "../rules/gen/registry-md.js";
import { knownCheckers } from "../rules/known-checkers.js";
import { loadRules } from "../rules/load.js";
import { checkRegistry } from "../rules/registry.js";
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

// M09.T20: with a service off, its rule cards are not loaded and REGISTRY.md says "off".
describe("M09.T20 rule cards with a service off", () => {
  const potatoOff = { potato: "off", sunset: "on" } as const;
  const sunsetOff = { potato: "full", sunset: "off" } as const;

  it("leaves AUTH-POTATO out of the loaded rules with potato off, and UI-SUNSET with sunset off", () => {
    const ids = (services: { potato: "full" | "off"; sunset: "on" | "off" }): string[] =>
      loadRules({ services }).map((card) => card.id);
    expect(ids(potatoOff).some((id) => id.startsWith("AUTH-"))).toBe(false);
    expect(ids(potatoOff)).toContain("UI-01");
    expect(ids(sunsetOff).some((id) => id.startsWith("UI-"))).toBe(false);
    expect(ids(sunsetOff)).toContain("AUTH-01");
    expect(ids(sunsetOff)).toContain("TESTS-REQUIRED-01"); // the other Coditas-wide rules stay
  });

  it('shows both as "off: not provided" in the registry and drops their rows', () => {
    const text = renderRegistry(loadRules(), { potato: "off", sunset: "off" });
    expect(text).toMatch(/\*\*AUTH-POTATO\*\* \(AUTH-01 to AUTH-09\): off: not provided/);
    expect(text).toMatch(/\*\*UI-SUNSET\*\* \(UI-01 to UI-2\d\): off: not provided/);
    expect(text).not.toMatch(/^\| AUTH-01 \|/m);
    expect(text).not.toMatch(/^\| UI-01 \|/m);
    expect(text).toMatch(/^\| PERF-01 \|/m);
    expect(renderRegistry(loadRules())).not.toMatch(/off: not provided/);
  });

  it("still passes the every-rule-has-a-checker check", () => {
    for (const services of [potatoOff, sunsetOff, { potato: "off", sunset: "off" } as const]) {
      const { missing, unknown } = checkRegistry(knownCheckers(), { services });
      expect({ missing, unknown }).toEqual({ missing: [], unknown: [] });
    }
  });
});
