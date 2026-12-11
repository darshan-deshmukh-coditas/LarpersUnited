import { existsSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { managerFixture, type ManagerFixture } from "../../test/support/manager-fixture.js";
import { applyFixturePatch, fixtureSpecText } from "../../test/support/problem-fixture.js";
import { createFixer } from "../agents/fixer.js";
import { emptyBaseline } from "../gates/baseline-schema.js";
import { removeVault, vaultDir, vaultSources, writeVault, type VaultInput } from "../gates/sealed-tests.js";
import type { RunningApp } from "../harness/app-runner.js";
import type { LoginOutcome } from "../harness/login.spec.js";
import type { LoginStub } from "../harness/login-target.js";
import { cleanMessage, createIntegrationStation, type IntegrationDeps } from "./integration.js";
import type { LoginDeps } from "./login.js";
import { git } from "./git.js";

const LONG = 240_000;
const json = (value: unknown): { content: string } => ({ content: JSON.stringify(value) });

const filterTest = (note = ""): string =>
  [
    `import request from "supertest";`,
    `import { describe, expect, it } from "vitest";`,
    `import { createApp } from "../../server/app.js";`,
    `describe("AC-4", () => {`,
    `  it("narrows the list to matching items", async () => {`,
    `    const res = await request(createApp()).get("/api/items?q=alp");`,
    `    expect(res.body.items, "the filter should narrow the list${note}").toHaveLength(1);`,
    `  });`,
    `});`,
  ].join("\n");

const SEALED: VaultInput = { path: "api/filter.test.ts", criteria: ["AC-4"], content: filterTest() };

let fx: ManagerFixture | undefined;
let extra: string[] = [];
afterEach(async () => {
  await fx?.cleanup();
  for (const dir of extra) rmSync(dir, { recursive: true, force: true });
  extra = [];
  fx = undefined;
});

interface Setup {
  fx: ManagerFixture;
  vault: string;
  root: string;
  vaultRoot: string;
}

/** A run on the sample app: SPEC.md, a baseline of 2 tests, a sealed vault and a `factory/<runId>` branch. */
async function setup(
  options: { vault?: VaultInput[]; change?: (dir: string) => Promise<void> | void } = {},
): Promise<Setup> {
  const f = await managerFixture({ deps: "link", services: { potato: "off", sunset: "off" } });
  fx = f;
  const tag = `${String(process.pid)}-${f.store.runId}`;
  const vaultRoot = path.join(os.tmpdir(), `factory-int-vault-${tag}`);
  const root = path.join(os.tmpdir(), `factory-int-copies-${tag}`);
  extra.push(vaultRoot, root);
  f.store.writeText("SPEC.md", fixtureSpecText());
  f.store.writeText(
    "baseline.json",
    JSON.stringify({
      ...emptyBaseline(f.repo.sha),
      testCount: 2,
      passing: 2,
      commands: { test: "npm test" },
    }),
  );
  writeVault(f.store.runId, options.vault ?? [SEALED], { root: vaultRoot });
  const dir = f.repo.dir;
  await git(dir, ["checkout", "-q", "-b", `factory/${f.store.runId}`]);
  await options.change?.(dir);
  await git(dir, ["add", "-A"]);
  await git(dir, [
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@t",
    "commit",
    "-q",
    "--allow-empty",
    "-m",
    "branch work",
  ]);
  await git(dir, ["checkout", "-q", "main"]);
  return { fx: f, vault: vaultDir(f.store.runId, { root: vaultRoot }), root, vaultRoot };
}

const station = (
  s: Setup,
  fixer: IntegrationDeps["fixer"] = createFixer({
    router: s.fx.router,
    store: s.fx.store,
    budgetTokens: 50_000,
  }),
) => createIntegrationStation({ fixer, vault: { root: s.vaultRoot }, root: s.root });

describe("integration station (M08.07, M08.08)", () => {
  it(
    "M08.T08 runs in a copy under var/integration/<runId>/ and leaves the target and the copy clean",
    async () => {
      const s = await setup({ change: applyFixturePatch });
      const result = await station(s).run(s.fx.ctx);
      expect(result.ok, result.note).toBe(true);
      expect(result.counts).toEqual({ baseline: 2, now: 2 });
      expect(result.failures).toEqual([]);

      const dir = s.fx.repo.dir;
      expect((await git(dir, ["status", "--porcelain"])).trim()).toBe("");
      expect(existsSync(path.join(dir, ".sealed"))).toBe(false);
      expect(existsSync(path.join(dir, "vitest.sealed.config.ts"))).toBe(false);
      expect(existsSync(path.join(s.root, s.fx.store.runId, "1"))).toBe(false);
      expect((await git(dir, ["worktree", "list"])).trim().split("\n")).toHaveLength(1);

      const event = s.fx.events.tail(20).find((e) => e.type === "integration.result");
      expect(event?.data).toMatchObject({
        passing: 3,
        total: 3,
        sealed: { passing: 1, total: 1 },
        regression: { passing: 2, total: 2 },
      });
    },
    LONG,
  );

  it(
    "M08.T09 fails with counts.now < counts.baseline when a regression test was deleted on the branch",
    async () => {
      const s = await setup({
        change: async (dir) => {
          await applyFixturePatch(dir);
          rmSync(path.join(dir, "server", "app.test.ts"));
        },
      });
      const result = await station(s, {
        fromFailures: () => Promise.resolve([]),
      }).run(s.fx.ctx);
      expect(result.ok).toBe(false);
      expect(result.next).toBe("build");
      expect(result.counts.now).toBeLessThan(result.counts.baseline);
      expect(result.failures.map((f) => f.test)).toContain("test count");
    },
    LONG,
  );

  it(
    "M08.T10 failure messages carry the assertion, masked and truncated, and none of the test source",
    async () => {
      const source = filterTest(" Bearer abcdef0123456789");
      const s = await setup({ vault: [{ ...SEALED, content: source }] });
      const result = await station(s, { fromFailures: () => Promise.resolve([]) }).run(s.fx.ctx);
      expect(result.ok).toBe(false);
      const [failure] = result.failures;
      expect(failure).toMatchObject({ source: "sealed", test: "AC-4 > narrows the list to matching items" });
      expect(failure?.message).toMatch(/the filter should narrow the list/);
      expect(failure?.message).toMatch(/length of 1/);
      expect(failure?.message).not.toContain("abcdef0123456789"); // masked
      expect(failure?.message.split("\n").length).toBeLessThanOrEqual(17); // truncated
      for (const text of vaultSources(s.vault)) {
        for (const line of text
          .split("\n")
          .map((l) => l.trim())
          .filter((l) => l.length >= 15)) {
          expect(failure?.message, line).not.toContain(line);
        }
      }
      expect(failure?.message).not.toContain(".sealed");
      expect(failure?.message).not.toMatch(/^\s*at /m);
    },
    LONG,
  );

  it(
    "M08.T11 failures go to fixer.fromFailures; the fix cards are kind fix with the criterion IDs and hold no vault path or test source",
    async () => {
      const s = await setup();
      s.fx.llm.script(
        "a1",
        json({
          cards: [
            {
              id: "F-1",
              title: "Make GET /api/items honour q",
              criteria: ["AC-4"],
              layers: ["route"],
              allowedFiles: ["server/app.ts"],
              targetSymbols: ["createApp"],
              failures: [1],
            },
          ],
        }),
      );
      const result = await station(s).run(s.fx.ctx);
      expect(result).toMatchObject({ ok: false, next: "build" });
      expect(result.cards).toHaveLength(1);
      const [card] = result.cards;
      expect(card).toMatchObject({ kind: "fix", criteria: ["AC-4"] });

      // written through the run store, queued, and announced
      expect(readdirSync(path.join(s.fx.store.dir, "cards"))).toContain("F-1.json");
      expect(s.fx.store.loadState().cards["F-1"]).toEqual({ status: "queued", attempts: 0 });
      expect(s.fx.events.tail(30).some((e) => e.type === "fix.created" && e.cardId === undefined)).toBe(true);

      const everything = JSON.stringify([result.cards, s.fx.llm.requests.map((r) => r.body["messages"])]);
      expect(everything).not.toContain(s.vaultRoot);
      expect(everything).not.toContain("var/vault");
      expect(everything).not.toContain("api/filter.test.ts");
      for (const text of vaultSources(s.vault)) {
        for (const line of text
          .split("\n")
          .map((l) => l.trim())
          .filter((l) => l.length >= 15)) {
          expect(everything, line).not.toContain(line.replaceAll('"', '\\"'));
        }
      }
      removeVault(s.vault);
    },
    LONG,
  );

  describe("sign-in tests", () => {
    const LOGIN: VaultInput = {
      path: "login/login.spec.ts",
      criteria: ["AC-2"],
      content: "// the 7 login tests",
      source: "login",
    };
    const ENV = {
      POTATO_CLIENT_ID: "stub-1",
      POTATO_CLIENT_SECRET: "secret",
      POTATO_REDIRECT_URI: "http://localhost/auth/callback",
      POTATO_BASE_URL: "http://localhost:1",
    };

    function fakes(outcomes: LoginOutcome[], options: { appFails?: boolean } = {}) {
      const stubStop = vi.fn(() => Promise.resolve());
      const appStop = vi.fn(() => Promise.resolve());
      const stub = { stub: { stop: stubStop }, env: ENV } as unknown as LoginStub;
      const startStub = vi.fn<LoginDeps["startStub"]>(() => Promise.resolve(stub));
      const run = vi.fn<LoginDeps["run"]>(() => Promise.resolve(outcomes));
      const startApp = vi.fn<NonNullable<IntegrationDeps["startApp"]>>((_dir, _ctx, opts) =>
        options.appFails === true
          ? Promise.reject(new Error("app did not start"))
          : Promise.resolve({
              baseUrl: `http://localhost:${String(opts?.port)}`,
              apiUrl: `http://localhost:${String(opts?.port)}`,
              port: opts?.port ?? 0,
              logTail: () => "",
              stop: appStop,
            } satisfies RunningApp),
      );
      const login: LoginDeps = { startStub, run };
      return { login, startStub, run, startApp, stubStop, appStop };
    }

    const outcome = (n: number, ok: boolean): LoginOutcome => ({
      n,
      name: `test ${String(n)}`,
      rules: ["AUTH-02"],
      ok,
      ...(ok ? {} : { failure: { rule: "AUTH-02", expected: "a state check", observed: "no state check" } }),
    });

    it(
      "starts the stub on the app's port, gives the app its POTATO env, and turns a failed test into a login failure with the sign-in criteria",
      async () => {
        const s = await setup({ vault: [SEALED, LOGIN], change: applyFixturePatch });
        const f = fakes([outcome(1, true), outcome(2, false)]);
        const seen: unknown[] = [];
        const result = await createIntegrationStation({
          fixer: {
            fromFailures: (failures) => {
              seen.push(failures);
              return Promise.resolve([]);
            },
          },
          vault: { root: s.vaultRoot },
          root: s.root,
          startApp: f.startApp,
          login: f.login,
        }).run(s.fx.ctx);

        const options = f.startApp.mock.calls[0]?.[2] as { port: number; env: unknown };
        expect(options.env).toEqual(ENV);
        expect(f.startStub).toHaveBeenCalledWith(`http://localhost:${String(options.port)}`, {
          loginStartPath: "/auth/login",
          callbackPath: "/auth/callback",
        });
        expect(f.run.mock.calls[0]?.[0]).toMatchObject({
          baseUrl: `http://localhost:${String(options.port)}`,
        });

        expect(result.failures).toEqual([
          {
            source: "login",
            test: "sign-in test 2 (AUTH-02)",
            message: "Expected a state check; observed no state check.",
            criteria: ["AC-2"],
          },
        ]);
        expect(seen).toEqual([
          [
            {
              testName: "sign-in test 2 (AUTH-02)",
              message: expect.any(String) as string,
              criteria: ["AC-2"],
            },
          ],
        ]);
        expect(s.fx.events.tail(30).find((e) => e.type === "integration.login")?.data).toEqual({
          passed: 1,
          total: 2,
        });
        expect(f.appStop).toHaveBeenCalled();
        expect(f.stubStop).toHaveBeenCalled();
      },
      LONG,
    );

    it(
      "does not fail the run when the app cannot start, and still stops the stub",
      async () => {
        const s = await setup({ vault: [SEALED, LOGIN], change: applyFixturePatch });
        const f = fakes([], { appFails: true });
        const result = await createIntegrationStation({
          fixer: { fromFailures: () => Promise.resolve([]) },
          vault: { root: s.vaultRoot },
          root: s.root,
          startApp: f.startApp,
          login: f.login,
        }).run(s.fx.ctx);
        expect(f.run).not.toHaveBeenCalled();
        expect(result.failures.filter((x) => x.source === "login")).toEqual([]);
        const types = s.fx.events.tail(30).map((e) => e.type);
        expect(types).toContain("integration.app-failed");
        expect(types).toContain("integration.note");
        expect(f.stubStop).toHaveBeenCalled();
      },
      LONG,
    );

    it(
      "leaves the login file alone when no login deps are given",
      async () => {
        const s = await setup({ vault: [SEALED, LOGIN], change: applyFixturePatch });
        const startApp = vi.fn<NonNullable<IntegrationDeps["startApp"]>>();
        const result = await createIntegrationStation({
          fixer: { fromFailures: () => Promise.resolve([]) },
          vault: { root: s.vaultRoot },
          root: s.root,
          startApp,
        }).run(s.fx.ctx);
        expect(startApp).not.toHaveBeenCalled();
        expect(result.ok, result.note).toBe(true);
      },
      LONG,
    );
  });

  it(
    "stops without running anything when a vault file no longer matches its hash",
    async () => {
      const s = await setup();
      const file = path.join(s.vault, "api", "filter.test.ts");
      const { chmodSync, writeFileSync } = await import("node:fs");
      chmodSync(file, 0o644);
      writeFileSync(file, "// tampered");
      const result = await station(s).run(s.fx.ctx);
      expect(result.ok).toBe(false);
      expect(result.note).toContain("changed after it was sealed");
      expect(s.fx.events.tail(10).map((e) => e.type)).toContain("integration.blocked");
    },
    LONG,
  );
});

describe("cleanMessage", () => {
  it("drops stack frames, code frames and lines copied from the test source", () => {
    const source = "    expect(res.body.items).toHaveLength(1);\n";
    const raw = [
      "AssertionError: expected [] to have a length of 1 but got 0",
      "  > 12|     expect(res.body.items).toHaveLength(1);",
      "    at C:/x/.sealed/api/a.test.ts:12:5",
      "expect(res.body.items).toHaveLength(1);",
      "Bearer abcdefgh12345678",
    ].join("\n");
    const out = cleanMessage(raw, [source], os.tmpdir());
    expect(out).toContain("expected [] to have a length of 1 but got 0");
    expect(out).not.toContain("toHaveLength(1);");
    expect(out).not.toContain("sealed");
    expect(out).not.toContain("abcdefgh12345678");
  });
});
