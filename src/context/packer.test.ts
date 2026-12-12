import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fixturePath } from "../../test/support/paths.js";
import { FIXTURE_RULES } from "../../test/support/rules-fixture.js";
import type { Card } from "../core/schemas.js";
import { renderSpecMd } from "../agents/spec-doc.js";
import { ITEMS_SPEC } from "../../test/support/items-spec.js";
import { hooks, resetHooks } from "../orchestrator/hooks.js";
import type { Worktree } from "../orchestrator/git.js";
import { installPacker, specContext } from "./index.js";
import type { ModelEntry } from "../router/models.js";
import {
  MAX_FAILURE_LINES,
  nearestPatternFile,
  pack,
  PART_NAMES,
  sessionBudget,
  writePromptSnapshot,
  type PackOptions,
} from "./packer.js";
import { buildRepoMap, type RepoMap } from "./repo-map.js";
import type { RuleCard } from "../rules/types.js";

const ROOT = fixturePath("codisoc-mini");
const PKG = fixturePath("sunset-pkg");
const BE = "apps/backend/src/modules";
const FE = "apps/frontend/src/features/Projects";

const model = (context: number, id = "m1"): ModelEntry => ({
  ref: `${id}@p`,
  id,
  provider: "p",
  family: "f",
  context,
  caps: { tools: true, vision: false, toolChoice: false, jsonMode: false },
});
const SMALL = model(32_000);
const MEDIUM = model(100_000);

const card = (over: Partial<Card> = {}): Card => ({
  id: "C1",
  title: "Add a user search route",
  kind: "build",
  criteria: ["AC-1"],
  layers: ["route"],
  allowedFiles: [`${BE}/users/users.route.ts`],
  targetSymbols: [`${BE}/users/users.route.ts#usersRouter`],
  ruleIds: [],
  testCommand: "npm test",
  dependsOn: [],
  priority: 1,
  contextTier: "S",
  ...over,
});

let map: RepoMap;
let cacheDir: string;
let base: PackOptions;

beforeAll(async () => {
  cacheDir = mkdtempSync(path.join(os.tmpdir(), "factory-packer-"));
  map = await buildRepoMap(ROOT, { cacheDir });
  base = { root: ROOT, map, sunsetPackageDir: PKG, secrets: [], rules: FIXTURE_RULES };
});
afterAll(() => {
  rmSync(cacheDir, { recursive: true, force: true });
});

const fitted = (outcome: ReturnType<typeof pack>) => {
  if (!outcome.fits) throw new Error(`did not fit: ${outcome.reason}`);
  return outcome;
};
const partText = (outcome: ReturnType<typeof pack>, name: string): string =>
  outcome.parts.find((p) => p.name === name)?.text ?? "";

describe("M10.T05 part order", () => {
  it("puts the parts in the §3 order", () => {
    const out = fitted(
      pack(
        card({
          layers: ["page"],
          allowedFiles: [`${FE}/ProjectsPage.tsx`],
          targetSymbols: [],
          sunsetComponents: ["Dialog"],
        }),
        SMALL,
        {
          ...base,
          failureNote: "tests failed",
        },
      ),
    );
    expect(out.parts.map((p) => p.name)).toEqual([...PART_NAMES]);
    const positions = [
      "## Rules",
      "## Card",
      "## Code to change",
      "## Example to copy",
      "## Sunset UI docs",
      "## Last attempt failed",
    ].map((h) => out.prompt.indexOf(h));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });
});

describe("M10.T06 prefix caching", () => {
  it("the prefix is byte-identical for two different cards with the same role and model", () => {
    const a = fitted(pack(card(), SMALL, base));
    const b = fitted(
      pack(
        card({
          id: "C2",
          title: "Other",
          allowedFiles: [`${BE}/projects/projects.service.ts`],
          targetSymbols: [],
        }),
        SMALL,
        base,
      ),
    );
    expect(partText(a, "prefix")).toBe(partText(b, "prefix"));
    expect(partText(a, "prefix")).not.toMatch(/C1|C2|\d{4}-\d{2}-\d{2}/);
    expect(a.prompt.startsWith(partText(a, "prefix"))).toBe(true);
    // A bigger model gets the full role prompt.
    expect(partText(fitted(pack(card(), MEDIUM, base)), "prefix")).not.toBe(partText(a, "prefix"));
  });
});

