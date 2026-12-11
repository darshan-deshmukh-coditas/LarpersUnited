import { describe, expect, it } from "vitest";
import type { NewEvent } from "../../status/events.js";
import type { ChangedFile } from "../../orchestrator/git.js";
import { filterFindings } from "./evidence.js";
import type { Finding } from "./types.js";

const changed = (path: string, lines: number[], status: ChangedFile["status"] = "M"): ChangedFile => ({
  path,
  status,
  added: lines.map((line) => ({ line, text: `line ${String(line)}` })),
});

const diff = { files: [changed("src/routes/users.ts", [10, 11, 12]), changed("src/old.ts", [], "D")] };
const screenshots = ["shots/users-375.png", "shots/users-1440.png"];

const code = (over: Partial<Finding> = {}): Finding => ({
  reviewer: "security",
  severity: "blocker",
  file: "src/routes/users.ts",
  line: 11,
  message: "no ownership check on :id",
  ...over,
});
const ui = (over: Partial<Finding> = {}): Finding => ({
  reviewer: "ui",
  severity: "major",
  screenshot: "shots/users-375.png",
  page: "/users",
  message: "table clips at 375 px",
  ...over,
});

const without = (finding: Finding, key: "file" | "line" | "page" | "screenshot"): Finding => {
  return Object.fromEntries(Object.entries(finding).filter(([name]) => name !== key)) as Finding;
};

const sink = (): { events: NewEvent[]; append(event: NewEvent): void } => {
  const events: NewEvent[] = [];
  return { events, append: (event) => events.push(event) };
};

describe("M11.T02 evidence filter: missing evidence", () => {
  it("drops a code finding with no file or line and logs review.finding_dropped", () => {
    const log = sink();
    const noFile = without(code(), "file");
    const noLine = without(code(), "line");
    const result = filterFindings(
      [noFile, noLine, code()],
      { diff },
      { events: log, runId: "r1", cardId: "c1" },
    );
    expect(result.kept).toEqual([code()]);
    expect(result.dropped.map((d) => d.reason)).toEqual(["no-file-line", "no-file-line"]);
    expect(log.events.map((e) => [e.type, e.station, e.cardId])).toEqual([
      ["review.finding_dropped", "review", "c1"],
      ["review.finding_dropped", "review", "c1"],
    ]);
  });

  it("drops a UI finding with no screenshot or page", () => {
    const noPage = without(ui(), "page");
    const noShot = without(ui(), "screenshot");
    const result = filterFindings([noPage, noShot, ui()], { diff, screenshots });
    expect(result.kept).toEqual([ui()]);
    expect(result.dropped.map((d) => d.reason)).toEqual(["no-screenshot-page", "no-screenshot-page"]);
  });
});

describe("M11.T03 evidence filter: evidence that does not exist", () => {
  it("drops a file not in the diff, or one the diff deleted", () => {
    const result = filterFindings([code({ file: "src/other.ts" }), code({ file: "src/old.ts" })], { diff });
    expect(result.dropped.map((d) => d.reason)).toEqual(["file-not-in-diff", "file-not-in-diff"]);
  });

  it("keeps a line within 3 of a changed line and drops one further away", () => {
    const result = filterFindings(
      [code({ line: 7 }), code({ line: 15 }), code({ line: 6 }), code({ line: 16 })],
      {
        diff,
      },
    );
    expect(result.kept.map((f) => f.line)).toEqual([7, 15]);
    expect(result.dropped.map((d) => d.reason)).toEqual(["line-off-hunk", "line-off-hunk"]);
  });

  it("drops an unknown screenshot", () => {
    const result = filterFindings([ui({ screenshot: "shots/made-up.png" })], { diff, screenshots });
    expect(result.dropped.map((d) => d.reason)).toEqual(["unknown-screenshot"]);
  });

  it("matches paths with ./ or backslashes", () => {
    const result = filterFindings([code({ file: ".\\src\\routes\\users.ts" })], { diff });
    expect(result.kept).toHaveLength(1);
  });
});
