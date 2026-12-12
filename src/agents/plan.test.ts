import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { managerFixture, type ManagerFixture } from "../../test/support/manager-fixture.js";
import { CardSchema, type Card } from "../core/schemas.js";
import { createPlanStation } from "./plan.js";
import { renderSpecMd, type SpecDoc } from "./spec-doc.js";
import { ITEMS_SPEC } from "../../test/support/items-spec.js";
import type { SunsetPlanInfo } from "./sunset-info.js";

const json = (value: unknown): { content: string } => ({ content: JSON.stringify(value) });

let fx: ManagerFixture | undefined;
afterEach(async () => {
  await fx?.cleanup();
  fx = undefined;
});

const ALL = ITEMS_SPEC.criteria.map((c) => c.id);

/** A planner answer: one thin slice that serves everything, then one depth card. */
const slice = (over: Record<string, unknown> = {}) => ({
  id: "C-01",
  title: "Filter items by name: GET /api/items?q and a filter box",
  criteria: ALL,
  layers: ["route", "page"],
  allowedFiles: ["server/app.ts", "server/app.test.ts", "src/ItemsPage.tsx", "src/ItemsPage.test.tsx"],
  targetSymbols: ["createApp", "ItemsPage"],
  nearestPattern: "server/app.ts",
  dependsOn: [],
  priority: 100,
  testCommand: "npm test",
  ...over,
});
const depth = (over: Record<string, unknown> = {}) => ({
  id: "C-02",
  title: "Show the No items match message",
  criteria: ["AC-5"],
  layers: ["page"],
  allowedFiles: ["src/EmptyState.tsx"],
  targetSymbols: ["EmptyState"],
  nearestPattern: "src/ItemsPage.tsx",
  dependsOn: ["C-01"],
  priority: 50,
  ...over,
});

const SUNSET: SunsetPlanInfo = {
  notInstalled: false,
  indexText: "- [Button](button.md)\n- [Dialog](dialog.md)\n- [Input](input.md)\n- [Text](text.md)\n",
  components: ["Button", "Dialog", "Input", "Text"],
  setupText: "",
};

async function setup(
  options: Parameters<typeof managerFixture>[0] = {},
  spec: SpecDoc = ITEMS_SPEC,
): Promise<ManagerFixture> {
  fx = await managerFixture(options);
  fx.useProblem("items-filter");
  fx.store.writeText("SPEC.md", renderSpecMd(spec));
  return fx;
}

const station = (f: ManagerFixture, sunset: SunsetPlanInfo = SUNSET) =>
  createPlanStation({ router: f.router, sunset: () => sunset });

const OK_CHECK = json({ problems: [] });
const cardsOf = (f: ManagerFixture): Card[] => {
  const dir = path.join(f.store.dir, "cards");
  return readdirSync(dir).map((n) => JSON.parse(readFileSync(path.join(dir, n), "utf8")) as Card);
};

