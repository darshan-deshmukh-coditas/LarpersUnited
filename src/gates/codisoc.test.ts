// M09.07 / M09.08 gate side: the Codisoc gate runs on a Codisoc target and is skipped on any other.
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { gateFixture, type GateFixture } from "../../test/support/gate-fixture.js";
import { emptyBaseline } from "./baseline-schema.js";
import {
  BACKEND_PERMISSIONS,
  CODISOC_SECTION,
  captureCodisocBaseline,
  codisocGate,
  FRONTEND_PERMISSIONS,
} from "./codisoc.js";
import { GateRegistry } from "./gate.js";
import { registerBuiltinGates, registerCodisocGate } from "./index.js";

let codisoc: GateFixture;
let sample: GateFixture;

beforeAll(async () => {
  codisoc = await gateFixture("codisoc-app", { deps: "none" });
  sample = await gateFixture("sample-app", { deps: "none" });
});
afterAll(async () => {
  await codisoc.cleanup();
  await sample.cleanup();
});

async function run(edits: Record<string, string | null>, withBaseline = true) {
  const baseline = emptyBaseline(codisoc.repo.sha);
  if (withBaseline) baseline.sections[CODISOC_SECTION] = await captureCodisocBaseline(codisoc.repo.dir);
  const input = await codisoc.attempt(edits, { baseline });
  return codisocGate.run({ ...input, previous: [] });
}

const AUDIT = "apps/backend/src/feature-modules/audit";

describe("the codisoc gate on a non-Codisoc target", () => {
  it("is skipped, even when the card holds code the Codisoc rules would flag", async () => {
    const input = await sample.attempt({ "server/app.ts": "await sequelize.query('x' + y);\n" });
    const result = await codisocGate.run({ ...input, previous: [] });
    expect(result).toMatchObject({ ok: true });
    expect(result.log).toMatch(/skipped, the target is not a Codisoc repo/);
  });

  it("records no baseline section off Codisoc", async () => {
    expect(await captureCodisocBaseline(sample.repo.dir)).toBeUndefined();
  });

  it("is registered like the Sunset gates: only when asked, and only once", () => {
    const registry = new GateRegistry();
    registerBuiltinGates(registry);
    expect(registry.names()).not.toContain("codisoc");
    registerCodisocGate(registry);
    registerCodisocGate(registry);
    expect(registry.names().filter((name) => name === "codisoc")).toHaveLength(1);
  });
});

