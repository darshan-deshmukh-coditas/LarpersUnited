// M14.T01–T04, M14.T21: the preflight station.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startFakeRegistry } from "../../test/support/fake-registry.js";
import { lineFixture, type LineFixture } from "../../test/support/line-fixture.js";
import { fixtureRegistry } from "../../test/support/router-fixture.js";
import { emptyBaseline } from "../gates/baseline-schema.js";
import { Budgets } from "../router/budgets.js";
import { Router } from "../router/router.js";
import type { ProbeRow } from "../router/probe.js";
import { createPreflightStation, defaultInstall, PREFLIGHT_STEPS, type PreflightDeps } from "./preflight.js";

vi.setConfig({ testTimeout: 120_000 });

const POTATO = {
  POTATO_CLIENT_ID: "dev-client",
  POTATO_CLIENT_SECRET: "dev-secret-value",
  POTATO_REDIRECT_URI: "http://localhost:5173/auth/callback",
  POTATO_BASE_URL: "http://127.0.0.1:9",
};
const SUNSET = { NPM_THERIXAI_USERNAME: "ci-readonly", NPM_THERIXAI_PASSWORD: "wrong-password" };

const registry = fixtureRegistry("http://127.0.0.1:9");
const makeRouter = () =>
  new Router({
    registry,
    budgets: new Budgets(new Map([...registry.providers])),
    log: { call: () => undefined, event: () => undefined },
    env: {},
  });
const healthy = (): ProbeRow[] =>
  [...registry.models.values()].map((m) => ({
    model: m.ref,
    provider: m.provider,
    family: m.family,
    status: "healthy",
    toolCall: true,
    ms: 1,
  }));

function fakes(order: string[], over: Partial<PreflightDeps> = {}): PreflightDeps {
  return {
    router: () => {
      order.push("router");
      return makeRouter();
    },
    loadRegistry: () => registry,
    probe: () => {
      order.push("probe");
      return Promise.resolve(healthy());
    },
    missingTools: () => Promise.resolve([]),
    githubCheck: () => Promise.resolve({ ok: false, note: "gh not logged in (fake)" }),
    install: (_t, sunset) => {
      order.push(`install:${sunset}`);
      return Promise.resolve({ ok: true, log: "installed" });
    },
    potato: () => {
      order.push("potato");
      return Promise.resolve({ ok: true, checked: true, environment: "non-production" });
    },
    baseline: () => {
      order.push("baseline");
      return Promise.resolve({
        ...emptyBaseline("abc"),
        testCount: 7,
        passing: 7,
        lintCount: 3,
        sections: { screens: { pages: 2 }, sunset: { lint: 3 } },
      });
    },
    ...over,
  };
}

let fx: LineFixture | undefined;
const temp: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  await fx?.cleanup();
  fx = undefined;
  for (const d of temp.splice(0)) rmSync(d, { recursive: true, force: true });
});

const open = (f: LineFixture) => f.store.loadState().questions.filter((q) => q.answer === undefined);

describe("preflight (M14.T01)", () => {
  it("runs every step in order and writes baseline.json and AGENTS.md", async () => {
    fx = await lineFixture({ env: { ...POTATO, ENV: "dev", ...SUNSET } });
    const order: string[] = [];
    const station = createPreflightStation(fakes(order));
    const result = await station.run(fx.ctx);
    expect(result.ok, result.note).toBe(true);
    expect(station.ran).toEqual([...PREFLIGHT_STEPS]);
    expect(order).toEqual(["router", "probe", "install:on", "potato", "baseline"]);
    const baseline = JSON.parse(readFileSync(path.join(fx.store.dir, "baseline.json"), "utf8")) as {
      testCount: number;
      lintCount: number;
      sections: Record<string, unknown>;
    };
    expect(baseline.testCount).toBe(7);
    expect(baseline.lintCount).toBe(3);
    expect(baseline.sections).toHaveProperty("screens");
    expect(readFileSync(path.join(fx.store.dir, "map.md"), "utf8")).toContain("# Repo map");
    expect(readFileSync(path.join(fx.store.target, "AGENTS.md"), "utf8")).toContain("factory:start");
    expect(open(fx)).toEqual([]);
  });

  it("a missing gate tool is a case (c) question that stops the run", async () => {
    fx = await lineFixture({ env: {} });
    const result = await createPreflightStation(
      fakes([], { missingTools: () => Promise.resolve(["gitleaks"]) }),
    ).run(fx.ctx);
    expect(result.ok).toBe(false);
    expect(open(fx).map((q) => [q.reason, q.text])).toEqual([
      ["missing-secret", "missing tool(s): gitleaks"],
    ]);
  });

  it("a pool with no healthy tool-calling model stops the run", async () => {
    fx = await lineFixture({ env: {} });
    const rows = healthy().map((r) =>
      r.model === "f1@pf" ? { ...r, status: "no tool-calling" as const, toolCall: false } : r,
    );
    const result = await createPreflightStation(fakes([], { probe: () => Promise.resolve(rows) })).run(
      fx.ctx,
    );
    expect(result.ok).toBe(false);
    expect(result.note).toMatch(/fast/);
  });
});

