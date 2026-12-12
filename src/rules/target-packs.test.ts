import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { packsForTarget } from "./target-packs.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function target(...folders: string[]): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "factory-packs-"));
  dirs.push(dir);
  for (const folder of folders) mkdirSync(path.join(dir, folder), { recursive: true });
  return dir;
}

describe("packsForTarget", () => {
  it("gives a plain app only the general Coditas pack, so Codisoc conventions are not demanded of it", () => {
    expect(packsForTarget(target("server", "src"))).toEqual(["coditas"]);
  });

  it("adds the backend pack for a Codisoc backend and the frontend pack for a Codisoc frontend", () => {
    expect(packsForTarget(target("apps/backend"))).toEqual(["coditas", "backend"]);
    expect(packsForTarget(target("apps/frontend"))).toEqual(["coditas", "frontend"]);
    expect(packsForTarget(target("apps/backend", "apps/frontend"))).toEqual([
      "coditas",
      "backend",
      "frontend",
    ]);
  });

  it("copes with a target that does not exist", () => {
    expect(packsForTarget(path.join(os.tmpdir(), "no-such-factory-target"))).toEqual(["coditas"]);
  });
});