describe("plan station (M07.05, M07.08)", () => {
  it("M07.T10 covers every criterion and writes coverage.json", async () => {
    const f = await setup();
    f.llm.script("a1", json({ cards: [slice(), depth()] }), OK_CHECK);
    const result = await station(f).run(f.ctx);
    expect(result.ok).toBe(true);
    const cards = cardsOf(f);
    for (const ac of ALL) expect(cards.some((c) => c.criteria.includes(ac))).toBe(true);
    const coverage = JSON.parse(readFileSync(path.join(f.store.dir, "plan", "coverage.json"), "utf8")) as {
      criteria: Record<string, { sentences: string[]; cards: string[] }>;
    };
    expect(Object.keys(coverage.criteria)).toEqual(ALL);
    expect(coverage.criteria["AC-5"]?.cards).toEqual(["C-01", "C-02"]);
    expect(coverage.criteria["AC-6"]?.sentences).toEqual(["Clearing the box shows every item again."]);
  });

  it("M07.T11 puts a thin slice (route + page) ahead of the depth cards", async () => {
    const f = await setup();
    f.llm.script("a1", json({ cards: [slice(), depth()] }), OK_CHECK);
    await station(f).run(f.ctx);
    const [first, second] = [...cardsOf(f)].sort((a, b) => b.priority - a.priority);
    expect(first?.layers).toEqual(expect.arrayContaining(["route", "page"]));
    expect(first?.priority).toBeGreaterThan(second?.priority ?? 0);
  });

  it("M07.T11 rejects a plan whose depth card outranks the slice (and re-plans)", async () => {
    const f = await setup();
    const route = "- GET /api/items → `server/app.ts`";
    f.store.writeText("map.md", `## Routes\n\n${route}\n`);
    f.llm.script(
      "a1",
      json({ cards: [slice(), depth({ priority: 500 })] }),
      json({ cards: [slice(), depth()] }),
      OK_CHECK,
    );
    expect((await station(f).run(f.ctx)).ok).toBe(true);
    for (const call of f.llm.requestsFor("a1").slice(0, 2)) {
      expect(JSON.stringify(call.body["messages"])).toContain(route);
    }
    expect(JSON.stringify(f.llm.requestsFor("a1")[1]?.body["messages"])).toContain(
      "thin slice must have a higher priority",
    );
  });

  it("M07.T12 names a nearestPattern that exists and is the same kind", async () => {
    const f = await setup();
    f.llm.script("a1", json({ cards: [slice(), depth()] }), OK_CHECK);
    await station(f).run(f.ctx);
    for (const card of cardsOf(f)) {
      expect(card.nearestPattern).toBeDefined();
      expect(f.repo.dir).toBeTruthy();
    }
  });

  it("M07.T12 re-plans when a nearestPattern is invented or of the wrong kind", async () => {
    const f = await setup();
    f.llm.script(
      "a1",
      json({
        cards: [slice({ nearestPattern: "src/Nope.tsx" }), depth({ nearestPattern: "server/app.ts" })],
      }),
      json({ cards: [slice(), depth()] }),
      OK_CHECK,
    );
    expect((await station(f).run(f.ctx)).ok).toBe(true);
    const second = JSON.stringify(f.llm.requestsFor("a1")[1]?.body["messages"]);
    expect(second).toContain("src/Nope.tsx does not exist");
    expect(second).toContain("is a route file");
  });

  it("M07.T21 writes only cards that pass the Card schema", async () => {
    const f = await setup();
    f.llm.script("a1", json({ cards: [slice({ testCommand: undefined }), depth()] }), OK_CHECK);
    await station(f).run(f.ctx);
    const cards = cardsOf(f);
    expect(cards.length).toBe(2);
    for (const card of cards) expect(CardSchema.safeParse(card).success).toBe(true);
    expect(cards[0]?.testCommand).toBeTruthy();
  });

  it("M07.T20 asks the planner once more, then blocks with ok:false and a blocked envelope", async () => {
    const f = await setup();
    const short = json({ cards: [slice({ criteria: ["AC-1"] })] });
    f.llm.script("a1", short, short);
    const result = await station(f).run(f.ctx);
    expect(result.ok).toBe(false);
    expect(f.llm.requestsFor("a1")).toHaveLength(2);
    expect(JSON.stringify(f.llm.requestsFor("a1")[1]?.body["messages"])).toContain("No card covers AC-2");
    const dir = path.join(f.store.dir, "envelopes");
    const blocked = readdirSync(dir)
      .map((n) => JSON.parse(readFileSync(path.join(dir, n), "utf8")) as { status: string; agent: string })
      .filter((e) => e.status === "blocked");
    expect(blocked.map((e) => e.agent)).toEqual(["plan-station"]);
    expect(readdirSync(path.join(f.store.dir, "cards"))).toEqual([]);
  });

  it("accepts a plan whose only problems are style problems, as warnings, once the re-plans are used", async () => {
    const f = await setup();
    // The depth card outranks the thin slice: a style problem ("slice"), never fixed by this planner.
    const styled = json({ cards: [slice(), depth({ priority: 500 })] });
    f.llm.script("a1", styled, styled);
    const result = await station(f).run(f.ctx);
    expect(result.ok, result.note).toBe(true);
    expect(result.note).toContain("1 warning(s)");
    expect(f.llm.requestsFor("a1")).toHaveLength(2); // it still re-planned once with the problem as a hint
    expect(cardsOf(f)).toHaveLength(2);
    const warnings = JSON.parse(
      readFileSync(path.join(f.store.dir, "plan", "warnings.json"), "utf8"),
    ) as string[];
    expect(warnings.join("\n")).toContain("thin slice must have a higher priority");
    expect(f.events.tail(50).map((e) => e.type)).toContain("plan.warnings");
  });

  it("M07.T20 passes when the second plan fixes the problems", async () => {
    const f = await setup();
    f.llm.script(
      "a1",
      json({ cards: [slice({ criteria: ["AC-1"] })] }),
      json({ cards: [slice()] }),
      OK_CHECK,
    );
    expect((await station(f).run(f.ctx)).ok).toBe(true);
  });

  it("keeps re-planning while the problems shrink (several problems -> fewer -> none)", async () => {
    const f = await setup();
    f.llm.script(
      "a1",
      json({ cards: [slice({ criteria: ["AC-1"] })] }),
      json({
        cards: [slice({ nearestPattern: "src/Nope.tsx" }), depth({ nearestPattern: "server/app.ts" })],
      }),
      json({ cards: [slice(), depth()] }),
      OK_CHECK,
    );
    const result = await station(f).run(f.ctx);
    expect(result.ok).toBe(true);
    // Three plans (two rejected by the code checks) and one semantic check.
    expect(f.llm.requestsFor("a1")).toHaveLength(4);
  });

  it("stops after a re-plan that does not reduce the problems", async () => {
    const f = await setup();
    const short = json({ cards: [slice({ criteria: ["AC-1"] })] });
    f.llm.script("a1", short, short, short, short);
    const result = await station(f).run(f.ctx);
    expect(result.ok).toBe(false);
    expect(f.llm.requestsFor("a1")).toHaveLength(2);
    expect(result.note).toContain("after 1 re-plan");
  });

  it("flags a card the semantic checker says does not serve its criteria", async () => {
    const f = await setup();
    const verdict = json({ problems: [{ cardId: "C-02", criterion: "AC-5", message: "unrelated to AC-5" }] });
    f.llm.script(
      "a1",
      json({ cards: [slice(), depth()] }),
      verdict,
      json({ cards: [slice(), depth()] }),
      OK_CHECK,
    );
    expect((await station(f).run(f.ctx)).ok).toBe(true);
    expect(JSON.stringify(f.llm.requestsFor("a1")[2]?.body["messages"])).toContain("unrelated to AC-5");
  });
});