describe("the codisoc gate on a Codisoc target", () => {
  it("records the legacy boundary violation in the baseline", async () => {
    expect(await captureCodisocBaseline(codisoc.repo.dir)).toEqual({
      depcruise: [
        {
          from: `src/feature-modules/audit/legacy.service.js`,
          to: "src/feature-modules/user/user.repo.js",
          rule: "no-cross-module-repo-or-schema",
        },
      ],
    });
  });

  it("passes a clean change, and a change that leaves the legacy violation alone", async () => {
    const result = await run({
      [`${AUDIT}/audit.service.js`]:
        'import { getUserById } from "../user/user.service.js";\nexport const owner = () => getUserById();\nexport const more = 1;\n',
    });
    expect(result.ok).toBe(true);
    expect(result.log).toMatch(/no new problems \(0 new module-boundary violations\)/);
  });

  it("fails raw SQL built from strings on a line the card added, naming file and line", async () => {
    const result = await run({
      "apps/backend/src/feature-modules/user/user.repo.js":
        'export const findOne = () => ({ id: 1 });\nexport const q = (sequelize, id) => sequelize.query("SELECT " + id);\n',
    });
    expect(result.ok).toBe(false);
    expect(result.log).toMatch(/user\.repo\.js:2 \[codisoc\/raw-sql\]/);
    expect(result.evidence.citations).toEqual([
      { file: "apps/backend/src/feature-modules/user/user.repo.js", line: 2 },
    ]);
  });

  it("does not fail a card for a violation that was already in the file it touched", async () => {
    const legacy = "apps/backend/src/feature-modules/user/legacy.repo.js";
    const text = readFileSync(path.join(codisoc.repo.dir, legacy), "utf8");
    const result = await run({ [legacy]: `${text}export const added = 1;\n` });
    expect(result.ok).toBe(true);
    // but the same mistake on a line the card adds does fail
    const worse = await run({
      [legacy]: `${text}export const q2 = (sequelize, id) => sequelize.query("SELECT " + id);\n`,
    });
    expect(worse.ok).toBe(false);
    expect(worse.log).toMatch(/legacy\.repo\.js:3 \[codisoc\/raw-sql\]/);
  });

  it("fails a new cross-module repo import but not the baselined one", async () => {
    const result = await run({
      [`${AUDIT}/audit.export.js`]:
        'import { findOne } from "../user/user.repo.js";\nexport const x = findOne;\n',
    });
    expect(result.ok).toBe(false);
    expect(result.log).toMatch(/1 new problem/);
    expect(result.log).toMatch(
      /\[codisoc\/depcruise\] src\/feature-modules\/audit\/audit\.export\.js imports .*user\.repo\.js/,
    );
    expect(result.log).not.toMatch(/legacy\.service/);
  });

  it("fails a new it.only and an unlimited eslint-disable", async () => {
    const result = await run({
      "apps/frontend/src/risk.test.ts":
        "import { it, expect } from 'vitest';\nit.only('x', () => { expect(1).toBe(1); });\n",
      "apps/frontend/src/risk.ts": "/* eslint-disable */\nexport const a = 1;\n",
    });
    expect(result.ok).toBe(false);
    expect(result.log).toMatch(/risk\.test\.ts:2 \[vitest\/no-focused-tests\]/);
    expect(result.log).toMatch(/risk\.ts:1 \[eslint-comments\/no-unlimited-disable\]/);
  });

  it("fails a new RTK endpoint with no tags and a Zod schema without .strict()", async () => {
    const result = await run({
      "apps/frontend/src/features/Risk/risk.api.ts":
        "export const api = baseApi.injectEndpoints({ endpoints: (builder) => ({\n  list: builder.query<Item[], void>({ query: () => '/items' }),\n}) });\n",
      [`${AUDIT}/audit.type.ts`]: "export const Z = z.object({ a: z.string() });\n",
    });
    expect(result.ok).toBe(false);
    expect(result.log).toMatch(/\[codisoc\/rtk-tags\]/);
    expect(result.log).toMatch(/\[codisoc\/zod-strict\]/);
  });

  it("fails when the permission keys of the backend and the frontend drift apart", async () => {
    const result = await run({
      [BACKEND_PERMISSIONS]:
        'export const M3_PERMISSIONS = {\n  CREATE_RISK: "risk:create",\n  READ_RISK: "risk:read",\n  APPROVE_RISK: "risk:approve",\n};\n',
    });
    expect(result.ok).toBe(false);
    expect(result.log).toMatch(/\[codisoc\/permission-keys\]/);
    expect(result.log).toMatch(/APPROVE_RISK=risk:approve/);
  });

  it("passes a permission change made on both sides", async () => {
    const result = await run({
      [BACKEND_PERMISSIONS]:
        'export const M3_PERMISSIONS = {\n  CREATE_RISK: "risk:create",\n  READ_RISK: "risk:read",\n  APPROVE_RISK: "risk:approve",\n};\n',
      [FRONTEND_PERMISSIONS]:
        'export const PERMISSIONS = {\n  CREATE_RISK: "risk:create",\n  READ_RISK: "risk:read",\n  APPROVE_RISK: "risk:approve",\n};\n',
    });
    expect(result.ok).toBe(true);
  });

  it("fails a file that was clean and is no longer formatted, but leaves legacy unformatted files alone", async () => {
    const result = await run({
      "apps/frontend/src/config/permissions.ts":
        'export const PERMISSIONS = {\n    CREATE_RISK: "risk:create",\n  READ_RISK: "risk:read",\n};\n',
    });
    expect(result.ok).toBe(false);
    expect(result.log).toMatch(/permissions\.ts:1 \[codisoc\/prettier\]/);
    // legacy.repo.js uses double quotes and is clean under the default config; an unformatted
    // new file with the same content style is judged by prettier, not by taste
    const clean = await run({ "apps/frontend/src/new.ts": "export const a = 1;\n" });
    expect(clean.ok).toBe(true);
  });

  it("skips the module-boundary check when no baseline was recorded", async () => {
    const result = await run(
      {
        [`${AUDIT}/audit.export.js`]:
          'import { findOne } from "../user/user.repo.js";\nexport const x = findOne;\n',
      },
      false,
    );
    expect(result.ok).toBe(true);
    expect(result.log).toMatch(/no module-boundary baseline recorded: skipped/);
  });
});
