// The migration round trip probe (M09.10): migrate, undo:all, migrate must all succeed.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { probeMigrateRoundTrip } from "./migrate-roundtrip.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A fake "database": a file that holds the applied migrations. `up` appends, `down` clears. */
function fake(undoWorks: boolean): { cwd: string; migrate: string; undoAll: string; log(): string } {
  const cwd = mkdtempSync(path.join(tmpdir(), "roundtrip-"));
  dirs.push(cwd);
  writeFileSync(path.join(cwd, "db.txt"), "");
  writeFileSync(
    path.join(cwd, "up.js"),
    "const fs=require('fs');const t=fs.readFileSync('db.txt','utf8');if(t.includes('created')){console.error('relation already exists');process.exit(1)}fs.writeFileSync('db.txt',t+'created\\n')",
  );
  writeFileSync(
    path.join(cwd, "down.js"),
    undoWorks
      ? "require('fs').writeFileSync('db.txt','')"
      : "console.error('down() is not implemented');process.exit(1)",
  );
  return {
    cwd,
    migrate: "node up.js",
    undoAll: "node down.js",
    log: () => readFileSync(path.join(cwd, "db.txt"), "utf8"),
  };
}

describe("migration round trip", () => {
  it("passes when undo:all really undoes the migration, so the second migrate works", async () => {
    const f = fake(true);
    expect(await probeMigrateRoundTrip(f)).toEqual({
      ok: true,
      message: "Migration round trip passed: migrate, undo:all, migrate.",
    });
    expect(f.log()).toBe("created\n");
  });

  it("fails at undo:all when down() is broken, naming the step and the output", async () => {
    const result = await probeMigrateRoundTrip(fake(false));
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(
      /failed at "undo:all" \(node down\.js, exit 1\).*down\(\) is not implemented/,
    );
  });

  it("fails at the second migrate when undo:all does nothing", async () => {
    const f = fake(true);
    const result = await probeMigrateRoundTrip({ ...f, undoAll: "node -e 0" });
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/failed at "migrate again".*relation already exists/);
  });
});
