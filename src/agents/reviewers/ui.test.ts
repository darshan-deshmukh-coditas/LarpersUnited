import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Card } from "../../core/schemas.js";
import type { ContentPart } from "../../router/capabilities.js";
import { loadRules } from "../../rules/load.js";
import { startFakeLlm, type FakeLlm } from "../../../test/support/fake-llm.js";
import { makeRouter } from "../../../test/support/router-fixture.js";
import {
  imageUrl,
  readUiFiles,
  reviewUi,
  uiCacheKey,
  uiPrompt,
  uiRules,
  UiVerdictCache,
  type UiInput,
} from "./ui.js";

/** A 1x1 transparent PNG. */
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

const RULES = loadRules();

const card = (): Card => ({
  id: "C-ORDERS-1",
  title: "Orders page with a create-order Dialog",
  kind: "build",
  criteria: ["AC-ORDERS-1"],
  layers: ["page", "overlay"],
  allowedFiles: ["src/pages/Orders.tsx", "src/pages/orders.css", "src/api/orders.ts"],
  targetSymbols: [],
  ruleIds: [],
  testCommand: "npx vitest run src/pages/Orders.test.tsx",
  dependsOn: [],
  priority: 1,
  contextTier: "S",
});

const AXE = { violations: [{ id: "axe-marker-color-contrast", nodes: 1 }] };
const SCREENS = [
  {
    page: "/orders",
    width: 375,
    results: ["S-1", "S-2", "S-3", "S-4", "S-5", "S-6", "S-7", "S-8"].map((id) => ({
      id,
      ok: true,
      detail: `${id} detail`,
    })),
  },
];

const input = (over: Partial<UiInput> = {}): UiInput => ({
  card: card(),
  screenshots: [
    { name: "orders-375.png", page: "/orders", width: 375, image: PNG },
    { name: "orders-1440.png", page: "/orders", width: 1440, image: PNG },
  ],
  mock: "MOCK-MARKER: Orders table with a header and a New order button",
  axe: AXE,
  screens: SCREENS,
  rules: RULES,
  ...over,
});

const parts = (prompt: ReturnType<typeof uiPrompt>): ContentPart[] => {
  const content = prompt.messages[1]?.content;
  if (!Array.isArray(content)) throw new Error("expected content parts");
  return content;
};
const systemOf = (prompt: ReturnType<typeof uiPrompt>): string => {
  const content = prompt.messages[0]?.content;
  if (typeof content !== "string") throw new Error("expected a text system message");
  return content;
};
const textOf = (prompt: ReturnType<typeof uiPrompt>): string =>
  parts(prompt)
    .filter((part) => part.type === "text")
    .map((part) => part.text ?? "")
    .join("\n");
const imagesOf = (prompt: ReturnType<typeof uiPrompt>): ContentPart[] =>
  parts(prompt).filter((part) => part.type === "image_url");

/** The numbered questions in the role prompt. */
const questions = (system: string): string[] =>
  system
    .split("\n")
    .filter((line) => /^\d+\. /.test(line))
    .map((line) => line.replace(/^\d+\. /, ""));

describe("M11.T12 UI reviewer asks exactly the five §7d questions", () => {
  it("has five questions: Page/PageHeader/Section and the mock, UI-09, UI-17, UI-21, clipping at 375 px", () => {
    const system = systemOf(uiPrompt(input()));
    expect(system).toMatch(/five questions, and only these/);
    const asked = questions(system);
    expect(asked).toHaveLength(5);
    expect(asked[0]).toMatch(/`Page`, `PageHeader` and `Section`.*mock/);
    expect(asked[1]).toMatch(/overlay.*UI-09/);
    expect(asked[2]).toMatch(/status.*words.*colour.*UI-17/i);
    expect(asked[3]).toMatch(/sign-in page.*AuthSplit.*UI-21/);
    expect(asked[4]).toMatch(/clipped, overlapping or unreadable at 375 px/);
  });

  it("asks for screenshot + page evidence in the JSON shape", () => {
    const system = systemOf(uiPrompt(input()));
    expect(system).toContain('"screenshot":');
    expect(system).toContain('"page":');
    expect(system).not.toMatch(/"file":|"line":/);
  });
});

describe("M11.T08 UI reviewer inputs", () => {
  it("holds the screenshots at 375 and 1440 px as images, the mock, axe JSON, S-1..S-8 JSON and UI-SUNSET", () => {
    const prompt = uiPrompt(input());
    const text = textOf(prompt);
    expect(text).toContain("orders-375.png (page /orders, 375 px)");
    expect(text).toContain("orders-1440.png (page /orders, 1440 px)");
    expect(text).toContain("MOCK-MARKER");
    expect(text).toContain("axe-marker-color-contrast");
    for (const id of ["S-1", "S-2", "S-3", "S-4", "S-5", "S-6", "S-7", "S-8"]) expect(text).toContain(id);
    for (const id of ["UI-05", "UI-09", "UI-17", "UI-21"]) expect(text).toContain(`- ${id} [`);
    const images = imagesOf(prompt);
    expect(images).toHaveLength(2);
    expect(images[0]).toEqual({ type: "image_url", image_url: { url: `data:image/png;base64,${PNG}` } });
  });

  it("gets only the UI-SUNSET cards", () => {
    const ids = uiRules({ rules: RULES }).map((rule) => rule.id);
    expect(ids).toContain("UI-21");
    expect(ids.every((id) => /^UI-\d+$/.test(id))).toBe(true);
    expect(textOf(uiPrompt(input()))).not.toMatch(/AUTH-\d|NO-SECRETS|BE-ROUTE/);
  });

  it("reads a screenshot from disk when given a path", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ui-shot-"));
    const file = path.join(dir, "orders-375.png");
    writeFileSync(file, Buffer.from(PNG, "base64"));
    expect(imageUrl({ name: "orders-375.png", page: "/orders", width: 375, path: file })).toBe(
      `data:image/png;base64,${PNG}`,
    );
  });
});