describe("M10.T07 code by tier", () => {
  it("tier S gets only the target symbols' text", () => {
    const out = fitted(
      pack(card({ allowedFiles: [`${BE}/users/users.service.ts`], targetSymbols: ["getUser"] }), SMALL, base),
    );
    const code = partText(out, "code");
    expect(code).toContain("export async function getUser(");
    expect(code).not.toContain("getAllUsers");
    expect(code).not.toContain("import {");
  });

  it("tier M gets whole target files plus 1-hop neighbours", () => {
    const out = fitted(
      pack(
        card({
          allowedFiles: [`${BE}/users/users.service.ts`],
          targetSymbols: ["getUser"],
          contextTier: "M",
        }),
        MEDIUM,
        base,
      ),
    );
    const code = partText(out, "code");
    expect(code).toContain("getAllUsers");
    expect(code).toContain(`${BE}/users/users.repo.ts (read only)`);
    expect(code).toContain(`${BE}/users/users.route.ts (read only)`);
    expect(code).not.toContain("users.schema.ts");
  });

  it("tier L is rejected for a coder", () => {
    const out = pack(card({ contextTier: "L" }), model(200_000), base);
    expect(out.fits).toBe(false);
    if (!out.fits) expect(out.reason).toMatch(/tier L/);
  });
});

