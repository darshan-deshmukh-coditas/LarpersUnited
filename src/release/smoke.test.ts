// M12.T09: the smoke test reports each check by name (spec §2 station 9).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startHealthServer, type HealthServer } from "../../test/support/health-server.js";
import { keyJourneys, smoke } from "./smoke.js";
import { JOURNEYS_MD } from "./deploy.js";

let server: HealthServer;
let dir: string;
beforeAll(async () => {
  server = await startHealthServer({ "/": 200, "/items": 200, "/broken": 500 });
  dir = mkdtempSync(path.join(os.tmpdir(), "factory-smoke-"));
});
afterAll(async () => {
  await server.stop();
  rmSync(dir, { recursive: true, force: true });
});

describe("M12.T09 smoke", () => {
  it("passes when health and every key page answer 200, naming each check", async () => {
    server.status = 200;
    const result = await smoke(server.url, { healthPath: "/health", pages: ["/", "/items"] });
    expect(result.ok).toBe(true);
    expect(result.checks.map((c) => c.name)).toEqual(["health /health", "page /", "page /items"]);
  });

  it("gives ok: false with the health check failing when health answers 500", async () => {
    server.status = 500;
    const result = await smoke(server.url, { healthPath: "/health", pages: ["/"] });
    expect(result.ok).toBe(false);
    expect(result.checks).toContainEqual({ name: "health /health", ok: false, detail: "answered 500" });
    expect(result.checks.find((c) => c.name === "page /")?.ok).toBe(true);
    server.status = 200;
  });

  it("fails a key page that does not answer 200", async () => {
    const result = await smoke(server.url, { healthPath: "/health", pages: ["/broken"] });
    expect(result.checks.find((c) => c.name === "page /broken")).toEqual({
      name: "page /broken",
      ok: false,
      detail: "answered 500",
    });
  });

  it("runs the key journeys through the harness with journeysOnly and reports a failed one", async () => {
    let asked: unknown;
    const result = await smoke(server.url, {
      healthPath: "/health",
      pages: [],
      journeys: ["journeys/login.spec.ts"],
      runDir: dir,
      harness: (options) => {
        asked = options;
        return Promise.resolve({
          report: {
            ok: false,
            sections: {
              journeys: { findings: [{ message: 'Journey "login" failed: boom', status: "new" }] },
            },
          },
        });
      },
    });
    expect(asked).toMatchObject({
      baseUrl: server.url,
      journeysOnly: true,
      journeys: ["journeys/login.spec.ts"],
    });
    expect(result.checks.at(-1)).toEqual({
      name: "journeys",
      ok: false,
      detail: 'Journey "login" failed: boom',
    });
  });
});

describe("release key journeys", () => {
  it("picks up the target's primary flow from the shipped rules", () => {
    const folder = path.join(dir, "journeys");
    mkdirSync(folder);
    const journey = path.join(folder, "primary-flow.spec.ts");
    writeFileSync(journey, "");
    expect(keyJourneys(dir, [], JOURNEYS_MD)).toEqual([journey]);
  });

  it("takes configured journeys plus the files JOURNEYS.md lists under Key journeys, keeping only files that exist", () => {
    writeFileSync(path.join(dir, "a.spec.ts"), "");
    writeFileSync(path.join(dir, "b.spec.ts"), "");
    const md = path.join(dir, "JOURNEYS.md");
    writeFileSync(
      md,
      "# Journeys\n\n## Key journeys\n\n- `b.spec.ts`\n- `gone.spec.ts`\n\n## Other\n\n- `c.spec.ts`\n",
    );
    expect(keyJourneys(dir, ["a.spec.ts"], md)).toEqual([
      path.join(dir, "a.spec.ts"),
      path.join(dir, "b.spec.ts"),
    ]);
  });

  it("adds nothing when JOURNEYS.md is not there yet", () => {
    expect(keyJourneys(dir, [], path.join(dir, "missing.md"))).toEqual([]);
  });
});
