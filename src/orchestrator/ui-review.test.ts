import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeCard } from "../../test/support/gate-fixture.js";
import type { ReviewGateInput } from "../agents/reviewers/review-card.js";
import type { RunStore } from "../core/run-store.js";
import type { NewEvent } from "../status/events.js";
import type { Diff } from "./git.js";
import type { RunningApp } from "../harness/app-runner.js";
import type { HarnessResult } from "../harness/run-harness.js";
import type { ReviewContext } from "./hooks.js";
import type { Router } from "../router/router.js";
import { captureUiEvidence, criteriaOf, uiReview, type CaptureDeps } from "./ui-review.js";

let dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  dirs = [];
});

const tmp = (): string => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ui-review-"));
  dirs.push(dir);
  return dir;
};

const NO_DIFF = { files: [], patch: "" } as unknown as Diff;
const uiCard = makeCard({ id: "C-ui", layers: ["page"], allowedFiles: ["src/ItemsPage.tsx"] });
const apiCard = makeCard({ id: "C-api", layers: ["route"], allowedFiles: ["server/app.ts"] });

const context = (dir: string, attempt = 2): ReviewContext =>
  ({ worktree: { dir, target: dir, startCommit: "abc" }, model: { ref: "a1@pa" }, attempt }) as ReviewContext;

const harnessResult = (sections: Record<string, unknown>): HarnessResult =>
  ({ report: { sections }, reportPath: "report.json" }) as unknown as HarnessResult;

const GOOD_SECTIONS = {
  screenshots: {
    ok: true,
    findings: [],
    data: [
      { page: "/", width: 375, path: "C:/run/ui/C-ui-2/harness/shots/root-375.png", horizontalScroll: false },
      {
        page: "/",
        width: 1440,
        path: "C:/run/ui/C-ui-2/harness/shots/root-1440.png",
        horizontalScroll: false,
      },
    ],
  },
  axe: { ok: false, findings: [{ rule: "color-contrast" }] },
};

function fakes(options: { sections?: Record<string, unknown>; appFails?: boolean } = {}) {
  const stop = vi.fn(() => Promise.resolve());
  const startApp = vi.fn<NonNullable<CaptureDeps["startApp"]>>(() =>
    options.appFails === true
      ? Promise.reject(new Error("vite did not answer"))
      : Promise.resolve({
          baseUrl: "http://localhost:5555",
          apiUrl: "http://localhost:5555",
          port: 5555,
          logTail: () => "",
          stop,
        } satisfies RunningApp),
  );
  const runHarness = vi.fn<NonNullable<CaptureDeps["runHarness"]>>(() =>
    Promise.resolve(harnessResult(options.sections ?? GOOD_SECTIONS)),
  );
  return { startApp, runHarness, stop, deps: { startApp, runHarness } satisfies CaptureDeps };
}

/** A router that cannot pick a model: the UI reviewer must degrade, not throw. */
const NO_ROUTER = { family: () => undefined } as unknown as Router;

function review(deps: CaptureDeps, router: Router = NO_ROUTER) {
  const events: NewEvent[] = [];
  const store = { runId: "r1", dir: tmp() } as unknown as RunStore;
  const result = uiReview({
    store,
    events: { append: (event) => void events.push(event) },
    router,
    sunset: "off",
    capture: deps,
    waitMs: 1,
  });
  return { ...result, events, store };
}