describe("M10.T08 rules", () => {
  it("come from rulesFor(card.layers), a route card has no FE-* rule, capped at 10", () => {
    const out = fitted(pack(card(), SMALL, base));
    const rules = partText(out, "rules");
    expect(rules).toContain("[BE-ROUTE-01]");
    expect(rules).toContain("[TESTS-REQUIRED]");
    expect(rules).not.toMatch(/\[FE-/);
    expect(rules).not.toContain("[BE-REPO-01]");

    const many: RuleCard[] = Array.from({ length: 15 }, (_, i) => ({
      id: `BE-ROUTE-${String(i + 10)}`,
      rule: "A route rule.",
      where: "x",
      checker: "c",
      checkerKind: "reviewer",
      layers: ["route"],
      pack: "backend",
      file: "fixture/backend.md",
    }));
    expect(
      partText(fitted(pack(card(), SMALL, { ...base, rules: many })), "rules").match(/^- \[/gm),
    ).toHaveLength(10);
  });

  it("the planner's ruleIds come first", () => {
    const rules = partText(fitted(pack(card({ ruleIds: ["BE-ROUTE-03"] }), SMALL, base)), "rules");
    expect(rules.indexOf("[BE-ROUTE-03]")).toBeLessThan(rules.indexOf("[BE-ROUTE-01]"));
  });
});

describe("M10.T09 nearest pattern", () => {
  it("inlines the planner's pattern", () => {
    const out = fitted(pack(card({ nearestPattern: `${BE}/projects/projects.route.ts` }), SMALL, base));
    expect(partText(out, "pattern")).toContain("projectsRouter.post(");
  });

  it("with none named, picks the same-kind file with the closest path", () => {
    const c = card({ allowedFiles: [`${BE}/users/users.search.route.ts`], targetSymbols: [] });
    expect(nearestPatternFile(c, map)).toBe(`${BE}/users/users.route.ts`);
    expect(nearestPatternFile(card({ allowedFiles: [`${BE}/users/users.service.ts`] }), map)).toBe(
      `${BE}/projects/projects.service.ts`,
    );
  });

  it("M10.T15 a page card in a repo with no page uses the Sunset registry example", () => {
    const noPages: RepoMap = { ...map, files: map.files.filter((f) => f.kind !== "page") };
    const out = fitted(
      pack(
        card({
          layers: ["page"],
          allowedFiles: ["apps/frontend/src/features/Home/HomePage.tsx"],
          targetSymbols: [],
        }),
        SMALL,
        {
          ...base,
          map: noPages,
        },
      ),
    );
    expect(partText(out, "pattern")).toContain("registry/dashboard-page.json");
  });
});

describe("M10.T10 failure note", () => {
  it("is cut to 5 lines and masked", () => {
    const note = [
      "line 1 token=abc",
      "line 2 Bearer s3cr3tvalue",
      "line 3",
      "line 4",
      "line 5 hunter2-pass",
      "line 6",
      "line 7",
    ].join("\n");
    const out = fitted(pack(card(), SMALL, { ...base, failureNote: note, secrets: ["hunter2-pass"] }));
    const failure = partText(out, "failure");
    expect(failure.split("\n").slice(1)).toHaveLength(MAX_FAILURE_LINES);
    expect(failure).not.toContain("line 6");
    expect(failure).not.toContain("hunter2-pass");
    expect(failure).not.toContain("s3cr3tvalue");
  });
});

describe("M10.T11 over budget", () => {
  it("drops parts in order, then returns fits:false without throwing", () => {
    const tm = card({
      allowedFiles: [`${BE}/users/users.service.ts`],
      targetSymbols: [],
      contextTier: "M",
      nearestPattern: `${BE}/projects/projects.service.ts`,
    });
    const full = fitted(pack(tm, MEDIUM, base));
    expect(full.dropped).toEqual([]);
    const ORDER = ["pattern trimmed to its main symbol", "code neighbours"];
    const seen = new Set<string>();
    // Shrink the window step by step: what gets dropped is always a prefix of the fixed order.
    for (let window = Math.ceil(full.tokens / 0.6); window > 1000; window -= 50) {
      const out = pack(tm, model(window), base);
      if (!out.fits) break;
      expect(out.dropped).toEqual(ORDER.slice(0, out.dropped.length));
      out.dropped.forEach((d) => seen.add(d));
    }
    expect([...seen]).toEqual(ORDER);

    const tiny = pack(tm, model(300), base);
    expect(tiny.fits).toBe(false);
    if (!tiny.fits) expect(tiny.over).toBeGreaterThan(0);
  });
});

describe("M10.T18 session budget", () => {
  it("is 60% of the model's window", () => {
    expect(sessionBudget(SMALL)).toBe(19_200);
    expect(sessionBudget(model(128_000))).toBe(76_800);
  });
});

describe("M10.T20 prompt snapshots", () => {
  it("writes <run>/logs/prompts/<cardId>-<attempt>.json with parts and token counts", () => {
    const runDir = mkdtempSync(path.join(os.tmpdir(), "factory-run-"));
    try {
      const out = pack(card(), SMALL, base);
      const file = writePromptSnapshot(runDir, "C1", 2, out, SMALL.ref);
      expect(file).toBe(path.join(runDir, "logs", "prompts", "C1-2.json"));
      const saved = JSON.parse(readFileSync(file, "utf8")) as {
        tokens: number;
        parts: { name: string; tokens: number }[];
      };
      expect(saved.tokens).toBe(out.tokens);
      expect(saved.parts.map((p) => p.name)).toEqual([...PART_NAMES]);
      expect(saved.parts.every((p) => typeof p.tokens === "number")).toBe(true);
    } finally {
      rmSync(runDir, { recursive: true, force: true });
    }
  });
});

describe("M10.T21 sunset off", () => {
  it("sends no Sunset text and stays within the tier budget", () => {
    const c = card({
      layers: ["page", "overlay"],
      allowedFiles: [`${FE}/ProjectsPage.tsx`],
      targetSymbols: [],
      sunsetComponents: ["Dialog"],
    });
    const out = fitted(pack(c, SMALL, { ...base, services: { sunset: "off", potato: "stub" } }));
    expect(out.prompt).not.toMatch(/sunset/i);
    expect(out.prompt).not.toMatch(/\[UI-/);
    expect(out.tokens).toBeLessThanOrEqual(sessionBudget(SMALL));
  });
});

describe("criteria text and API contract from the run's SPEC.md", () => {
  it("prints the route table on the card when routes are given", () => {
    const out = fitted(
      pack(card(), MEDIUM, {
        ...base,
        criteria: { "AC-1": "Search users by name" },
        routes: [{ method: "GET", path: "/users", request: "?q=", response: "User[]", status: "200" }],
      }),
    );
    expect(out.prompt).toContain("- AC-1: Search users by name");
    expect(out.prompt).toContain("API contract");
    expect(out.prompt).toContain("- GET /users | request: ?q= | response: User[] | status: 200");
  });

  it("installPacker reads <runDir>/SPEC.md lazily and passes criteria text and routes", async () => {
    const runDir = mkdtempSync(path.join(os.tmpdir(), "factory-run-"));
    try {
      installPacker({ runDir, map, sunsetPackageDir: PKG, rules: FIXTURE_RULES });
      // SPEC.md is written after the packer is installed, as in line.ts.
      writeFileSync(path.join(runDir, "SPEC.md"), renderSpecMd(ITEMS_SPEC));
      expect(specContext(runDir).criteria?.["AC-1"]).toBe(ITEMS_SPEC.criteria[0]?.text);
      const worktree = { dir: ROOT, target: ROOT } as unknown as Worktree;
      const c = card({ criteria: ITEMS_SPEC.criteria.map((x) => x.id) });
      const result = await hooks.pack(c, MEDIUM, { notes: [], attempt: 1, worktree });
      expect(result.fits).toBe(true);
      const prompt = result.fits ? result.prompt : "";
      for (const criterion of ITEMS_SPEC.criteria)
        expect(prompt).toContain(`- ${criterion.id}: ${criterion.text}`);
      const route = ITEMS_SPEC.api.routes[0];
      if (route) {
        expect(prompt).toContain("API contract");
        expect(prompt).toContain(`- ${route.method} ${route.path}`);
      }
    } finally {
      resetHooks();
      rmSync(runDir, { recursive: true, force: true });
    }
  });

  it("specContext gives nothing when SPEC.md is missing", () => {
    expect(specContext(path.join(os.tmpdir(), "no-such-run-dir-xyz"))).toEqual({});
  });
});