describe("Anthropic refused (M14.T02)", () => {
  it("refuses a models.yaml with an Anthropic endpoint before any model call", async () => {
    fx = await lineFixture({ env: {} });
    const dir = mkdtempSync(path.join(os.tmpdir(), "factory-models-"));
    temp.push(dir);
    const file = path.join(dir, "models.yaml");
    writeFileSync(
      file,
      [
        "providers:",
        "  bad: { baseUrl: 'https://api.anthropic.com/v1', keyEnv: GEMINI_API_KEY, rpm: 1, rpd: 1, tpm: 1, maxPromptTokens: 1000 }",
        "models: []",
        "pools: {}",
      ].join("\n"),
    );
    const order: string[] = [];
    const deps = fakes(order);
    delete deps.loadRegistry;
    const result = await createPreflightStation({ ...deps, modelsFile: file }).run(fx.ctx);
    expect(result.ok).toBe(false);
    expect(result.note).toMatch(/Anthropic/);
    expect(order).toEqual([]); // no router, no probe, nothing after
    expect(fx.events.countBy()["preflight.refused"]).toBe(1);
  });
});

describe("github note", () => {
  it("records a non-fatal gh note and keeps going", async () => {
    fx = await lineFixture({ env: { ...POTATO, ENV: "dev", ...SUNSET } });
    const order: string[] = [];
    const result = await createPreflightStation(fakes(order)).run(fx.ctx);
    expect(result.ok).toBe(true);
    expect(order).toContain("baseline");
    expect(readFileSync(path.join(fx.store.logsDir, "github.json"), "utf8")).toContain(
      "gh not logged in (fake)",
    );
  });
});

describe("registry 401 (M14.T03)", () => {
  it("raises a case (c) question `registry 401` and stops", async () => {
    const reg = await startFakeRegistry({ name: "ci-readonly", password: "the-right-one" });
    try {
      fx = await lineFixture({ env: SUNSET });
      const userConfig = mkdtempSync(path.join(os.tmpdir(), "factory-npmrc-"));
      temp.push(userConfig);
      const order: string[] = [];
      const result = await createPreflightStation(
        fakes(order, {
          install: (t, sunset, config) =>
            defaultInstall(t, sunset, config, {
              env: { NPM_THERIXAI_REGISTRY: reg.url, npm_config_userconfig: path.join(userConfig, ".npmrc") },
            }),
        }),
      ).run(fx.ctx);
      expect(result.ok).toBe(false);
      expect(result.note).toBe("registry 401");
      expect(open(fx).map((q) => [q.reason, q.text])).toEqual([["missing-secret", "registry 401"]]);
      expect(order).not.toContain("baseline");
      expect(reg.requests.some((r) => r.startsWith("PUT /-/user/"))).toBe(true);
    } finally {
      await reg.close();
    }
  });
});

describe("Potato credentials (M14.T04)", () => {
  it("production credentials raise a case (c) question (AUTH-09)", async () => {
    fx = await lineFixture({ env: { ...POTATO, ENV: "prod" } });
    const deps = fakes([]);
    delete deps.potato; // the real M05 check refuses ENV=prod before any call
    const result = await createPreflightStation(deps).run(fx.ctx);
    expect(result.ok).toBe(false);
    expect(open(fx)[0]?.text).toMatch(/Potato credentials: ENV is prod/);
  });

  it("missing credentials raise a case (c) question", async () => {
    fx = await lineFixture({ env: { ...POTATO, ENV: "dev" } });
    const result = await createPreflightStation(
      fakes([], {
        potato: () =>
          Promise.resolve({
            ok: false,
            checked: false,
            environment: "non-production",
            error: "Missing POTATO_CLIENT_SECRET in .env.",
          }),
      }),
    ).run(fx.ctx);
    expect(result.ok).toBe(false);
    expect(open(fx).map((q) => q.reason)).toEqual(["missing-secret"]);
  });
});

describe("services off (M14.T21)", () => {
  it("skips their checks, writes services.json and the report head, and passes", async () => {
    fx = await lineFixture({ env: {}, factory: { services: { potato: "off", sunset: "off" } } });
    const order: string[] = [];
    const result = await createPreflightStation(fakes(order)).run(fx.ctx);
    expect(result.ok, result.note).toBe(true);
    expect(order).toEqual(["router", "probe", "install:off", "baseline"]);
    const services = JSON.parse(readFileSync(path.join(fx.store.dir, "logs", "services.json"), "utf8")) as {
      potato: string;
      sunset: string;
    };
    expect(services).toMatchObject({ potato: "off", sunset: "off" });
    const report = readFileSync(path.join(fx.store.dir, "RUN_REPORT.md"), "utf8");
    expect(report.split("\n").slice(0, 6).join("\n")).toMatch(/Potato: off[\s\S]*Sunset UI: off/);
  });

  it("sunset: on with no account stops the run naming the missing vars", async () => {
    // No ~/.npmrc token either: point npm's user config at a file that does not exist.
    vi.stubEnv("NPM_CONFIG_USERCONFIG", path.join(os.tmpdir(), "factory-no-npmrc"));
    fx = await lineFixture({ env: {}, factory: { services: { sunset: "on", potato: "off" } } });
    const order: string[] = [];
    const result = await createPreflightStation(fakes(order)).run(fx.ctx);
    expect(result.ok).toBe(false);
    expect(result.note).toMatch(/NPM_THERIXAI_USERNAME, NPM_THERIXAI_PASSWORD/);
    expect(order).toEqual([]);
    expect(existsSync(path.join(fx.store.dir, "logs", "services.json"))).toBe(true);
  });
});
