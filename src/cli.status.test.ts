// M13.T11: `factory status <runId>` prints the same text as renderStatus(buildSnapshot(...)).
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sampleRun, type SampleRun } from "../test/support/run-fixture.js";
import { main } from "./cli.js";
import { config, setConfig } from "./core/config.js";
import { RunIndex } from "./core/run-index.js";
import { renderStatus } from "./status/render.js";
import { buildSnapshot } from "./status/snapshot.js";

let run: SampleRun;
let scratch: string;

beforeAll(async () => {
  run = await sampleRun();
  scratch = await fs.mkdtemp(path.join(os.tmpdir(), "factory-cli-status-"));
});
afterAll(async () => {
  setConfig(undefined);
  await run.cleanup();
  await fs.rm(scratch, { recursive: true, force: true });
});

function capture(indexFile: string): {
  out: (t: string) => void;
  err: (t: string) => void;
  text: () => string;
  indexFile: string;
} {
  let text = "";
  return { indexFile, out: (t) => (text += t), err: (t) => (text += t), text: () => text };
}

describe("M13.T11 factory status", () => {
  it("prints renderStatus(buildSnapshot(...)) for a run id, and for the latest run", async () => {
    const indexFile = path.join(scratch, "runs.json");
    new RunIndex(indexFile).record({
      runId: run.runId,
      target: run.target,
      startedAt: "2026-12-11T10:00:00.000Z",
    });

    const byId = capture(indexFile);
    expect(await main(["status", run.runId], byId)).toBe(0);
    const expected = renderStatus(
      buildSnapshot(run.target, run.runId, new Date(), { team: config().factory.team }),
    );
    // The clock may tick over a minute between the two calls; compare everything else exactly.
    const noTime = (t: string) =>
      t
        .replace(/ · \d\d:\d\d\n/, " · HH:MM\n")
        .replace(/no progress for \d+ min/, "no progress")
        // The open station's wall minutes run on the real clock (0.1 min = 6 s between the calls).
        .replace(/ build \d+\.\d/, " build N");
    expect(noTime(byId.text())).toBe(noTime(expected));

    const latest = capture(indexFile);
    expect(await main(["status"], latest)).toBe(0);
    expect(noTime(latest.text())).toBe(noTime(expected));

    const byTarget = capture(path.join(scratch, "empty.json"));
    expect(await main(["status", run.runId, "--target", run.target], byTarget)).toBe(0);
    expect(noTime(byTarget.text())).toBe(noTime(expected));
  });
});