describe("captureUiEvidence", () => {
  it("starts the app from the worktree in dev mode, shoots at 375 and 1440, and always stops the app", async () => {
    const f = fakes();
    const evidence = await captureUiEvidence({ dir: "W", runDir: "R", tag: "C-ui-2" }, f.deps);
    expect(f.startApp).toHaveBeenCalledWith("W", expect.objectContaining({ mode: "dev", runDir: "R" }));
    expect(f.runHarness.mock.calls[0]?.[0]).toMatchObject({
      baseUrl: "http://localhost:5555",
      pages: ["/"],
      widths: [375, 1440],
      lighthouse: false,
    });
    expect(evidence.screenshots.map((s) => [s.name, s.page, s.width])).toEqual([
      ["root-375.png", "/", 375],
      ["root-1440.png", "/", 1440],
    ]);
    expect(evidence.axe).toEqual({ ok: false, findings: [{ rule: "color-contrast" }] });
    expect(evidence).not.toHaveProperty("screens");
    expect(f.stop).toHaveBeenCalled();
  });

  it("passes Sunset's screen checks along when the harness ran them, and ignores malformed screenshot records", async () => {
    const f = fakes({
      sections: {
        screenshots: {
          ok: true,
          findings: [],
          data: [{ page: "/" }, null, "x", { page: "/", width: 375, path: "a/b-375.png" }],
        },
        "sunset-screens": { ok: true, findings: [] },
      },
    });
    const evidence = await captureUiEvidence({ dir: "W", runDir: "R", tag: "t" }, f.deps);
    expect(evidence.screenshots).toHaveLength(1);
    expect(evidence.screens).toEqual({ ok: true, findings: [] });
  });

  it("stops the app even when the harness throws", async () => {
    const f = fakes();
    f.runHarness.mockRejectedValueOnce(new Error("no browser"));
    await expect(captureUiEvidence({ dir: "W", runDir: "R", tag: "t" }, f.deps)).rejects.toThrow(
      "no browser",
    );
    expect(f.stop).toHaveBeenCalled();
  });
});

describe("uiReview gates", () => {
  it("does nothing for a card that touches no page, form, table or overlay", async () => {
    const f = fakes();
    const r = review(f.deps);
    expect(await r.gates?.(apiCard, context("W"))).toEqual({});
    expect(f.startApp).not.toHaveBeenCalled();
  });

  it("names the screenshots so the UI reviewer is chosen, and keeps the evidence for it", async () => {
    const f = fakes();
    const r = review(f.deps);
    const gate = (await r.gates?.(uiCard, context("W"))) as ReviewGateInput;
    expect(gate.screenshots).toEqual(["root-375.png", "root-1440.png"]);
    expect(gate.uiEvidence?.screenshots).toHaveLength(2);
    expect(f.runHarness.mock.calls[0]?.[0].runDir).toContain(path.join("ui", "C-ui-2"));
  });

  it("skips the UI review, with an event and no throw, when the app cannot start", async () => {
    const r = review(fakes({ appFails: true }).deps);
    expect(await r.gates?.(uiCard, context("W"))).toEqual({});
    expect(r.events).toEqual([
      expect.objectContaining({
        type: "review.ui_skipped",
        cardId: "C-ui",
        data: { why: expect.stringContaining("vite did not answer") as string },
      }),
    ]);
  });

  it("skips it when the harness took no screenshots", async () => {
    const r = review(fakes({ sections: { screenshots: { ok: true, findings: [], data: [] } } }).deps);
    expect(await r.gates?.(uiCard, context("W"))).toEqual({});
    expect(r.events[0]).toMatchObject({ type: "review.ui_skipped" });
  });
});

describe("uiReview runner", () => {
  it("returns no findings when there is no evidence", async () => {
    const r = review(fakes().deps);
    const run = await r.ui?.(uiCard, NO_DIFF, {}, "a1@pa", context("W"));
    expect(run).toEqual({ reviewer: "ui", model: "skipped", findings: [] });
  });

  it("degrades to a skipped review, never a throw, when no vision model can run it", async () => {
    const r = review(fakes().deps); // the empty router object cannot pick a model
    const gate: ReviewGateInput = {
      screenshots: ["root-375.png"],
      uiEvidence: { screenshots: [{ name: "root-375.png", page: "/", width: 375, path: "x.png" }] },
    };
    const run = await r.ui?.(uiCard, NO_DIFF, gate, "a1@pa", context(tmp()));
    expect(run).toEqual({ reviewer: "ui", model: "skipped", findings: [] });
    expect(r.events.map((e) => e.type)).toContain("review.ui_skipped");
  });
});

describe("criteriaOf", () => {
  it("is empty when the run has no SPEC.md yet", () => {
    expect(criteriaOf({ dir: tmp() } as unknown as RunStore)).toEqual({});
  });
});
