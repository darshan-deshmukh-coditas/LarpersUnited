import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { run } from "../../test/support/run.js";
import { tmpRepo, type TmpRepo } from "../../test/support/tmp-repo.js";
import { buildRepoMap, neighbours, symbolSource, type RepoMap } from "./repo-map.js";

const BE = "apps/backend/src/modules";
const FE = "apps/frontend/src/features/Projects";

let repo: TmpRepo;
let cacheDir: string;
let map: RepoMap;
let parses = 0;

beforeAll(async () => {
  repo = await tmpRepo("codisoc-mini", { deps: "none" });
  cacheDir = mkdtempSync(path.join(os.tmpdir(), "factory-map-"));
  map = await buildRepoMap(repo.dir, { cacheDir, onParse: () => (parses += 1) });
});

afterAll(async () => {
  await repo.cleanup();
  rmSync(cacheDir, { recursive: true, force: true });
});

describe("M10.T01 buildRepoMap on codisoc-mini", () => {
  it("lists every exported symbol", () => {
    const exported = new Set(map.symbols.filter((s) => s.exported).map((s) => `${s.file}#${s.name}`));
    for (const name of ["listUsers", "findUser", "createUser"]) {
      expect(exported).toContain(`${BE}/users/users.repo.ts#${name}`);
    }
    for (const name of ["getAllProjects", "getProject", "addProject"]) {
      expect(exported).toContain(`${BE}/projects/projects.service.ts#${name}`);
    }
    expect(exported).toContain(`${BE}/users/users.route.ts#usersRouter`);
    expect(exported).toContain(`${BE}/users/users.schema.ts#UserModel`);
    expect(exported).toContain(`${FE}/columns/ProjectsTable.tsx#ProjectsTable`);
    expect(exported).toContain(`${FE}/columns/ProjectsTable.tsx#ProjectRow`);
    expect(exported).toContain(`${FE}/ProjectsPage.tsx#ProjectsPage`);
  });

  it("lists each Express route as method + path + handler file, with its mount prefix", () => {
    const routes = map.routes.map((r) => `${r.method} ${r.path} ${r.file}`).sort();
    expect(routes).toEqual(
      [
        `GET /api/projects/ ${BE}/projects/projects.route.ts`,
        `GET /api/projects/:id ${BE}/projects/projects.route.ts`,
        `POST /api/projects/ ${BE}/projects/projects.route.ts`,
        `GET /api/users/ ${BE}/users/users.route.ts`,
        `GET /api/users/:id ${BE}/users/users.route.ts`,
        `POST /api/users/ ${BE}/users/users.route.ts`,
      ].sort(),
    );
  });

  it("lists each Sequelize model and each React page component", () => {
    expect(map.models.map((m) => `${m.name} ${m.file}`).sort()).toEqual([
      `ProjectModel ${BE}/projects/projects.schema.ts`,
      `UserModel ${BE}/users/users.schema.ts`,
    ]);
    const components = Object.fromEntries(map.components.map((c) => [c.name, c]));
    expect(components["ProjectsPage"]).toMatchObject({ file: `${FE}/ProjectsPage.tsx`, page: true });
    expect(components["ProjectsTable"]).toMatchObject({ page: false });
  });

  it("finds the module folders and file kinds", () => {
    expect(map.modules.map((m) => m.name).sort()).toEqual(["Projects", "projects", "users"]);
    const kinds = Object.fromEntries(map.files.map((f) => [f.path, f.kind]));
    expect(kinds[`${BE}/users/users.route.ts`]).toBe("route");
    expect(kinds[`${BE}/users/users.service.ts`]).toBe("service");
    expect(kinds[`${FE}/ProjectsPage.tsx`]).toBe("page");
    expect(kinds[`${FE}/columns/ProjectsTable.tsx`]).toBe("table");
  });

  it("symbolSource returns the exact text of one symbol", () => {
    const text = symbolSource(map, `${BE}/users/users.service.ts#getUser`, repo.dir);
    expect(text.startsWith("export async function getUser(")).toBe(true);
    expect(text).toContain('throw new Error("User not found")');
    expect(text).not.toContain("addUser");
  });
});

describe("M10.T02 neighbours", () => {
  it("returns imports and importers, nothing two hops away", () => {
    const service = `${BE}/users/users.service.ts`;
    expect(neighbours(map, service, 1).sort()).toEqual([
      `${BE}/users/users.repo.ts`,
      `${BE}/users/users.route.ts`,
    ]);
    // users.schema.ts is two hops (service -> repo -> schema); app.ts is two hops (service <- route <- app).
    expect(neighbours(map, service, 1)).not.toContain(`${BE}/users/users.schema.ts`);
    expect(neighbours(map, service, 1)).not.toContain("apps/backend/src/app.ts");
    expect(neighbours(map, service, 2)).toContain(`${BE}/users/users.schema.ts`);
  });
});

describe("M10.T03 cache", () => {
  it("is stored under <cacheDir>/<repoHash>/symbols.json and reused on the same commit", async () => {
    expect(parses).toBe(1);
    expect(map.repoHash).toMatch(/^[0-9a-f]{16}$/);
    const again = await buildRepoMap(repo.dir, { cacheDir, onParse: () => (parses += 1) });
    expect(parses).toBe(1);
    expect(again.symbols.length).toBe(map.symbols.length);
  });

  it("rebuilds on a new commit", async () => {
    writeFileSync(path.join(repo.dir, `${BE}/users/users.extra.ts`), "export const extra = 1;\n");
    await run("git", ["add", "-A"], { cwd: repo.dir });
    await run("git", ["-c", "user.name=t", "-c", "user.email=t@localhost", "commit", "-q", "-m", "extra"], {
      cwd: repo.dir,
    });
    const rebuilt = await buildRepoMap(repo.dir, { cacheDir, onParse: () => (parses += 1) });
    expect(parses).toBe(2);
    expect(rebuilt.repoHash).not.toBe(map.repoHash);
    expect(rebuilt.symbols.some((s) => s.name === "extra")).toBe(true);
  });
});
