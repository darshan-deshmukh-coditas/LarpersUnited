import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { at, sampleRun, type SampleRun } from "../../test/support/run-fixture.js";
import { boardView, type ServerOptions } from "./server.js";

let run: SampleRun;
let options: ServerOptions;
beforeEach(async () => {
  run = await sampleRun();
  options = {
    target: run.target,
    runId: run.runId,
    indexFile: path.join(run.target, "no-index.json"),
    now: () => at(12),
    modelsFile: path.join(run.target, "no-models.yaml"),
  };
});
afterEach(() => {
  rmSync(run.target, { recursive: true, force: true });
});

const titles = (): string[] => boardView(options).cards.map((card) => card.title);

describe("boardView cache (/api/board was slow: a full run detail per run per poll)", () => {
  it("reuses a run's card rows while its files are unchanged, and rebuilds them when they change", () => {
    const first = titles();
    expect(first.length).toBeGreaterThan(0);

    // A card file is not part of the signature: an unchanged run is served from memory.
    const cardFile = path.join(run.store.dir, "cards", "C01.json");
    const card = JSON.parse(readFileSync(cardFile, "utf8")) as { title: string };
    writeFileSync(cardFile, JSON.stringify({ ...card, title: "Edited behind the cache's back" }));
    expect(titles()).toEqual(first);

    // Any change to the run's state invalidates it, and the edited card shows.
    run.store.updateState((state) => ({ ...state, station: state.station }));
    expect(titles()).toContain("Edited behind the cache's back");
  });
});
