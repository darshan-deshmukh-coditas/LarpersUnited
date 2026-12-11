import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { managerFixture, type ManagerFixture } from "../../test/support/manager-fixture.js";
import { REPO_ROOT } from "../../test/support/paths.js";
import { createSpecStation, judgeSpec } from "./spec.js";
import {
  checkVerbatim,
  parseSpecMd,
  renderSpecMd,
  sentenceMap,
  uncoveredSentences,
  type SpecDoc,
} from "./spec-doc.js";

export const problem = (name: string): string =>
  readFileSync(path.join(REPO_ROOT, "test", "fixtures", "problems", `${name}.md`), "utf8");

export const ITEMS_SPEC: SpecDoc = {
  changeType: "feature",
  module: "items",
  part: "items filter",
  userStories: ["As a user I filter the items list by name."],
  criteria: [
    { id: "AC-1", text: "The items page must let a user filter the list by name." },
    { id: "AC-2", text: "The page shows a text box above the list." },
    {
      id: "AC-3",
      text: "Typing in the box narrows the list to items whose name contains the text, ignoring case.",
    },
    {
      id: "AC-4",
      text: "The server route GET /api/items accepts an optional q query parameter and returns only the matching items.",
    },
    { id: "AC-5", text: 'When nothing matches, the page shows the message "No items match".' },
    { id: "AC-6", text: "Clearing the box shows every item again." },
  ],
  api: {
    needsLogin: false,
    loginRoutes: [],
    routes: [
      {
        method: "GET",
        path: "/api/items",
        request: "query q?: string",
        response: "{ items: Item[] }",
        status: "200 | 400",
      },
    ],
  },
  uiStates: [
    {
      view: "ItemsPage",
      loading: "Loading…",
      empty: "No items match",
      error: "Could not load items.",
      success: "list of items",
    },
  ],
  assumptions: ["Change type: feature (decided by the spec station)."],
  openQuestions: [],
};

describe("SPEC.md format (M07.01)", () => {
  it("M07.T01 round-trips a SpecDoc and has every section", () => {
    const md = renderSpecMd(ITEMS_SPEC);
    for (const heading of [
      "## Change type, module and part",
      "## User stories",
      "## Acceptance criteria",
      "## API contract",
      "## UI states",
      "## Assumptions",
      "## Open questions",
    ]) {
      expect(md).toContain(heading);
    }
    expect(md).toMatch(/^needsLogin: false$/m);
    expect(parseSpecMd(md)).toEqual(ITEMS_SPEC);
  });

  it("M07.T01 keeps login routes and pipes in table cells", () => {
    const spec: SpecDoc = {
      ...ITEMS_SPEC,
      api: {
        needsLogin: true,
        loginRoutes: ["/auth/login", "/auth/callback"],
        routes: [{ method: "GET", path: "/x", request: "a | b", response: "", status: "200" }],
      },
    };
    const parsed = parseSpecMd(renderSpecMd(spec));
    expect(parsed.api).toEqual(spec.api);
  });

  it("M07.T02 rejects a criterion that is not a substring of the problem", () => {
    const text = problem("items-filter");
    expect(checkVerbatim(text, ITEMS_SPEC.criteria)).toEqual([]);
    const bad = [
      ...ITEMS_SPEC.criteria,
      { id: "AC-7", text: "Users can search items by name." },
      { id: "AC-8", text: "The   page shows  a text box\nabove the list." },
    ];
    expect(checkVerbatim(text, bad)).toEqual(["AC-7"]);
  });

  it("maps problem sentences to criteria and reports uncovered ones", () => {
    const text = problem("items-filter");
    expect(uncoveredSentences(text, ITEMS_SPEC.criteria)).toEqual([]);
    expect(sentenceMap(text, ITEMS_SPEC.criteria)).toHaveLength(6);
    const missing = uncoveredSentences(text, ITEMS_SPEC.criteria.slice(0, 5));
    expect(missing).toEqual(["Clearing the box shows every item again."]);
  });
});

// ---- spec station (M07.02 - M07.04) ----

const json = (value: unknown): { content: string } => ({ content: JSON.stringify(value) });