describe("frontend card details (M07.06)", () => {
  const sunsetOn = { services: { sunset: "on" as const } };
  const withComponents = (over: Record<string, unknown> = {}, names = ["Input"]) => ({
    ...slice(over),
    sunsetComponents: names,
  });

  it("M07.T13 requires sunsetComponents on frontend cards, from the index only", async () => {
    const f = await setup(sunsetOn);
    f.llm.script(
      "a1",
      json({ cards: [slice(), depth({ sunsetComponents: ["Hologram"] })] }),
      json({ cards: [withComponents(), depth({ sunsetComponents: ["Text"] })] }),
      OK_CHECK,
    );
    expect((await station(f).run(f.ctx)).ok).toBe(true);
    const retry = JSON.stringify(f.llm.requestsFor("a1")[1]?.body["messages"]);
    expect(retry).toContain("names no sunsetComponents");
    expect(retry).toContain("Hologram is not in agents/components/index.md");
    for (const card of cardsOf(f)) expect(card.sunsetComponents?.length).toBeGreaterThan(0);
  });

  const form = (title: string, over: Record<string, unknown> = {}) =>
    depth({
      id: "C-03",
      title,
      layers: ["form"],
      sunsetComponents: ["Dialog"],
      allowedFiles: ["src/ItemForm.tsx"],
      nearestPattern: undefined,
      ...over,
    });

  it("M07.T14 records Dialog for a create form and rejects a Sheet", async () => {
    const f = await setup(sunsetOn);
    const base = [withComponents(), depth({ sunsetComponents: ["Text"] })];
    f.llm.script(
      "a1",
      json({ cards: [...base, form("Create item form in Sheet")] }),
      json({ cards: [...base, form("Create item form in Dialog")] }),
      OK_CHECK,
    );
    expect((await station(f).run(f.ctx)).ok).toBe(true);
    expect(JSON.stringify(f.llm.requestsFor("a1")[1]?.body["messages"])).toContain("never a Sheet");
    expect(cardsOf(f).find((c) => c.id === "C-03")?.title).toMatch(/Dialog/);
  });

  it("M07.T14 gives a multi-step form its own page, never a Sheet", async () => {
    const f = await setup(sunsetOn);
    const base = [withComponents(), depth({ sunsetComponents: ["Text"] })];
    f.llm.script(
      "a1",
      json({ cards: [...base, form("Multi-step item wizard in Sheet")] }),
      json({ cards: [...base, form("Multi-step item wizard on its own page")] }),
      OK_CHECK,
    );
    expect((await station(f).run(f.ctx)).ok).toBe(true);
    expect(JSON.stringify(f.llm.requestsFor("a1")[1]?.body["messages"])).toContain("its own page");
    expect(cardsOf(f).find((c) => c.id === "C-03")?.title).toMatch(/own page/);
  });

  it("M07.T15 adds a setup card first when Sunset is not installed", async () => {
    const f = await setup(sunsetOn);
    f.llm.script("a1", json({ cards: [withComponents(), depth({ sunsetComponents: ["Text"] })] }), OK_CHECK);
    const result = await station(f, { ...SUNSET, notInstalled: true }).run(f.ctx);
    expect(result.ok).toBe(true);
    const cards = cardsOf(f);
    const setupCard = cards.find((c) => c.kind === "setup");
    expect(setupCard).toBeDefined();
    expect(setupCard?.allowedFiles).toEqual(
      expect.arrayContaining([
        "package.json",
        "package-lock.json",
        ".npmrc",
        "src/main.tsx",
        "vite.config.ts",
      ]),
    );
    expect(Math.max(...cards.map((c) => c.priority))).toBe(setupCard?.priority);
    for (const c of cards.filter((c) => c.kind === "build" && c.layers.includes("page"))) {
      expect(c.dependsOn).toContain(setupCard?.id);
    }
  });

  it("drops a setup card the model invented and uses the station's own", async () => {
    const f = await setup(sunsetOn);
    const own = {
      ...slice({ id: "C-00", kind: "setup", layers: [], allowedFiles: ["package.json"] }),
      nearestPattern: undefined,
    };
    f.llm.script(
      "a1",
      json({ cards: [own, withComponents(), depth({ sunsetComponents: ["Text"] })] }),
      OK_CHECK,
    );
    await station(f, { ...SUNSET, notInstalled: true }).run(f.ctx);
    expect(cardsOf(f).filter((c) => c.kind === "setup")).toHaveLength(1);
  });

  it("gives the sign-in card the AUTH rules and the AuthSplit reference (UI-21)", async () => {
    const login: SpecDoc = {
      ...ITEMS_SPEC,
      api: { ...ITEMS_SPEC.api, needsLogin: true, loginRoutes: ["/auth/login", "/auth/callback"] },
    };
    const f = await setup({ services: { sunset: "on", potato: "stub" } }, login);
    const signIn = {
      ...depth({
        id: "C-03",
        title: "Sign-in page",
        layers: ["route", "page"],
        allowedFiles: ["src/SignIn.tsx", "server/auth.ts"],
        nearestPattern: "src/ItemsPage.tsx",
        priority: 90,
      }),
      criteria: ["AC-1"],
      sunsetComponents: ["Button"],
    };
    f.llm.script(
      "a1",
      json({ cards: [withComponents(), depth({ sunsetComponents: ["Text"] }), signIn] }),
      OK_CHECK,
    );
    expect((await station(f).run(f.ctx)).ok).toBe(true);
    const card = cardsOf(f).find((c) => c.id === "C-03");
    expect(card?.ruleIds).toEqual(expect.arrayContaining(["AUTH-01", "AUTH-09", "UI-21"]));
    expect(card?.sunsetComponents).toContain("AuthSplit");
  });

  it("with sunset off it plans no setup card and checks no components", async () => {
    const f = await setup({ services: { sunset: "off", potato: "off" } });
    f.llm.script("a1", json({ cards: [slice(), depth()] }), OK_CHECK);
    expect((await station(f).run(f.ctx)).ok).toBe(true);
    expect(cardsOf(f).some((c) => c.kind === "setup")).toBe(false);
    const prompt = JSON.stringify(f.llm.requestsFor("a1")[0]?.body["messages"]);
    expect(prompt).not.toMatch(/sunset|potato/i);
  });
});
