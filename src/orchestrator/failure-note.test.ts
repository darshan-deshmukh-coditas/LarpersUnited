// M03.T12: the failure note is at most 5 lines and names gate, first error, files and attempt.
import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RunStore } from "../core/run-store.js";
import { firstErrorLine, formatFailureNote, writeFailureNote } from "./failure-note.js";

let target: string;

beforeAll(async () => {
  target = await fs.mkdtemp(path.join(os.tmpdir(), "factory-note-"));
});

afterAll(async () => {
  await fs.rm(target, { recursive: true, force: true });
});

const log = [
  "run-checks: typecheck failed: npm run typecheck failed",
  "typecheck: exit 2 in 3100 ms",
  "",
  "> tsc -p tsconfig.json --noEmit",
  "server/app.ts(12,14): error TS2322: Type 'string' is not assignable to type 'number'.",
  "server/app.ts(13,1): error TS1005: ';' expected.",
  ...Array.from({ length: 50 }, (_, i) => `noise ${String(i)}`),
].join("\n");

describe("M03.T12 failure note", () => {
  it("has at most 5 lines naming the gate, the first error line, the files and the attempt", () => {
    const note = formatFailureNote({
      attempt: 2,
      model: "a1@pa",
      gate: "run-checks",
      log,
      files: ["server/app.ts", "server/app.test.ts"],
      tried: "Added a count field to the items response.",
    });
    const lines = note.split("\n");
    expect(lines.length).toBeLessThanOrEqual(5);
    expect(note).toContain("attempt 2");
    expect(note).toContain("run-checks");
    expect(note).toContain("error TS2322");
    expect(note).not.toContain("TS1005");
    expect(note).toContain("server/app.ts, server/app.test.ts");
    expect(note).toContain("Added a count field");
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(240);
  });

  it("picks the first error-looking line, else the first body line", () => {
    expect(firstErrorLine("headline\nall fine\nExpected 200, got 500")).toBe("Expected 200, got 500");
    expect(firstErrorLine("headline\nsomething odd")).toBe("something odd");
    expect(firstErrorLine("only a headline")).toBe("only a headline");
  });

  it("is written to <run>/cards/<cardId>/notes/<n>.md", () => {
    const store = RunStore.create(target);
    const { file, text } = writeFailureNote(store, "C07", {
      attempt: 3,
      model: "b1@pb",
      gate: "review",
      log: "review: changes requested\nmissing 401 test",
      files: [],
      tried: "",
    });
    expect(file).toBe(path.join(store.dir, "cards", "C07", "notes", "3.md"));
    expect(readFileSync(file, "utf8").trim()).toBe(text);
    expect(text).toContain("missing 401 test");
  });
});
