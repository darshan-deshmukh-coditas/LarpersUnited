import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fixturePath } from "../../test/support/paths.js";
import { FIXTURE_RULES } from "../../test/support/rules-fixture.js";
import type { Card } from "../core/schemas.js";
import { rulesFromList, setRulesSource } from "./rules-port.js";
import { componentFiles, registryExamplePage, sunsetDocsFor } from "./sunset-docs.js";

const PKG = fixturePath("sunset-pkg");
const opts = { root: fixturePath("codisoc-mini"), packageDir: PKG };

const card = (over: Partial<Card> = {}): Card => ({
  id: "C1",
  title: "Delete a project",
  kind: "build",
  criteria: ["AC-1"],
  layers: ["page"],
  allowedFiles: ["apps/frontend/src/features/Projects/ProjectsPage.tsx"],
  targetSymbols: [],
  ruleIds: [],
  testCommand: "npm test",
  dependsOn: [],
  priority: 1,
  contextTier: "S",
  ...over,
});

beforeEach(() => {
  setRulesSource(rulesFromList(FIXTURE_RULES));
});
afterEach(() => {
  setRulesSource(undefined);
});

describe("M10.T13 Dialog card", () => {
  it("gets the Dialog file via index.md and the Dialog and overlay UI-SUNSET rules, never the full docs", () => {
    const docs = sunsetDocsFor(card({ sunsetComponents: ["Dialog"] }), opts);
    expect(docs.files.map((f) => f.path)).toEqual(["agents/components/dialog.md"]);
    expect(docs.files[0]?.text).toContain("SUNSET-DIALOG-DOC");
    const ids = docs.rules.map((r) => r.id);
    expect(ids).toEqual(expect.arrayContaining(["UI-04", "UI-05", "UI-01"]));
    expect(ids.every((id) => id.startsWith("UI-"))).toBe(true);
    expect(ids).not.toContain("UI-09"); // a form rule: not this card's layer, no component named
    const all = JSON.stringify(docs);
    expect(all).not.toContain("SUNSET-FULL-MARKER");
    expect(all).not.toContain("LLMS-FULL-MARKER");
    expect(all).not.toMatch(/sunset-full\.md|llms-full\.txt/);
  });

  it("resolves names case-insensitively through the index and reports unknown ones", () => {
    expect(componentFiles("- [`Dialog`](dialog.md)\n- [Button](./button.md)")).toEqual(
      new Map([
        ["dialog", "dialog.md"],
        ["button", "button.md"],
      ]),
    );
    const docs = sunsetDocsFor(card({ sunsetComponents: ["Button", "Carousel"] }), opts);
    expect(docs.files.map((f) => f.path)).toEqual(["agents/components/button.md"]);
    expect(docs.unknown).toEqual(["Carousel"]);
  });
});

describe("M10.T14 setup and sign-in docs", () => {
  it("returns setup.md only for the setup card", () => {
    expect(sunsetDocsFor(card({ kind: "setup" }), opts).files.map((f) => f.path)).toContain(
      "agents/setup.md",
    );
    expect(sunsetDocsFor(card(), opts).files.map((f) => f.path)).not.toContain("agents/setup.md");
  });

  it("returns auth-split.md and the AUTH-POTATO rules only for the sign-in card", () => {
    const signIn = sunsetDocsFor(card({ layers: ["page", "auth"] }), opts);
    expect(signIn.files.map((f) => f.path)).toContain("agents/templates/auth-split.md");
    expect(signIn.rules.map((r) => r.id)).toEqual(expect.arrayContaining(["AUTH-01", "AUTH-02"]));

    const other = sunsetDocsFor(card(), opts);
    expect(other.files.map((f) => f.path)).not.toContain("agents/templates/auth-split.md");
    expect(other.rules.some((r) => r.id.startsWith("AUTH-"))).toBe(false);
  });

  it("drops AUTH-POTATO with potato off, and everything with sunset off", () => {
    const potatoOff = sunsetDocsFor(card({ layers: ["auth"] }), {
      ...opts,
      services: { sunset: "on", potato: "off" },
    });
    expect(potatoOff.rules.some((r) => r.id.startsWith("AUTH-"))).toBe(false);
    const sunsetOff = sunsetDocsFor(card({ sunsetComponents: ["Dialog"], kind: "setup" }), {
      ...opts,
      services: { sunset: "off", potato: "stub" },
    });
    expect(sunsetOff).toEqual({ files: [], rules: [], unknown: [] });
  });
});

describe("M10.T15 registry example page", () => {
  it("reads the first registry page item", () => {
    const page = registryExamplePage(opts);
    expect(page?.path).toContain("registry/dashboard-page.json");
    expect(page?.text).toContain("export default function DashboardPage");
    expect(registryExamplePage({ ...opts, services: { sunset: "off", potato: "stub" } })).toBeUndefined();
  });
});
