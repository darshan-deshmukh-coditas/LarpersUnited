// M09.T01, T12, T13, T19: the rule card loader, `rulesFor`, and which packs load on which target.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isCodisocTarget, loadRules, rulesFor, serializeCards } from "./load.js";
import type { Layer, Pack, RuleCard } from "./types.js";

const made: string[] = [];
afterEach(async () => {
  for (const dir of made.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function tmp(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  made.push(dir);
  return dir;
}

const card = (id: string, pack: Pack, layers: Layer[], extra: Partial<RuleCard> = {}): RuleCard => ({
  id,
  rule: `Rule ${id}.`,
  where: "somewhere",
  checker: "run-checks",
  checkerKind: "gate",
  layers,
  pack,
  file: `${pack}/x.md`,
  ...extra,
});

async function writeRules(root: string, files: Record<string, RuleCard[]>): Promise<void> {
  for (const [file, cards] of Object.entries(files)) {
    const target = path.join(root, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, serializeCards(cards, `# ${file}`));
  }
}

describe("M09.T01 loadRules", () => {
  it("parses every rules/**/*.md into RuleCards and sets the pack from the folder", async () => {
    const root = await tmp("rules-load-");
    await writeRules(root, {
      "backend/route.md": [card("BE-ROUTE-01", "backend", ["route"])],
      "frontend/api.md": [
        card("FE-API-01", "frontend", ["rtk-endpoint"]),
        card("FE-API-02", "frontend", ["rtk-endpoint"]),
      ],
      "coditas/AUTH-POTATO.md": [card("AUTH-01", "coditas", ["auth"], { service: "potato" })],
    });
    await mkdir(path.join(root, "sources"), { recursive: true });
    await writeFile(path.join(root, "sources", "skill.md"), "no cards here\n");
    await writeFile(path.join(root, "REGISTRY.md"), "| table |\n");

    const loaded = loadRules({ root });
    expect(loaded.map((c) => c.id)).toEqual(["AUTH-01", "BE-ROUTE-01", "FE-API-01", "FE-API-02"]);
    const be = loaded.find((c) => c.id === "BE-ROUTE-01");
    expect(be).toMatchObject({
      pack: "backend",
      layers: ["route"],
      checker: "run-checks",
      checkerKind: "gate",
      where: "somewhere",
      rule: "Rule BE-ROUTE-01.",
      file: "backend/route.md",
    });
    expect(loaded.find((c) => c.id === "AUTH-01")?.service).toBe("potato");
  });

  it("names the file and the field when the front-matter is bad", async () => {
    const root = await tmp("rules-bad-");
    await mkdir(path.join(root, "backend"), { recursive: true });
    await writeFile(
      path.join(root, "backend", "bad.md"),
      "---\nid: BE-X-01\nlayers: [route]\nchecker: run-checks\ncheckerKind: nonsense\nwhere: here\n---\nBody.\n",
    );
    expect(() => loadRules({ root })).toThrow(/backend[\\/]bad\.md.*checkerKind/s);
  });

  it("names the file when a layer is unknown, an id repeats, or the yaml is broken", async () => {
    const root = await tmp("rules-bad2-");
    await mkdir(path.join(root, "backend"), { recursive: true });
    const base = (layer: string): string =>
      `---\nid: BE-X-01\nlayers: [${layer}]\nchecker: reviewer\ncheckerKind: reviewer\nwhere: here\n---\nBody.\n`;
    await writeFile(path.join(root, "backend", "a.md"), base("nowhere"));
    expect(() => loadRules({ root })).toThrow(/backend[\\/]a\.md.*layers/s);

    await writeFile(path.join(root, "backend", "a.md"), base("route"));
    await writeFile(path.join(root, "backend", "b.md"), base("route"));
    expect(() => loadRules({ root })).toThrow(/BE-X-01.*(twice|duplicate)/is);

    await writeFile(path.join(root, "backend", "b.md"), "---\nid: [unclosed\n---\nBody.\n");
    expect(() => loadRules({ root })).toThrow(/backend[\\/]b\.md/);
  });

  it("round-trips through serializeCards", async () => {
    const root = await tmp("rules-rt-");
    const cards = [
      card("BE-ROUTE-01", "backend", ["route", "service"], { rule: "Line one.\nLine two." }),
      card("BE-ROUTE-02", "backend", ["any"], { supersededBy: "UI-05", source: "docs-site" }),
    ];
    await writeRules(root, { "backend/route.md": cards });
    const [one, two] = loadRules({ root });
    expect(one).toMatchObject({
      id: "BE-ROUTE-01",
      rule: "Line one.\nLine two.",
      layers: ["route", "service"],
    });
    expect(two).toMatchObject({ supersededBy: "UI-05", source: "docs-site" });
  });
});

describe("M09.T12 rulesFor", () => {
  const cards = [
    card("BE-ROUTE-01", "backend", ["route"]),
    card("BE-SERVICE-01", "backend", ["service", "repo"]),
    card("BE-REPO-01", "backend", ["repo"]),
    card("BE-SCOPE-01", "backend", ["any"]),
    card("FE-API-01", "frontend", ["rtk-endpoint"]),
    card("FE-ANY-01", "frontend", ["any"]),
    card("AUTH-01", "coditas", ["auth", "route"]),
    card("PERF-01", "coditas", ["any"]),
  ];

  it("returns only route, service and any cards of the asked packs, never a frontend card", () => {
    const got = rulesFor(["route", "service"], ["coditas", "backend"], cards).map((c) => c.id);
    expect(got).toEqual(["AUTH-01", "BE-ROUTE-01", "BE-SCOPE-01", "BE-SERVICE-01", "PERF-01"]);
    expect(got).not.toContain("FE-API-01");
    expect(got).not.toContain("FE-ANY-01");
    expect(got).not.toContain("BE-REPO-01");
  });

  it("includes any cards even for an empty layer list", () => {
    expect(rulesFor([], ["backend"], cards).map((c) => c.id)).toEqual(["BE-SCOPE-01"]);
  });
});

describe("M09.T13 superseded rules", () => {
  it("leaves out a frontend rule marked superseded-by", () => {
    const cards = [
      card("FE-STYLE-01", "frontend", ["page"], { supersededBy: "UI-05" }),
      card("FE-STYLE-02", "frontend", ["page"]),
    ];
    expect(rulesFor(["page"], ["frontend"], cards).map((c) => c.id)).toEqual(["FE-STYLE-02"]);
  });
});

describe("M09.T19 which packs load", () => {
  it("detects a Codisoc target by apps/backend and apps/frontend", async () => {
    const codisoc = await tmp("target-codisoc-");
    await mkdir(path.join(codisoc, "apps", "backend"), { recursive: true });
    await mkdir(path.join(codisoc, "apps", "frontend"), { recursive: true });
    const sample = await tmp("target-sample-");
    await mkdir(path.join(sample, "server"), { recursive: true });
    const half = await tmp("target-half-");
    await mkdir(path.join(half, "apps", "backend"), { recursive: true });

    expect(isCodisocTarget(codisoc)).toBe(true);
    expect(isCodisocTarget(sample)).toBe(false);
    expect(isCodisocTarget(half)).toBe(false);
  });

  it("loads the Codisoc pack only for a Codisoc target", async () => {
    const root = await tmp("rules-pack-");
    await writeRules(root, {
      "coditas/PERF.md": [card("PERF-01", "coditas", ["any"])],
      "codisoc/security.md": [card("CS-SEC-01", "codisoc", ["route"])],
    });
    const codisoc = await tmp("t-c-");
    await mkdir(path.join(codisoc, "apps", "backend"), { recursive: true });
    await mkdir(path.join(codisoc, "apps", "frontend"), { recursive: true });
    const sample = await tmp("t-s-");

    expect(loadRules({ root, target: codisoc }).map((c) => c.id)).toEqual(["CS-SEC-01", "PERF-01"]);
    expect(loadRules({ root, target: sample }).map((c) => c.id)).toEqual(["PERF-01"]);
    expect(loadRules({ root }).map((c) => c.id)).toEqual(["CS-SEC-01", "PERF-01"]);
  });

  it("drops a card whose service is off", async () => {
    const root = await tmp("rules-svc-");
    await writeRules(root, {
      "coditas/AUTH-POTATO.md": [card("AUTH-01", "coditas", ["auth"], { service: "potato" })],
      "coditas/UI-SUNSET.md": [card("UI-01", "coditas", ["page"], { service: "sunset" })],
      "coditas/PERF.md": [card("PERF-01", "coditas", ["any"])],
    });
    const ids = (potato: "full" | "stub" | "off", sunset: "on" | "off"): string[] =>
      loadRules({ root, services: { potato, sunset } }).map((c) => c.id);
    expect(ids("full", "on")).toEqual(["AUTH-01", "PERF-01", "UI-01"]);
    expect(ids("stub", "on")).toEqual(["AUTH-01", "PERF-01", "UI-01"]);
    expect(ids("off", "on")).toEqual(["PERF-01", "UI-01"]);
    expect(ids("full", "off")).toEqual(["AUTH-01", "PERF-01"]);
  });
});