describe("M11.T18 UI reviewer with sunset off", () => {
  it("drops the S-1..S-8 JSON and UI-SUNSET cards and never mentions Sunset", () => {
    const prompt = uiPrompt(input({ sunset: "off" }));
    const all = `${systemOf(prompt)}\n${textOf(prompt)}`;
    expect(all).not.toMatch(/sunset/i);
    expect(all).not.toMatch(/UI-\d/);
    expect(all).not.toMatch(/\bS-[1-8]\b/);
    expect(all).not.toMatch(/AuthSplit|PageHeader/);
    expect(all).toContain("axe-marker-color-contrast");
    expect(all).toContain("MOCK-MARKER");
    expect(imagesOf(prompt)).toHaveLength(2);
    expect(uiRules({ rules: RULES, sunset: "off" })).toEqual([]);
  });
});

let llm: FakeLlm;
beforeEach(async () => {
  llm = await startFakeLlm();
});
afterEach(async () => {
  await llm.stop();
});

const FINDINGS = JSON.stringify({
  findings: [
    {
      ruleId: "UI-17",
      severity: "blocker",
      screenshot: "orders-375.png",
      page: "/orders",
      message: "Order status is a coloured dot with no text.",
    },
  ],
});

const files = (css: string) => [
  { path: "src/pages/Orders.tsx", content: "export const Orders = () => null;" },
  { path: "src/pages/orders.css", content: css },
];

describe("M11.T13 UI verdict cache", () => {
  it("a retry with unchanged UI files reuses the verdict and makes no vision call", async () => {
    const { router } = makeRouter(llm);
    // The coder is a1 (fam1); a vision model outside fam1 (b1 or c1) replays the recorded answer.
    llm.fallback = { content: FINDINGS };
    const cache = new UiVerdictCache();
    const base = { router, coderModel: "a1@pa", input: input(), cache };

    const first = await reviewUi({ ...base, uiFiles: files(".a { color: red }") });
    expect(first.cached).toBe(false);
    expect(first.model).not.toMatch(/^a1@/);
    expect(first.findings).toEqual([
      {
        reviewer: "ui",
        ruleId: "UI-17",
        severity: "blocker",
        screenshot: "orders-375.png",
        page: "/orders",
        message: "Order status is a coloured dot with no text.",
      },
    ]);
    const calls = llm.requests.length;
    expect(calls).toBe(1);
    const sent = llm.requests[0]?.body.messages as { content: unknown }[];
    expect(JSON.stringify(sent[1]?.content)).toContain("image_url");

    // Same files in another order: same hash, no call.
    const retry = await reviewUi({ ...base, uiFiles: [...files(".a { color: red }")].reverse() });
    expect(retry.cached).toBe(true);
    expect(retry.findings).toEqual(first.findings);
    expect(llm.requests.length).toBe(calls);

    // A UI file changed: a new vision call.
    const changed = await reviewUi({ ...base, uiFiles: files(".a { color: blue }") });
    expect(changed.cached).toBe(false);
    expect(llm.requests.length).toBe(calls + 1);
  });

  it("the key depends on paths and contents only", () => {
    expect(uiCacheKey(files("x"))).toBe(uiCacheKey([...files("x")].reverse()));
    expect(uiCacheKey(files("x"))).not.toBe(uiCacheKey(files("y")));
    expect(uiCacheKey([{ path: "a.tsx", content: "b" }])).not.toBe(
      uiCacheKey([{ path: "ab.tsx", content: "" }]),
    );
  });

  it("reads only the card's UI files that exist", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ui-files-"));
    mkdirSync(path.join(dir, "src", "pages"), { recursive: true });
    mkdirSync(path.join(dir, "src", "api"), { recursive: true });
    writeFileSync(path.join(dir, "src", "pages", "Orders.tsx"), "tsx");
    writeFileSync(path.join(dir, "src", "api", "orders.ts"), "ts");
    // orders.css is in allowedFiles but not on disk; orders.ts is not a UI file.
    expect(readUiFiles(card(), dir)).toEqual([{ path: "src/pages/Orders.tsx", content: "tsx" }]);
  });

  it("with sunset off, a UI-* rule id the model cites anyway is removed", async () => {
    const { router } = makeRouter(llm);
    llm.fallback = { content: FINDINGS };
    const run = await reviewUi({
      router,
      coderModel: "a1@pa",
      input: input({ sunset: "off" }),
      uiFiles: files("x"),
      cache: new UiVerdictCache(),
    });
    expect(run.findings).toHaveLength(1);
    expect(run.findings[0]?.ruleId).toBeUndefined();
    expect(run.findings[0]?.screenshot).toBe("orders-375.png");
  });
});
