// M03.T02: runGates runs gates in order, stops at the first failure, and masks/truncates logs.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { loadConfig, setConfig } from "../core/config.js";
import type { Card } from "../core/schemas.js";
import { emptyBaseline } from "./baseline-schema.js";
import { GateRegistry, runGates, type Gate, type GateInput } from "./gate.js";

let logsDir: string;

beforeAll(async () => {
  logsDir = await fs.mkdtemp(path.join(os.tmpdir(), "factory-gates-"));
});

afterAll(async () => {
  await fs.rm(logsDir, { recursive: true, force: true });
});

afterEach(() => {
  setConfig(undefined);
});

const card: Card = {
  id: "C01",
  title: "t",
  kind: "build",
  criteria: ["AC-1"],
  layers: [],
  allowedFiles: ["server/**"],
  targetSymbols: [],
  ruleIds: [],
  testCommand: "npm test",
  dependsOn: [],
  priority: 1,
  contextTier: "S",
};

function input(): Omit<GateInput, "previous"> {
  return {
    worktree: { target: "/t", dir: "/t/wt", startCommit: "abc" },
    card,
    baseline: emptyBaseline("abc"),
    diff: { files: [], patch: "" },
    logsDir,
  };
}

function gate(name: string, ok: boolean, seen: string[], log = `${name} log`): Gate {
  return {
    name,
    run: (gateInput) => {
      seen.push(`${name}<-${gateInput.previous.map((r) => r.gate).join(",")}`);
      return Promise.resolve({ ok, log, evidence: { files: [`${name}.ts`] } });
    },
  };
}

describe("M03.T02 runGates", () => {
  it("runs gates in registration order and passes when all pass", async () => {
    const registry = new GateRegistry();
    const seen: string[] = [];
    registry.register(gate("a", true, seen));
    registry.register(gate("b", true, seen));
    const result = await runGates(input(), registry.active());
    expect(result.ok).toBe(true);
    expect(seen).toEqual(["a<-", "b<-a"]);
    expect(result.results.map((r) => r.gate)).toEqual(["a", "b"]);
  });

  it("stops at the first failure and returns its log and evidence", async () => {
    const registry = new GateRegistry();
    const seen: string[] = [];
    registry.register(gate("a", true, seen));
    registry.register(gate("b", false, seen, "b failed: server/x.ts"));
    registry.register(gate("c", true, seen));
    const result = await runGates(input(), registry.active());
    expect(result.ok).toBe(false);
    expect(seen).toEqual(["a<-", "b<-a"]);
    expect(result.failed).toMatchObject({
      gate: "b",
      log: "b failed: server/x.ts",
      evidence: { files: ["b.ts"] },
    });
  });

  it("runs a gate added later with register", async () => {
    const registry = new GateRegistry();
    const seen: string[] = [];
    registry.register(gate("core", true, seen));
    registry.register(gate("plugin", false, seen));
    expect((await runGates(input(), registry.active())).failed?.gate).toBe("plugin");
    expect(() => {
      registry.register(gate("core", true, seen));
    }).toThrow(/already registered/);
  });

  it("counts a gate that throws as a failure", async () => {
    const boom: Gate = { name: "boom", run: () => Promise.reject(new Error("kaput")) };
    const result = await runGates(input(), [boom]);
    expect(result.failed?.gate).toBe("boom");
    expect(result.failed?.log).toContain("kaput");
  });

  it("masks secrets and truncates long logs with a handle", async () => {
    setConfig(loadConfig({ envFile: "missing.env", env: { GROQ_API_KEY: "gsk-gate-secret" } }));
    const long = ["first gsk-gate-secret", ...Array.from({ length: 200 }, (_, i) => `l${String(i)}`)].join(
      "\n",
    );
    const result = await runGates(input(), [
      { name: "noisy", run: () => Promise.resolve({ ok: false, log: long, evidence: { files: [] } }) },
    ]);
    expect(result.failed?.log).not.toContain("gsk-gate-secret");
    expect(result.failed?.log).toMatch(/\[… \d+ lines …\]/);
    expect(result.failed?.logHandle).toMatch(/^[0-9a-f]{16}$/);
  });

  it("leaves out gates whose service is off", () => {
    const registry = new GateRegistry();
    registry.register(gate("scope", true, []));
    registry.register({ ...gate("sunset-lint", true, []), service: "sunset" });
    expect(registry.names({ sunset: "off" })).toEqual(["scope"]);
    expect(registry.names({ sunset: "on" })).toEqual(["scope", "sunset-lint"]);
  });
});
