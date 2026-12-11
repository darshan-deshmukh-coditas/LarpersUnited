// M14.T05: the station list follows §2; cut flags remove watch and the UI reviewer.
import { describe, expect, it } from "vitest";
import { fakeLine } from "../../test/support/line-deps.js";
import { testConfig } from "../../test/support/line-fixture.js";
import { buildStationList, STEP_ORDER, stepsOf } from "./stations.js";

describe("buildStationList (M14.T05)", () => {
  it("returns the §2 order", () => {
    const stations = buildStationList(testConfig().factory, fakeLine().deps);
    expect(stepsOf(stations)).toEqual([...STEP_ORDER]);
    expect(stations.map((s) => s.name)).toEqual([
      "understand",
      "specify",
      "plan",
      "build",
      "test",
      "review",
      "deploy",
      "watch",
    ]);
  });

  it("drops the watch station and the UI reviewer when they are cut", () => {
    const cfg = testConfig({
      release: { watch: { enabled: false, windowSeconds: 180, pollSeconds: 10 } },
      reviewers: { ui: { enabled: false } },
    }).factory;
    const steps = stepsOf(buildStationList(cfg, fakeLine().deps));
    expect(steps).not.toContain("watch");
    expect(steps).not.toContain("ui-reviewer");
    expect(steps.at(-1)).toBe("report");
    expect(steps).toEqual(STEP_ORDER.filter((s) => s !== "watch" && s !== "ui-reviewer"));
  });
});
