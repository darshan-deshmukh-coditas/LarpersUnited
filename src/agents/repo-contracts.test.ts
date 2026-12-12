import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { REPO_ROOT } from "../../test/support/paths.js";
import { extractContracts, findRouteContracts, renderContracts } from "./repo-contracts.js";
import { withContracts } from "./spec.js";

const SAMPLE = path.join(REPO_ROOT, "test", "fixtures", "sample-app");

describe("repo contracts", () => {
  it("finds the sample app's items route, its { items } shape and the test's assertion", async () => {
    const routes = findRouteContracts(SAMPLE);
    const items = routes.find((r) => r.path === "/api/items");
    expect(items).toMatchObject({ method: "GET", file: "server/app.ts" });
    expect(items?.line).toBeGreaterThan(0);
    expect(items?.response).toContain("res.json({ items: ITEMS })");
    expect(items?.tested).toContain("toEqual({ items: ITEMS })");

    const text = await extractContracts(SAMPLE);
    expect(text).toContain("GET /api/items  (server/app.ts:");
    expect(text).toContain("{ items: ITEMS }");
    expect(text.length).toBeLessThanOrEqual(4200);
  });

  it("caps the block and handles routers, multi-line responses and an empty target", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "contracts-"));
    try {
      mkdirSync(path.join(dir, "src"));
      const many = Array.from(
        { length: 80 },
        (_, i) =>
          `router.post("/api/thing${String(i)}", (req, res) => {\n  res.status(201).json({\n    id: ${String(i)},\n    ok: true,\n  });\n});`,
      ).join("\n");
      writeFileSync(path.join(dir, "src", "routes.ts"), many);
      const routes = findRouteContracts(dir);
      expect(routes).toHaveLength(80);
      expect(routes[0]?.method).toBe("POST");
      expect(routes[0]?.response).toContain("ok: true");
      expect(routes[0]?.response).not.toContain("thing1");
      const text = renderContracts(routes);
      expect(text.length).toBeLessThanOrEqual(4100);
      expect(text).toMatch(/and \d+ more route\(s\)$/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(findRouteContracts(path.join(os.tmpdir(), "no-such-target-xyz"))).toEqual([]);
  });

  it("appends the block to the repo summary with the fixed-contract rule", () => {
    expect(withContracts("Files:", "")).toBe("Files:");
    const s = withContracts("Files:", "GET /api/items");
    expect(s).toContain("EXISTING ROUTES");
    expect(s).toContain("reuse their exact shape");
    expect(s).toContain("GET /api/items");
  });
});