let fx: ManagerFixture | undefined;
afterEach(async () => {
  await fx?.cleanup();
  fx = undefined;
});

const stationFor = (f: ManagerFixture, repoSummary = "") =>
  createSpecStation({ router: f.router, repoSummary: () => repoSummary });

/** The sample problem's spec minus the last criterion, so the coverage check fails. */
const shortSpec: SpecDoc = { ...ITEMS_SPEC, criteria: ITEMS_SPEC.criteria.slice(0, 5) };

describe("spec station (M07.02-M07.04)", () => {
  it("M07.T03 re-asks the judge once with the missing sentences", async () => {
    fx = await managerFixture();
    fx.useProblem("items-filter");
    fx.llm
      .script(
        "a1",
        json(ITEMS_SPEC),
        json({ spec: shortSpec, disagreements: [] }),
        json({ spec: ITEMS_SPEC, disagreements: [] }),
      )
      .script("b1", json(ITEMS_SPEC));
    const result = await stationFor(fx).run(fx.ctx);
    expect(result.ok).toBe(true);
    const asks = fx.llm.requestsFor("a1");
    expect(asks).toHaveLength(3); // writer 1, judge, judge again
    const retry = JSON.stringify(asks[2]?.body["messages"]);
    expect(retry).toContain("Clearing the box shows every item again.");
    expect(readFileSync(path.join(fx.store.dir, "SPEC.md"), "utf8")).toContain("AC-6:");
  });

  it("M07.T03 blocks when the second judge answer still misses a sentence", async () => {
    fx = await managerFixture();
    fx.useProblem("items-filter");
    fx.llm
      .script(
        "a1",
        json(ITEMS_SPEC),
        json({ spec: shortSpec, disagreements: [] }),
        json({ spec: shortSpec, disagreements: [] }),
      )
      .script("b1", json(ITEMS_SPEC));
    const result = await stationFor(fx).run(fx.ctx);
    expect(result.ok).toBe(false);
    expect(fx.llm.requestsFor("a1")).toHaveLength(3);
  });

  it("M07.T04 records change type, module and part as assumptions and asks nothing", async () => {
    fx = await managerFixture();
    fx.useProblem("items-filter");
    fx.llm
      .script("a1", json(ITEMS_SPEC), json({ spec: ITEMS_SPEC, disagreements: [] }))
      .script("b1", json(ITEMS_SPEC));
    await stationFor(fx).run(fx.ctx);
    const spec = parseSpecMd(readFileSync(path.join(fx.store.dir, "SPEC.md"), "utf8"));
    expect(spec.assumptions.join("\n")).toMatch(/Change type: feature/);
    expect(spec.assumptions.join("\n")).toMatch(/Module: items/);
    expect(spec.assumptions.join("\n")).toMatch(/Part name: items filter/);
    expect(fx.store.loadState().questions).toEqual([]);
    expect(fx.events.countBy("type")["question.asked"]).toBeUndefined();
  });

  it("M07.T05 calls the two writers on two different models", async () => {
    fx = await managerFixture();
    fx.useProblem("items-filter");
    fx.llm
      .script("a1", json(ITEMS_SPEC), json({ spec: ITEMS_SPEC, disagreements: [] }))
      .script("b1", json(ITEMS_SPEC));
    await stationFor(fx).run(fx.ctx);
    const writers = fx.llm.requests.filter((r) => JSON.stringify(r.body["messages"]).includes("spec writer"));
    expect(writers).toHaveLength(2);
    expect(new Set(writers.map((r) => r.model)).size).toBe(2);
  });

  const disagreement = {
    topic: "what Remove does",
    chosen: "delete the item for good",
    rejected: "hide the item (soft delete)",
    kind: "behaviour",
  };
  const removeSpec: SpecDoc = {
    ...ITEMS_SPEC,
    part: "remove items",
    criteria: [
      { id: "AC-1", text: "Users must be able to remove an item from the list." },
      { id: "AC-2", text: "The page shows a Remove button next to each item." },
      { id: "AC-3", text: "Removing an item takes it out of the list." },
    ],
  };

  it("M07.T06 raises exactly one Question for a behaviour disagreement with no repo default", async () => {
    fx = await managerFixture();
    fx.useProblem("ambiguous");
    fx.llm
      .script("a1", json(removeSpec), json({ spec: removeSpec, disagreements: [disagreement] }))
      .script("b1", json(removeSpec));
    const result = await stationFor(fx, "modules: items").run(fx.ctx);
    expect(result.ok).toBe(true);
    const questions = fx.store.loadState().questions;
    expect(questions).toHaveLength(1);
    expect(questions[0]).toMatchObject({ station: "specify", reason: "spec-conflict" });
    expect(fx.events.countBy("type")["question.asked"]).toBe(1);
    expect(readFileSync(path.join(fx.store.dir, "SPEC.md"), "utf8")).toContain("AC-3:");
  });

  it("M07.T07 follows a repo default and raises no question", async () => {
    fx = await managerFixture();
    fx.useProblem("ambiguous");
    fx.llm
      .script(
        "a1",
        json(removeSpec),
        json({
          spec: removeSpec,
          disagreements: [{ ...disagreement, repoDefault: "soft delete with deletedAt" }],
        }),
      )
      .script("b1", json(removeSpec));
    await stationFor(fx, "Pattern: items use soft delete with deletedAt").run(fx.ctx);
    expect(fx.store.loadState().questions).toEqual([]);
    const spec = parseSpecMd(readFileSync(path.join(fx.store.dir, "SPEC.md"), "utf8"));
    expect(spec.assumptions.join("\n")).toContain("soft delete with deletedAt");
  });

  it("M07.T08 cut-1 makes exactly one think-L call and still runs the checks", async () => {
    fx = await managerFixture({ council: false });
    fx.useProblem("items-filter");
    fx.llm.script("a1", json(ITEMS_SPEC));
    const result = await stationFor(fx).run(fx.ctx);
    expect(result.ok).toBe(true);
    expect(fx.llm.requests).toHaveLength(1);

    // a draft that paraphrases is caught and re-asked once
    await fx.cleanup();
    fx = await managerFixture({ council: false });
    fx.useProblem("items-filter");
    const paraphrased = { ...ITEMS_SPEC, criteria: [{ id: "AC-1", text: "Users can filter items." }] };
    fx.llm.script("a1", json(paraphrased), json(ITEMS_SPEC));
    expect((await stationFor(fx).run(fx.ctx)).ok).toBe(true);
    expect(fx.llm.requests).toHaveLength(2);
    expect(JSON.stringify(fx.llm.requests[1]?.body["messages"])).toContain("not a verbatim copy");
  });

  it("M07.T09 saves every model output as an envelope with agent, model and why", async () => {
    fx = await managerFixture();
    fx.useProblem("items-filter");
    fx.llm
      .script("a1", json(ITEMS_SPEC), json({ spec: ITEMS_SPEC, disagreements: [] }))
      .script("b1", json(ITEMS_SPEC));
    await stationFor(fx).run(fx.ctx);
    const { readdirSync } = await import("node:fs");
    const dir = path.join(fx.store.dir, "envelopes");
    const envelopes = readdirSync(dir).map(
      (f) => JSON.parse(readFileSync(path.join(dir, f), "utf8")) as Record<string, unknown>,
    );
    expect(envelopes.map((e) => e["agent"])).toEqual(["spec-writer", "spec-writer-2", "spec-judge"]);
    for (const e of envelopes) {
      expect(e["model"]).toMatch(/@/);
      expect(String(e["why"]).length).toBeGreaterThan(0);
      expect(e["station"]).toBe("specify");
    }
  });

  it("judgeSpec returns the merged spec and the disagreements", async () => {
    fx = await managerFixture();
    fx.llm.script("a1", json({ spec: ITEMS_SPEC, disagreements: [disagreement] }));
    const out = await judgeSpec({ router: fx.router }, problem("items-filter"), [ITEMS_SPEC, ITEMS_SPEC]);
    expect(out.spec.criteria).toHaveLength(6);
    expect(out.disagreements[0]?.topic).toBe("what Remove does");
  });
});
